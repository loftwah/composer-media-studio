// Only mounted from a private project. Project revisions reference saved
// originals by ID and SHA-256. No local image bytes go into the request.
import { useEffect, useRef, useState } from "react";
import { sha256Hex } from "../lib/util.mjs";
import type { MediaAssetV1 } from "./contracts";
import { MAX_IMAGE_INPUT_BYTES } from "./image-limits";
import { createZip, ZIP_MIME } from "./image-zip";
import { encodeCropPng, validateTitleThumbnail, TitleCompare } from "./image-title-compare";
import type { TitleDraft } from "./image-title-compare-draft";
import { ThumbnailReview } from "./thumbnail-review";
import type { CropAnchorKey } from "./image-ops";
import { PAIR_IDS } from "./image-title-compare-plan";

type Source = Pick<MediaAssetV1, "id" | "sha256">;
type SavedPair = Omit<TitleDraft["pairs"][number], "file"> & { image: Source | null };
type Revision = {
  revision: number;
  cutSha256: string;
  draft: Omit<TitleDraft, "pairs"> & { pairs: SavedPair[] };
};
type Project = { projectId: string; cut: MediaAssetV1; images: MediaAssetV1[]; canEdit: boolean };
type Controls = {
  draft: TitleDraft;
  updateAnchor: (index: number, next: CropAnchorKey) => void;
  busy: boolean;
  restore: (read: () => Promise<TitleDraft>) => Promise<void>;
  choose: (index: number, read: () => Promise<File>) => Promise<boolean>;
};

