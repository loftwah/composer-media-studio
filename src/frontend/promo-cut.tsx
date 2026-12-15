import { useEffect, useState } from "react";
import type { MediaAssetV1 } from "./contracts";
import { PAIR_IDS } from "./image-title-compare-plan";

export type CutLink = {
  review: import("./promo-desk").ReviewStage;
  next: import("./promo-desk").DeskNextAction;
  revision: number;
  currentBrief: number;
  available: number;
  briefRevision: number | null;
  cutId: string | null;
  cutSha256: string | null;
  packageRevision: number;
  latestRevision: number;
  preferred: { id: string; title: string } | null;
};

async function read(path: string, signal: AbortSignal) {
  const response = await fetch(path, { signal });
  if (!response.ok) throw new Error();
  return response.json();
}

// The parent keys the desk by project, brief and saved revision.
export function useCutLink(path: string, refreshRooms: () => void) {
  const [link, setLink] = useState<CutLink | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    read(path, controller.signal).then(value => {
      if (!controller.signal.aborted) setLink(value);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [path, attempt]);
  function reload() {
    setLink(null);
    setFailed(false);
    setAttempt(n => n + 1);
    refreshRooms();
  }
  return { link, failed, reload };
}

export function CutPicker({ base, path, assets, link, revision, reload }: {
  base: string; path: string; assets: MediaAssetV1[]; link: CutLink; revision: number; reload: () => void;
}) {
  const [choice, setChoice] = useState("");
  const [preview, setPreview] = useState<{ revision: number; title: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const videos = assets.filter(a => a.kind === "video");
  const selected = videos.find(a => a.id === choice);
  useEffect(() => {
    if (!choice) return;
    const controller = new AbortController();
    read(base + "/assets/" + encodeURIComponent(choice) + "/thumbnail-sets", controller.signal).then(value => {
      if (controller.signal.aborted) return;
      const latest = value.history[0];
      const id = latest?.draft.preferredId;
      const pair = id && latest.draft.pairs[PAIR_IDS.indexOf(id)];
      setPreview({ revision: latest?.revision ?? 0, title: pair ? id.toUpperCase() + " · " + pair.title : "No preferred pair" });
    }).catch(() => { if (!controller.signal.aborted) setError("Could not check this cut. Reload the project."); });
    return () => controller.abort();
  }, [base, choice]);

  async function save(unlink: boolean) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision: link.revision, briefRevision: revision,
          cutId: unlink ? null : selected?.id, cutSha256: unlink ? null : selected?.sha256,
          packageRevision: unlink ? 0 : preview?.revision }),
      });
      if (response.ok) reload();
      else if (response.status === 409) setError("A saved version changed. Reload the project before linking this cut.");
      else throw new Error();
    } catch {
      setError("Could not confirm the link. Reload the project to check it.");
    } finally { setBusy(false); }
  }

  if (!videos.length && !link.cutId) return null;
  if (link.currentBrief !== revision) return <p role="alert">This brief changed elsewhere. Reload the project.</p>;
  return <div className="promo-cut-picker">
    <div className="row">
      <select aria-label="Saved promo cut" value={choice} disabled={busy} onChange={event => {
        setPreview(null); setError(""); setChoice(event.target.value);
      }}>
        <option value="">Choose a saved cut…</option>
        {videos.map(a => <option key={a.id} value={a.id}>{a.title} · {a.sha256.slice(0,8)}</option>)}
      </select>
      <button type="button" disabled={!preview || busy || (choice === link.cutId && selected?.sha256 === link.cutSha256 &&
        revision === link.briefRevision && preview.revision === link.packageRevision)} onClick={() => void save(false)}>
        {link.cutId ? "Update link" : "Link cut"}
      </button>
      {link.cutId && <button type="button" className="secondary" disabled={busy} onClick={() => void save(true)}>Unlink cut</button>}
    </div>
    <p className="small" role="status">{error || (preview ? preview.revision ? `Thumbnail set v${preview.revision} · ${preview.title}` : "No saved thumbnail set"
      : choice ? "Checking thumbnail sets…" : link.cutId ? "Choose this cut again to link a newer brief or thumbnail set." : "Link a finished edit to skip inferred narration and storyboard matches.")}</p>
  </div>;
}