async function request<T>(path: string, payload?: object): Promise<T> {
  const response = await fetch(path, {
    cache: "no-store", redirect: "error",
    ...(payload && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error?.message || "Reopen this project to check your access.");
  return result;
}

const digest = async (file: Blob) => sha256Hex(new Uint8Array(await file.arrayBuffer()));

// Use the immutable saved pair, never the currently edited controls. Whitelist
// the public-facing fields so a creator note or private asset ID cannot leak.
function PreferredHandoff({ row, read, run, disabled, expanded }: {
  expanded?: boolean;
  row: Revision;
  read: (image: Source) => Promise<File>;
  run: (job: () => Promise<void>) => Promise<void>;
  disabled: boolean;
}) {
  const [result, setResult] = useState<{ png: Blob; zip: Blob }>();
  const [urls, setUrls] = useState<{ png: string; zip: string }>();
  useEffect(() => {
    if (!result) return;
    const png = URL.createObjectURL(result.png), zip = URL.createObjectURL(result.zip);
    setUrls({ png, zip });
    return () => { URL.revokeObjectURL(png); URL.revokeObjectURL(zip); };
  }, [result]);

  const id = row.draft.preferredId;
  if (!id) return <p className="small">Mark a pair as preferred and save a revision to prepare a handoff.</p>;
  const pair = row.draft.pairs[PAIR_IDS.indexOf(id)];
  const name = `r${row.revision} · Pair ${id.toUpperCase()}`;
  async function prepare() {
    if (!pair.image) throw Error("This revision has no saved thumbnail for that pair.");
    const image = await validateTitleThumbnail(await read(pair.image));
    const size = { width: 1280, height: 720 };
    const { rect, blob, pngBytes } = await encodeCropPng(image, size, pair.anchor);
    const manifest = {
      format: "media-studio-thumbnail-handoff/v1",
      cutSha256: row.cutSha256, revision: row.revision, preferredPair: id,
      title: pair.title, alt: pair.alt, sourceImageSha256: pair.image.sha256,
      crop: { anchor: pair.anchor, sourceRect: rect },
      thumbnail: { ...size, file: "thumbnail.png", bytes: pngBytes.byteLength, sha256: await sha256Hex(pngBytes) },
      rights: "unverified", credit: null,
    };
    const zip = createZip([
      { name: "thumbnail.png", data: pngBytes },
      { name: "title.txt", data: pair.title },
      ...(pair.alt ? [{ name: "alt.txt", data: pair.alt }] : []),
      { name: "handoff.json", data: JSON.stringify(manifest, null, 2) + "\n" },
    ]);
    if (!zip.ok) throw Error(zip.error);
    setResult({ png: blob, zip: new Blob([new Uint8Array(zip.bytes)], { type: ZIP_MIME }) });
  }
  return <details className="thumbnail-handoff" open={expanded}>
    <summary>Preferred handoff · {name}</summary>
    <p><strong>{pair.title}</strong></p>
    <p className="small">This ZIP uses the saved title, alt text if present, a 1280 × 720 PNG and a record of the crop and file hashes. It leaves out the film, private notes and later edits. Check rights and credits before publishing.</p>
    {urls ? <>
      <div className="row">
        <img src={urls.png} width="192" height="108" alt={pair.alt || "Saved thumbnail crop"}/>
        <a className="button" href={urls.zip} download={`thumbnail-r${row.revision}-${id}.zip`}>Download preferred ZIP</a>
      </div>
      <p className="small">For a 1200 × 630 link preview, download this ZIP and choose it in Launch Kit.
        You can adjust the crop before saving. The file stays on your device.</p>
      <div><a className="button secondary" href="https://composer.loftwah.com/launch-kit#studio-card" target="_blank" rel="noopener noreferrer">
        Open Launch Kit<span className="sr-only"> in a new tab</span>
      </a></div>
    </> : <button type="button" disabled={disabled} onClick={() => void run(prepare)}>Prepare preferred ZIP</button>}
  </details>;
}

async function readStill(source: Source, images: MediaAssetV1[]) {
  const asset = images.find(item => item.id === source.id && item.sha256 === source.sha256);
  if (!asset) throw Error("A thumbnail changed or is missing. Reopen the library or choose another revision.");
  if (asset.bytes > MAX_IMAGE_INPUT_BYTES) throw Error("Choose a smaller still for this pair.");
  const response = await fetch(`/api/assets/${asset.id}/file`, { cache: "no-store", redirect: "error" });
  if (!response.ok) throw Error("Could not read the saved image. Check project access and reopen the library.");
  const blob = await response.blob();
  if (blob.size !== asset.bytes || await digest(blob) !== source.sha256)
    throw Error("The image no longer matches this revision. Choose another saved still.");
  const file = new File([blob], "studio-thumbnail." + asset.mime.split("/")[1], { type: asset.mime });
  return file;
}

// The promo desk can hand off the exact linked set without reopening the editor.
export function LinkedHandoff({ projectId, cut, images, path, linkRevision, revision }: Omit<Project, "canEdit"> & {
  path: string; linkRevision: number; revision: number;
}) {
  const [row, setRow] = useState<Revision>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(job: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await job(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not check the linked set."); }
    finally { setBusy(false); }
  }
  async function open() {
    const { history, cutSha256 } = await request<{ history: Revision[]; cutSha256: string }>(
      `/api/projects/${projectId}/assets/${cut.id}/thumbnail-sets`,
    );
    if (cutSha256 !== cut.sha256 || history[0]?.revision !== revision || history[0].cutSha256 !== cut.sha256)
      throw Error("This cut or set changed. Reload the promo to check the latest version.");
    setRow(history[0]);
  }
  async function read(source: Source) {
    const link = await request<import("./promo-cut").CutLink>(path);
    if (link.revision !== linkRevision || link.briefRevision !== link.currentBrief || !link.available ||
        link.cutSha256 !== cut.sha256 || link.latestRevision !== revision || !link.preferred)
      throw Error("The promo changed. Reload it to check the linked cut and thumbnail set.");
    if (link.review.state !== "approved")
      throw Error("Review changed. Refresh review to check the latest feedback.");
    return readStill(source, images);
  }
  return <div>
    {row ? <PreferredHandoff row={row} read={read} run={run} disabled={busy} expanded/>
      : <button type="button" disabled={busy} onClick={() => void run(open)}>Show preferred handoff</button>}
    {busy && <p role="status">Checking saved files…</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

function ProjectControls({ projectId, cut, images, canEdit, draft, busy, restore, choose, updateAnchor }: Project & Controls) {
  const path = `/api/projects/${projectId}/assets/${cut.id}/thumbnail-sets`;
  const [history, setHistory] = useState<Revision[]>([]);
  const [more, setMore] = useState(false);
  const [ready, setReady] = useState(false);
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [revision, setRevision] = useState(0);
  const [target, setTarget] = useState(0);
  const origins = useRef(new WeakMap<File, Source>());
  const hasCompletePair = draft.pairs.some(pair => pair.file && pair.title.trim());
  const latest = history[0]?.revision ?? 0;
  const selected = history.find(row => row.revision === revision) ?? history[0];
  const still = images.find(image => image.id === source) ?? images[0];

  async function run(work: () => Promise<void>) {
    setStatus("");
    setWorking(true);
    try { await work(); }
    catch (error) { setStatus(error instanceof Error ? error.message : "Could not open the saved set."); }
    finally { setWorking(false); }
  }
  async function list(older = false) {
    const result = await request<{ history: Revision[]; more: boolean; cutSha256: string }>(
      path + (older ? "?before=" + history.at(-1)?.revision : ""),
    );
    if (cut.sha256 !== result.cutSha256) throw Error("The cut changed. Reopen the video from your library.");
    setHistory(older ? [...history, ...result.history] : result.history);
    setMore(result.more);
    setReady(true);
  }
  useEffect(() => { void run(() => list()); }, [path]);

  async function read(source: Source) {
    const file = await readStill(source, images);
    origins.current.set(file, { id: source.id, sha256: source.sha256 });
    return file;
  }

  async function save() {
    const pairs: SavedPair[] = [];
    for (const { file, ...text } of draft.pairs) {
      let image = null;
      if (file) {
        const hash = await digest(file);
        const known = origins.current.get(file);
        const matches = images.filter(asset => asset.sha256 === hash && (!known || asset.id === known.id));
        if (matches.length !== 1)
          throw Error("Choose a saved project image for each thumbnail. Save editable draft keeps local files on your device.");
        image = { id: matches[0].id, sha256: hash };
      }
      pairs.push({ ...text, image });
    }
    const result = await request<Revision>(path, {
      expectedRevision: latest, cutSha256: cut.sha256, draft: { ...draft, pairs },
    });
    setHistory([result, ...history]);
    setRevision(result.revision);
    setStatus(`Saved revision ${result.revision} for this cut. Later edits stay in this tab until you save again.`);
  }

  async function reopen(row: Revision): Promise<TitleDraft> {
    if (row.cutSha256 !== cut.sha256) throw Error("This set belongs to a different cut.");
    const pairs: TitleDraft["pairs"] = [];
    for (const { image, ...text } of row.draft.pairs) pairs.push({ ...text, file: image ? await read(image) : null });
    return { ...row.draft, pairs };
  }

  return <section className="card stack project-thumbnails" aria-label="Project thumbnail sets">
    <strong>{cut.title} · {cut.sha256.slice(0, 12)}</strong>
    <p className="small">Keep alternatives for this cut. A private revision saves the text, notes, crops and preference with references to existing project images. No images are uploaded.</p>
    <fieldset disabled={busy || working}>
      {still ? <div className="row">
        <img className="thumbnail-choice" src={still.file} alt={still.title} width="112" height="63"/>
        <label>Saved still<select value={still.id} onChange={e => setSource(e.target.value)}>
          {images.map(asset => <option key={asset.id} value={asset.id}>{asset.title} · {asset.sha256.slice(0, 8)}</option>)}
        </select></label>
        <label>Thumbnail for<select value={target} onChange={e => setTarget(Number(e.target.value))}>
          {PAIR_IDS.map((id, i) => <option key={id} value={i}>Pair {id.toUpperCase()}</option>)}
        </select></label>
        <button type="button" className="secondary" onClick={() => void run(async () => {
          if (draft.pairs[target].file && !window.confirm("Replace this thumbnail and clear its alt text, hypothesis and preference?")) return;
          const added = await choose(target, () => read(still));
          setStatus(added ? `Added ${still.title} to Pair ${PAIR_IDS[target].toUpperCase()}.` : "Check the pair below. Its image was not replaced.");
        })}>Use saved still</button>
      </div> : <p>Choose a project with saved stills, or use Save editable draft for local thumbnails.</p>}
      <div className="row">
        {canEdit && <button type="button" disabled={!ready || !hasCompletePair} onClick={() => void run(save)}>Save private revision</button>}
        {selected && <>
          <label>Saved set<select value={selected.revision} onChange={e => setRevision(Number(e.target.value))}>
            {history.map(row => <option key={row.revision} value={row.revision}>
              r{row.revision} · {row.draft.pairs.find(pair => pair.title)?.title.slice(0, 48)}
              {row.draft.preferredId && " · " + row.draft.preferredId.toUpperCase() + " preferred"}
            </option>)}
          </select></label>
          <button type="button" className="secondary" onClick={() => void run(() => restore(() => reopen(selected)))}>Open revision</button>
        </>}
        {more && <button type="button" className="secondary" onClick={() => void run(() => list(true))}>Older revisions</button>}
        {!ready && <button type="button" className="secondary" onClick={() => void run(() => list())}>Reload revisions</button>}
      </div>
      <ThumbnailReview load={() => request(`/api/projects/${projectId}/review-rooms`)}
        candidates={draft.pairs.flatMap(({ file, anchor }, index) => {
          const source = file && origins.current.get(file);
          const image = source && images.find(a => a.id === source.id && a.sha256 === source.sha256);
          return image ? [{ image, anchor, label: PAIR_IDS[index].toUpperCase(), change: (next: CropAnchorKey) => updateAnchor(index, next) }] : [];
        })}/>
    </fieldset>
    {selected && selected.cutSha256 === cut.sha256 && <PreferredHandoff key={selected.revision} row={selected} read={read} run={run} disabled={working || busy}/>}
    <p role="status">{working ? "Checking project files…" : status || (!canEdit ? "You can open saved sets and download a local draft." : hasCompletePair ? "Saving creates a new revision. Earlier choices stay available." : "Add a title and a saved still to at least one pair.")}</p>
  </section>;
}

export default function ProjectThumbnails(props: Project) {
  return <TitleCompare projectControls={controls => <ProjectControls {...props} {...controls} />} />;
}
