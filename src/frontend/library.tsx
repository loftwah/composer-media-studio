import { findMedia } from "../../public/find-media.js";
import { ProjectWork, type WorkProps } from "./project-work";
import { composerShare } from "../lib/composer-share.ts";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { AssembleProps, CreateProps, HistoryProps, LibraryProps, MediaAssetV1, PublishProps, SettingsProps, ViewerProps } from "./contracts";
import { CreateWorkbench } from "./create";
import { FootageRestyle } from "./footage-restyle";
import { Assemble, Settings } from "./assemble-settings";
import { History, Publish } from "./history-publish";
import { isLocalRenderProvenance, shareImportProvenance } from "../../public/asset-caption.js";
import { savedVideoClipUrl } from "./video-clip-source";
import { comparisonLink } from "../../public/studio-comparison.js";
import { AssetUses, StorageHealthPanel } from "./storage-health";
import { SavedOutcomes } from "./creator-outcomes";
import "./library.css";

const bytesLabel = (bytes: number) => !bytes ? "—" : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const dateLabel = (timestamp: string | number) => timestamp ? new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(new Date(timestamp)) : "";
const extension = (mime: string) => mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";

const savedDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
});
function clipVersion(asset: MediaAssetV1) {
  const date = new Date(asset.createdAt);
  const saved = asset.createdAt && Number.isFinite(date.getTime()) ? `Saved ${savedDate.format(date)} UTC` : "";
  const digest = /^[a-f0-9]{64}$/i.test(asset.sha256) ? `SHA-256 ${asset.sha256.slice(0, 8)}` : "";
  return [saved, digest].filter(Boolean).join(" · ");
}

const previewUrl = (assetId: string) => `/api/studio/assets/${encodeURIComponent(assetId)}/preview`;

/**
 * A grid still reads the owner-only stored preview, not the full original.
 * The original stays as a one-shot fallback: a missing preview (404), a
 * non-image body or an ended session all fire `error`, which swaps the source
 * once. `retryToken` only changes after an explicit “Build previews” run, so a
 * rebuilt preview gets one more try instead of a retry loop.
 */
function AssetPreview({ asset, retryToken }: { asset: MediaAssetV1; retryToken: number }) {
  const [original, setOriginal] = useState(false);
  useEffect(() => { setOriginal(false); }, [retryToken]);
  return <img
    src={original ? asset.file : previewUrl(asset.id)}
    alt={asset.title}
    loading="lazy"
    decoding="async"
    width={asset.width && asset.height ? asset.width : undefined}
    height={asset.width && asset.height ? asset.height : undefined}
    onError={() => { if (!original) setOriginal(true); }}
  />;
}

/**
 * `MediaAssetV1` carries no video poster field, so a grid film shows a
 * kind/length placeholder instead of a `<video>` that fetches the clip body
 * just to paint a frame. Playback stays in the viewer.
 */
function VideoPlaceholder({ asset }: { asset: MediaAssetV1 }) {
  return <span className="video-card" aria-hidden="true">
    <span className="play-mark"/>
    <span className="video-time">{asset.durationMs ? `${(asset.durationMs / 1000).toFixed(1)}s` : "video"}</span>
  </span>;
}

// A tab may still be running an earlier studio.js when this chunk arrives.
// Use the existing search control rather than requiring a new shell action.
function showCopies(sha256: string) {
  const search = document.querySelector<HTMLInputElement>('#search[data-input="search"]');
  if (!search) return;
  search.value = "sha256:" + sha256;
  search.dispatchEvent(new Event("input", { bubbles: true }));
  search.focus();
}

function AssetCard({ asset, fields, copies, comparisonKind, selected, full, previewToken }: { asset: MediaAssetV1; fields: string[]; copies: string[]; comparisonKind: LibraryProps["comparisonKind"]; selected: boolean; full: boolean; previewToken: number }) {
  const version = comparisonKind === "video" && asset.kind === "video" ? clipVersion(asset) : "";
  return <article className="asset">
    <button type="button" className="thumb" data-action="open-asset" data-id={asset.id} aria-label={`Open ${asset.title}`}>
      {asset.kind === "video" ? <VideoPlaceholder asset={asset}/> : asset.kind === "audio" ? <span className="audio-card"><canvas width="240" height="64" data-waveform={asset.file} aria-hidden="true"/><span className="audio-time">{asset.durationMs ? `${(asset.durationMs / 1000).toFixed(1)}s` : "audio"}</span></span> : <AssetPreview asset={asset} retryToken={previewToken}/>}
      <span className="badge">{asset.kind}</span>
    </button>
    <div className="meta"><strong title={asset.title}>{asset.title}</strong><small>{asset.width && asset.height ? `${asset.width}×${asset.height} · ` : ""}{bytesLabel(asset.bytes)} · {asset.source}</small>{fields.length > 0 && <small>Matched {fields.join(", ")}</small>}
      {copies.length > 1 && <button type="button" className="quiet" onClick={() => showCopies(asset.sha256)}>Show {copies.length} copies</button>}
      {version && <small className="compare-clip-version">{version}</small>}</div>
    {asset.kind === comparisonKind && <button type="button" className="secondary compare-select" data-action="compare-toggle" data-id={asset.id} aria-pressed={selected} aria-label={`${selected ? "Remove" : "Select"} ${asset.title} ${selected ? "from" : "for"} comparison${version ? ` · ${version}` : ""}`} disabled={full && !selected}>{selected ? "Selected" : "Compare"}</button>}
    <button type="button" data-action="open-asset" data-id={asset.id}>Open</button>
  </article>;
}

type ShareHit = { id: string; title: string; project: string; thumbnailUrl?: string };

/**
 * A Share hit may carry a public thumbnail from the fixed Share origin, already
 * validated by the server. Painting it is purely decorative: the loading and
 * no-image states never gate choosing the hit or resetting the reuse checkbox.
 */
function ShareThumb({ url }: { url?: string }) {
  return <span className="share-thumb" aria-hidden="true">
    {url && <img
      key={url}
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={(event) => { event.currentTarget.hidden = true; }}
    />}
  </span>;
}

/**
 * Project-scoped import from Woodhouse Share. Searching is a single read-only GET
 * that never saves an asset: it only fills the manual ID once an artwork is
 * chosen. The existing reuse checkbox and the exact original import route
 * still gate the write, so confirming reuse rights cannot be skipped.
 */
function ShareImport({ projectId }: { projectId: string }) {
  const queryRef = useRef<HTMLInputElement>(null);
  const idRef = useRef<HTMLInputElement>(null);
  const reuseRef = useRef<HTMLInputElement>(null);
  const activeSearch = useRef<AbortController | null>(null);
  const [query, setQuery] = useState("");
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [hits, setHits] = useState<ShareHit[]>([]);
  const [chosen, setChosen] = useState<ShareHit | null>(null);
  useEffect(() => () => activeSearch.current?.abort(), []);

  function clearSelection() {
    if (idRef.current) idRef.current.value = "";
    if (reuseRef.current) reuseRef.current.checked = false;
    setChosen(null);
  }

  async function search() {
    if (activeSearch.current) return;
    const q = (queryRef.current?.value ?? "").trim();
    if (!q) { queryRef.current?.focus(); return; }
    const request = new AbortController();
    activeSearch.current = request;
    clearSelection();
    setQuery(q);
    setHits([]);
    setState("loading");
    try {
      const params = new URLSearchParams({ q });
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/assets/woodhouse?${params}`, {
        credentials: "same-origin",
        signal: request.signal,
      });
      if (!response.ok) throw new Error("Search failed");
      const data = await response.json() as { assets: ShareHit[] };
      if (!Array.isArray(data.assets)) throw new Error("Invalid search response");
      if (!request.signal.aborted) {
        setHits(data.assets);
        setState("ready");
      }
    } catch {
      if (!request.signal.aborted) setState("error");
    } finally {
      if (activeSearch.current === request) activeSearch.current = null;
    }
  }

  function clear() {
    activeSearch.current?.abort();
    activeSearch.current = null;
    if (queryRef.current) queryRef.current.value = "";
    clearSelection();
    setQuery("");
    setHits([]);
    setState("idle");
    queryRef.current?.focus();
  }

  function choose(hit: ShareHit) {
    if (idRef.current) idRef.current.value = hit.id;
    if (reuseRef.current) reuseRef.current.checked = false;
    setChosen(hit);
  }

  return <details className="share-import" data-project-id={projectId}><summary>Import from Woodhouse Share</summary>
    <form className="stack" data-form="woodhouse-import">
      <p className="small">Search public Share artwork, or paste an asset ID from <a href={composerShare} target="_blank" rel="noopener noreferrer">Share artwork</a>. The original and its source credit are saved to this project.</p>
      <div className="share-search">
        <label className="sr-only" htmlFor="share-search-query">Search Woodhouse Share</label>
        <input id="share-search-query" ref={queryRef} type="search" placeholder="Search Share titles…" maxLength={100} readOnly={state === "loading"} onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void search(); } }} />
        <div className="row">
          <button type="button" className="secondary" onClick={() => void search()} aria-disabled={state === "loading"}>{state === "loading" ? "Searching…" : "Search Share"}</button>
          <button type="button" className="quiet" onClick={clear} disabled={state === "idle" && !query && !chosen}>Clear</button>
        </div>
        {state === "loading" && <p role="status">Searching Woodhouse Share…</p>}
        {state === "error" && <p role="alert">Share search could not be reached. Try again, or paste an asset ID below.</p>}
        {state === "ready" && hits.length === 0 && <p role="status">No public artwork matches “{query}”. You can still paste an asset ID below.</p>}
        {state === "ready" && hits.length > 0 && <ul className="share-hits" aria-label="Share artwork results">
          {hits.map(hit => <li key={hit.id}>
            <button type="button" className="quiet share-hit" aria-pressed={chosen?.id === hit.id} onClick={() => choose(hit)}>
              <ShareThumb url={hit.thumbnailUrl} />
              <span className="share-hit-text">
                <strong>{hit.title || hit.id}</strong>
                {hit.project && <span className="small"> · {hit.project}</span>}
                {chosen?.id === hit.id && <span className="small"> · Selected</span>}
              </span>
            </button>
          </li>)}
        </ul>}
      </div>
      {chosen && <p className="small" role="status">
        Selected {chosen.title}. <a href={`${composerShare}/artwork/${encodeURIComponent(chosen.id)}`} target="_blank" rel="noopener noreferrer">View original and credits</a>
      </p>}
      <label>Share asset ID <input name="assetId" ref={idRef} onChange={() => setChosen(null)} required maxLength={128} pattern="[a-z0-9][a-z0-9\-]{0,127}" /></label>
      <label><span><input name="reuseConfirmed" ref={reuseRef} type="checkbox" required /> I have permission to reuse this original.</span></label>
      <div><button className="button secondary" type="submit">Import original</button></div>
    </form>
  </details>;
}

type PreviewBackfill = { processed: number; remaining: number; failed: number };

/**
 * Bounded owner action for assets saved before previews existed. It asks the
 * server for one batch and reports exactly what came back; it never infers
 * completion from a non-empty response or from its own optimism.
 */
function PreviewBuilder({ onBuilt }: { onBuilt: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PreviewBackfill | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function build() {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/studio/previews/backfill", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "assets", limit: 10 }),
      });
      if (!response.ok) { setError(`The preview builder answered ${response.status}. No preview counts are available.`); return; }
      const data = await response.json() as Partial<PreviewBackfill>;
      const processed = Number(data.processed) || 0;
      const remaining = Number(data.remaining) || 0;
      const failed = Number(data.failed) || 0;
      setResult({ processed, remaining, failed });
      if (processed > 0) onBuilt();
    } catch { setError("The preview builder could not be reached. No preview counts are available."); }
    finally { setBusy(false); }
  }
  const done = result !== null && result.remaining === 0;
  return <details className="library-preview-build">
    <summary>Build library previews</summary>
    <div className="library-preview-build-body">
      <p className="small">Cards use a small stored preview when one exists. This builds up to 10 at a time for assets that do not have one yet.</p>
      {result && <p role="status">Built <strong>{result.processed}</strong> just now. {result.remaining === 0 ? "The server reports no assets still waiting for a preview." : <>The server reports <strong>{result.remaining}</strong> still waiting for one.</>}{result.failed > 0 && <> {result.failed} could not be built.</>}</p>}
      {error && <p role="alert">{error}</p>}
      <div><button type="button" className="secondary" onClick={() => void build()} disabled={busy || done}>{busy ? "Building previews…" : done ? "No previews left to build" : result ? "Build 10 more" : "Build previews"}</button></div>
    </div>
  </details>;
}

function Library({ projectId, assets, query, filter, canImportShare, canViewStorage, comparisonKind, compareIds }: LibraryProps) {
  const [previewToken, setPreviewToken] = useState(0);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);
  const [alignment, setAlignment] = useState<{ clip: number; message: string } | null>(null);
  const [solidControls, setSolidControls] = useState(() => {
    try {
      return localStorage.getItem("media-studio:solid-comparison") === "true";
    } catch {
      return false;
    }
  });
  const isVideo = comparisonKind === "video";
  const comparisonKey = isVideo ? compareIds.join(",") : "";

  const [solo, setSolo] = useState<number | null>(null);
  const [switchNote, setSwitchNote] = useState("");
  const switching = useRef(0);
  const [pausedAt, setPausedAt] = useState<Record<string, number>>({});

  function rememberMoment(id: string, player: HTMLVideoElement) {
    const time = player.paused && !player.ended && player.currentTime < player.duration
      ? Math.floor(player.currentTime * 1000) / 1000 : 0;
    setPausedAt(current => (current[id] ?? 0) === time ? current : { ...current, [id]: time });
  }

  useEffect(() => {
    setAlignment(null);
    setSolo(null);
    setPausedAt({});
    setSwitchNote("");
    return () => { switching.current++; };
  }, [comparisonKey]);

  function changeView(next: number | null) {
    if (next === solo) return;
    const attempt = ++switching.current;
    setAlignment(null);
    setSwitchNote("");
    // Keep both original players mounted. Moving from a paused pair into a
    // single view selects that player's own frame. Further switches follow it.
    if (next !== null) {
      const target = videoRefs.current[next];
      const source = videoRefs.current[1 - next];
      if (!source || !target) return;
      if (solo !== null || !source.paused) {
        const time = source.currentTime;
        if (!Number.isFinite(target.duration) || target.duration <= 0) {
          setSwitchNote("The other clip isn’t ready. Open Both clips and check playback.");
          return;
        }
        if (time >= target.duration) {
          setSwitchNote(`The other clip ends at ${target.duration.toFixed(2)} seconds. Try an earlier point.`);
          return;
        }
        const resume = !source.paused;
        try {
          target.currentTime = time;
          target.muted = source.muted;
          target.playbackRate = source.playbackRate;
          try { target.volume = source.volume; } catch { /* device volume only */ }
        } catch {
          setSwitchNote("Couldn’t match this moment. Try an earlier point or choose Both clips.");
          return;
        }
        source.pause();
        if (resume) {
          void target.play().catch(() => {
            if (attempt === switching.current) setSwitchNote("Press play to continue from this point.");
          });
        }
      }
    }
    setSolo(next);
  }

  function toggleComparisonMaterial() {
    const solid = !solidControls;
    setSolidControls(solid);
    try {
      localStorage.setItem("media-studio:solid-comparison", String(solid));
    } catch {
      // The current comparison can still use the selected appearance.
    }
  }

  function matchTime(from: number) {
    const source = videoRefs.current[from];
    const other = videoRefs.current[1 - from];
    if (!source || !other) return;
    const report = (message: string) => setAlignment({ clip: from, message });
    if (!Number.isFinite(source.duration) || !Number.isFinite(other.duration) ||
      source.duration <= 0 || other.duration <= 0) {
      report("Wait for both clips to load their duration before matching times.");
      return;
    }
    const time = source.currentTime;
    const label = time.toFixed(2) + " seconds";
    if (time > other.duration) {
      report(`The other clip ends before ${label}. Choose an earlier time.`);
      return;
    }
    try {
      other.currentTime = time;
      source.pause();
      other.pause();
      report(`Both clips are paused at ${label}.`);
    } catch {
      report(`The other clip could not seek to ${label}. Try another time.`);
    }
  }
  const selected = compareIds.map(id => assets.find(asset => asset.id === id && asset.kind === comparisonKind))
    .filter((asset): asset is MediaAssetV1 => Boolean(asset));
  // A link exists only for the deliberate two-asset selection. It carries the
  // opaque ids in the fragment; the session, not the URL, grants access.
  const comparisonLinkValue = selected.length === 2 ? comparisonLink(projectId, selected.map(asset => asset.id)) : null;
  const comparisonUrl = comparisonLinkValue ? new URL(comparisonLinkValue, new URL("/studio", location.origin)).href : null;
  const visible = findMedia(assets, query, filter);
  return <div className="library-workspace">
    <div className="spread library-controls"><div className="row">
      <label className="sr-only" htmlFor="search">Search media</label>
      <input id="search" type="search" maxLength={240} placeholder="Title, caption, format or SHA-256" aria-describedby="media-hint" defaultValue={query} data-input="search" />
      <div className="row" role="group" aria-label="Filter">{(["all", "image", "video", "audio"] as const).map(value => <button key={value} type="button" className="quiet" data-action="filter" data-filter={value} aria-pressed={filter === value}>{value[0].toUpperCase() + value.slice(1)}</button>)}</div>
    </div><div className="row"><div className="row" role="group" aria-label="Comparison mode"><button type="button" className="secondary" data-action="compare-mode" data-kind="image" aria-pressed={comparisonKind === "image"}>Compare stills</button><button type="button" className="secondary" data-action="compare-mode" data-kind="video" aria-pressed={comparisonKind === "video"}>Compare videos</button></div><label className="button secondary library-upload" htmlFor="upload">Upload media<input id="upload" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,audio/mpeg,audio/wav,audio/mp4,.mp3,.wav,.m4a" hidden data-input="upload" /></label></div></div>
    {assets.length > 0 && <p className="small" id="media-hint"><strong role="status">{visible.length} of {assets.length}</strong> · Combine words like <em>portrait video</em> or use <code>is:duplicate</code> to find exact copies in this project.</p>}
    {canViewStorage && <StorageHealthPanel key={projectId} projectId={projectId}/>}
    {canViewStorage && <SavedOutcomes key={`outcomes-${projectId}`} projectId={projectId}/>}
    {canViewStorage && assets.length > 0 && <PreviewBuilder key={`preview-build-${projectId}`} onBuilt={() => setPreviewToken(token => token + 1)}/>}
    {comparisonKind && <section className="compare-panel" aria-labelledby="compare-title" data-solid={solidControls || undefined}>
      <div className="spread"><div><h2 id="compare-title" tabIndex={-1}>{isVideo ? "Compare videos" : "Compare stills"}</h2><p className="small">Choose two {isVideo ? "clips" : "images"} from this studio to review them side by side. Your originals stay unchanged.</p></div><div className="row compare-actions">
        <button type="button" className="secondary" aria-pressed={solidControls} onClick={toggleComparisonMaterial}>Solid</button>
        {comparisonUrl && <><label className="sr-only" htmlFor="compare-link">Private comparison link</label><input id="compare-link" data-compare-link-field hidden readOnly value={comparisonUrl} onFocus={event => event.currentTarget.select()}/><button type="button" className="secondary" data-action="compare-copy-link">Copy comparison link</button></>}
        <button type="button" className="quiet" data-action="compare-clear" disabled={selected.length === 0}>Clear selection</button>
      </div></div>
      <p className="sr-only" role="status">{selected.length} of 2 {isVideo ? "videos" : "images"} selected</p>
      {isVideo && selected.length === 2 && <>
        <div className="row compare-actions compare-view" role="group" aria-label="Video comparison view">
          <button type="button" className="secondary" aria-pressed={solo === null} onClick={() => changeView(null)}>Both clips</button>
          {[0, 1].map(index => <button type="button" key={index} className="secondary"
            aria-pressed={solo === index} onClick={() => changeView(index)}>Clip {index === 0 ? "A" : "B"}</button>)}
        </div>
        <p className="small" role="status">{switchNote || "Choose one clip, then switch to the other at the same moment."}</p>
      </>}
      <div className="compare-grid" data-single={isVideo && solo !== null || undefined} onPlayCapture={event => {
        const playing = event.target;
        if (!(playing instanceof HTMLVideoElement)) return;
        for (const video of event.currentTarget.querySelectorAll("video")) {
          if (video !== playing && !video.paused) video.pause();
        }
      }}>
        {[0, 1].map(index => {
          const asset = selected[index];
          if (!asset) return <div className="compare-empty" key={index}>
            <strong>{index === 0 ? `Choose the first ${isVideo ? "clip" : "still"}` : `Choose another ${isVideo ? "clip" : "still"}`}</strong>
            <span>Use Compare on {isVideo ? "a video" : "an image"} below.</span>
          </div>;
          const facts = [
            asset.width && asset.height ? `${asset.width} × ${asset.height}` : null,
            asset.source,
            isVideo && asset.durationMs ? `${(asset.durationMs / 1000).toFixed(1)}s` : null,
          ].filter(Boolean);
          const version = isVideo ? clipVersion(asset) : "";
          // Same eligibility gate and link contract as AssetViewer: a saved,
          // supported MP4 opens the existing Video Clip tool with the exact
          // signed-in session. A new tab keeps this comparison's playback and
          // selection untouched; the link itself triggers no write or download.
          const savedClipUrl = isVideo ? savedVideoClipUrl(asset) : null;
          const moment = pausedAt[asset.id];
          const clipLabel = moment ? `Open in Video Clip at ${moment}s` : "Open in Video Clip";
          return <figure className="compare-frame" key={asset.id} hidden={isVideo && selected.length === 2 && solo !== null && solo !== index}>
            {isVideo
              ? <video ref={element => { videoRefs.current[index] = element; }} className="compare-video" src={asset.file}
                  onPause={event => rememberMoment(asset.id, event.currentTarget)}
                  onSeeked={event => rememberMoment(asset.id, event.currentTarget)}
                  onPlay={event => rememberMoment(asset.id, event.currentTarget)}
                  onEnded={event => rememberMoment(asset.id, event.currentTarget)}
                  controls playsInline preload="metadata" aria-label={version ? `${asset.title} · ${version}` : asset.title}/>
              : <img src={asset.file} alt={asset.title}/>}
            <figcaption>
              <div>
                <strong>{isVideo && selected.length === 2 && (index === 0 ? "A · " : "B · ")}{asset.title}</strong>
                <span className="small">{facts.join(" · ")}</span>
                {version && <span className="small compare-clip-version">{version}</span>}
              </div>
              {isVideo && selected.length === 2 && solo === null && <div className="compare-transport-actions">
                <button type="button" className="secondary" onClick={() => matchTime(index)} aria-label={`Match other clip to this time from ${asset.title} (clip ${index === 0 ? "A" : "B"})`}>Match other clip to this time</button>
                <p className="compare-align-status small" role="status">{alignment?.clip === index ? alignment.message : ""}</p>
              </div>}
              <div className="row compare-asset-actions">
                {isVideo && asset.download && <a
                  className="button secondary"
                  href={asset.download}
                  download
                  aria-label={`Download video ${asset.title}${version ? ` · ${version}` : ""}`}
                >Download video</a>}
                {savedClipUrl && <a
                  className="button secondary"
                  href={moment ? `${savedClipUrl}&t=${moment}` : savedClipUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${clipLabel} · ${asset.title}${version ? ` · ${version}` : ""}`}
                >{clipLabel}</a>}
                <button type="button" className="secondary" data-action="open-asset" data-id={asset.id}>Open</button>
                <button type="button" className="quiet" data-action="compare-toggle" data-id={asset.id} aria-label={`Remove ${asset.title} from comparison`}>Remove</button>
              </div>
            </figcaption>
          </figure>;
        })}
      </div>
    </section>}
    {assets.length === 0 && <div className="card"><h2>Nothing here yet.</h2><p>Upload a photo or a clip to start the library. You can generate new stills once uploads work.</p><button type="button" className="button" data-action="tab" data-tab="create">Make the first image</button></div>}
    {assets.length > 0 && visible.length === 0 && <p className="notice">No media matches that search or filter. <button type="button" className="quiet" data-action="clear-library">Clear search and filters</button></p>}
    <div className="asset-grid">{visible.map(({ asset, fields, copies }) => <AssetCard fields={fields} copies={copies} key={asset.id} asset={asset} comparisonKind={comparisonKind} selected={compareIds.includes(asset.id)} full={selected.length >= 2} previewToken={previewToken}/>)}</div>
    {canImportShare && <ShareImport key={projectId} projectId={projectId}/>}
    <div className="dropzone library-dropzone" id="dropzone"><p><strong>Drop files here</strong> or use Upload media.</p><p className="small">JPEG, PNG, WebP, MP4, WebM, WAV, MP3 or M4A. Images and audio up to 32 MB, video up to 64 MB.</p></div>
  </div>;
}

type RenderReceipt = {
  storyboard: { id: string; updatedAt: number };
  shots: { assetId: string; sha256: string; startMs: number; endMs: number }[];
  totalMs: number;
  soundtrack: { assetId: string; sha256: string } | null;
  tracks: { assetId: string; sha256: string; role: string; startMs: number; trimStartMs: number; trimEndMs: number; gainDb: number; fadeInMs: number; fadeOutMs: number }[];
  captions: { planId: string; revision: number; songAssetId: string; songSha256: string } | null;
  captionStyle?: string | null;
  framing: { aspect: string; fit: string; quality?: string };
  output: { sha256: string };
};

function PrivateRenderReceipt({ assetId, reentryUrl }: { assetId: string; reentryUrl: string }) {
  const [receipt, setReceipt] = useState<RenderReceipt | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'missing' | 'signed-out' | 'error'>('idle');
  async function load() {
    if (state === 'loading' || state === 'ready' || state === 'missing') return;
    setState('loading');
    try {
      const response = await fetch(`/api/assets/${encodeURIComponent(assetId)}/local-render-receipt`, { credentials: 'same-origin' });
      if (response.status === 401) { setState('signed-out'); return; }
      if (response.status === 404) { setState('missing'); return; }
      const data = await response.json();
      if (!response.ok || !data.receipt) throw new Error('Receipt unavailable');
      setReceipt(data.receipt); setState('ready');
    } catch { setState('error'); }
  }
  return <details className="asset-technical" onToggle={event => { if (event.currentTarget.open) void load(); }}><summary>Private render receipt</summary>
    {state === 'loading' && <p role="status">Loading receipt…</p>}
    {state === 'signed-out' && <p role="alert">Your Studio session has ended. <a href={reentryUrl}>{reentryUrl === "/studio" ? "Sign in to Studio" : "Continue with App Composer"}</a> to view this receipt.</p>}
    {state === 'missing' && <p>No private render receipt is recorded for this asset.</p>}
    {state === 'error' && <p role="alert">The receipt could not be loaded. <button type="button" className="quiet" onClick={() => void load()}>Try again</button></p>}
    {receipt && <><p>The server recorded the saved storyboard and source hashes. Framing, captions and rendering were reported by the browser; the server did not verify the rendered pixels.</p>
      <dl className="kv"><dt>Storyboard</dt><dd>{receipt.storyboard.id} · version {receipt.storyboard.updatedAt}</dd><dt>Frame</dt><dd>{receipt.framing.aspect} · {receipt.framing.fit === 'cover' ? 'centre crop' : 'show whole shot'} · {receipt.framing.quality === 'hd' ? 'HD' : receipt.framing.quality === 'standard' ? 'standard' : 'quality not recorded'}</dd><dt>Duration</dt><dd>{(receipt.totalMs / 1000).toFixed(1)}s</dd><dt>Output SHA-256</dt><dd>{receipt.output.sha256}</dd></dl>
      <p><strong>Shots and saved source hashes</strong></p><ol>{receipt.shots.map((shot, i) => <li key={i}>{shot.assetId} · {shot.startMs}–{shot.endMs} ms<br/>SHA-256 {shot.sha256}</li>)}</ol>
      {receipt.soundtrack && <p>Mixed soundtrack: {receipt.soundtrack.assetId}<br/>SHA-256 {receipt.soundtrack.sha256}</p>}
      {receipt.tracks.length > 0 && <><p><strong>Soundtrack sources</strong></p><ul>{receipt.tracks.map((track, i) => <li key={i}>{track.role}: {track.assetId} · {track.trimStartMs}–{track.trimEndMs} ms · starts {track.startMs} ms · gain {track.gainDb} dB · fades {track.fadeInMs}/{track.fadeOutMs} ms<br/>SHA-256 {track.sha256}</li>)}</ul></>}
      {receipt.captions && <p>Caption look: {receipt.captionStyle === 'lower-third' ? 'left lower-third' : receipt.captionStyle === 'classic' ? 'classic subtitle' : 'not recorded'}<br/>Saved captions: plan {receipt.captions.planId}, revision {receipt.captions.revision}; song {receipt.captions.songAssetId}<br/>SHA-256 {receipt.captions.songSha256}</p>}
    </>}
  </details>;
}

type FootageReceipt = { plan: { id: string; revision: number }; source: { assetId: string; sha256: string; startMs: number; endMs: number }; framing: { aspect: string; fit: string; quality: string; width: number; height: number }; output: { sha256: string } };
function PrivateFootageReceipt({ assetId }: { assetId: string }) {
  const [receipt, setReceipt] = useState<FootageReceipt | null>(null);
  useEffect(() => { const controller = new AbortController(); void fetch(`/api/assets/${encodeURIComponent(assetId)}/footage-export-receipt`, {credentials:'same-origin',signal:controller.signal}).then(response => response.ok ? response.json() : null).then(data => { if (data?.receipt) setReceipt(data.receipt); }).catch(() => {}); return () => controller.abort(); }, [assetId]);
  if (!receipt) return null;
  return <details className="asset-technical"><summary>Private source receipt</summary><p>The server checked the saved source and cut-map revision. The browser reported the render; the server did not verify its pixels.</p><dl className="kv"><dt>Cut map</dt><dd>{receipt.plan.id} · revision {receipt.plan.revision}</dd><dt>Source</dt><dd>{receipt.source.assetId} · {receipt.source.startMs}–{receipt.source.endMs} ms</dd><dt>Source SHA-256</dt><dd>{receipt.source.sha256}</dd><dt>Frame</dt><dd>{receipt.framing.width} × {receipt.framing.height} · {receipt.framing.fit}</dd><dt>Output SHA-256</dt><dd>{receipt.output.sha256}</dd></dl></details>;
}

function AssetVideo({ asset, reentryUrl }: { asset: MediaAssetV1; reentryUrl: string }) {
  const [error, setError] = useState<'signed-out' | 'unavailable' | null>(null);
  async function reportError() {
    try {
      const response = await fetch('/api/session', { credentials: 'same-origin' });
      const session = await response.json();
      setError(session.signedIn === false ? 'signed-out' : 'unavailable');
    } catch { setError('unavailable'); }
  }
  return <><video src={asset.file} controls playsInline preload="metadata" onError={() => void reportError()}/>{error === 'signed-out' && <p className="notice" role="alert">Your Studio session has ended. <a href={reentryUrl}>{reentryUrl === "/studio" ? "Sign in to Studio" : "Continue with App Composer"}</a> to play this video.</p>}{error === 'unavailable' && <p className="notice" role="alert">This video could not be played. Check your connection and try again.</p>}</>;
}

const ProjectThumbnails = lazy(() => import("./project-thumbnails"));
function AssetViewer({ projectImages, canEdit, projectId, task, asset, still, launchKitUrl, reentryUrl }: ViewerProps) {
  const [openedCut, setOpenedCut] = useState("");
  const back = `#/p/${encodeURIComponent(projectId)}/library`;
  if (!asset) return <div className="asset-viewer" data-viewer="true" role="dialog" aria-modal="true" aria-labelledby="viewer-missing-title"><h1 id="viewer-missing-title" className="asset-viewer-title">Asset unavailable</h1><p className="notice">That asset is no longer in the library. <a data-viewer-back href={back}>Back to the library</a> <button type="button" className="quiet" data-action="close-viewer" aria-label="Close the viewer">Close</button></p></div>;
  const isVideo = asset.kind === "video", isAudio = asset.kind === "audio";
  const localRender = isLocalRenderProvenance(asset.caption);
  const shareProvenance = shareImportProvenance(asset.caption);
  const savedClipUrl = savedVideoClipUrl(asset);
  return <div className="asset-viewer" data-viewer="true" role="dialog" aria-modal="true" aria-labelledby="viewer-title">
    <p className="row"><a className="button secondary" data-viewer-back href={back}>← Back to library</a><button type="button" className="button secondary" data-action="close-viewer" aria-label="Close the viewer">Close</button></p>
    {task && <p><a href={`#/p/${projectId}/work/${task.id}`}>← Return to task · {task.title}</a></p>}
    {isVideo && projectImages && <details className="card viewer-thumbnails" key={asset.id}
      onToggle={event => { if (event.currentTarget.open) setOpenedCut(asset.id); }}>
      <summary>Compare titles and thumbnails for this cut</summary>
      {openedCut === asset.id && <Suspense fallback={<p role="status">Opening thumbnail sets…</p>}>
        <ProjectThumbnails cut={asset} projectId={projectId} images={projectImages} canEdit={!!canEdit}/>
      </Suspense>}
    </details>}
    <div className="viewer">
      <div className="stage">{isVideo ? <AssetVideo key={asset.id} asset={asset} reentryUrl={reentryUrl}/> : isAudio ? <div className="audio-stage"><canvas width="840" height="200" data-waveform={asset.file} aria-hidden="true"/><audio src={asset.file} controls preload="metadata"/></div> : <img src={asset.file} alt={asset.title}/>}</div>
      <aside className="card stack"><div><p className="eyebrow">{asset.kind} · {asset.source}</p><h1 id="viewer-title" className="asset-viewer-title">{asset.title}</h1></div>
        {shareProvenance ? <p>Imported from Woodhouse Share.</p> : localRender ? <p>MP4 rendered on this device from a saved storyboard{asset.caption?.includes('; owner-confirmed captions') ? ', with saved captions' : ''}.</p> : asset.caption && <p>{asset.caption}</p>}
        <dl className="kv"><dt>Size</dt><dd>{bytesLabel(asset.bytes)}</dd>{Boolean(asset.width) && <><dt>Frame</dt><dd>{asset.width} × {asset.height}</dd></>}{Boolean(asset.durationMs) && <><dt>Duration</dt><dd>{(asset.durationMs! / 1000).toFixed(1)}s</dd></>}{isAudio && Boolean(asset.sampleRate) && <><dt>Audio</dt><dd>{asset.sampleRate} Hz · {asset.channels ?? "—"} channel{asset.channels === 1 ? "" : "s"}</dd></>}<dt>Type</dt><dd>{asset.mime}</dd><dt>Added</dt><dd>{dateLabel(asset.createdAt)}</dd></dl>
        {asset.hasLocalRenderReceipt && <PrivateRenderReceipt key={asset.id} assetId={asset.id} reentryUrl={reentryUrl}/>}
        {asset.songOutput && <p className="small">
          Saved with revision {asset.songOutput.revision} · {asset.songOutput.format} ·{" "}
          <a href={`#/p/${encodeURIComponent(projectId)}/assemble/song/${encodeURIComponent(asset.songOutput.planId)}`}>Open current cut</a>
        </p>}
        {isVideo && !asset.songOutput && <PrivateFootageReceipt key={asset.id} assetId={asset.id}/>}
        {/^asset_[a-f0-9]{32}$/.test(asset.id) && <a href={`#/p/${encodeURIComponent(projectId)}/work/asset/${asset.id}`}>Plan work for this file</a>}
        <AssetUses key={`uses-${asset.id}`} projectId={projectId} assetId={asset.id}/>
        {isVideo && <details className="asset-technical"><summary>Restyle this clip</summary><FootageRestyle key={asset.id} projectId={projectId} assetId={asset.id}/></details>}
        <details className="asset-technical"><summary>Technical details</summary><dl className="kv"><dt>SHA-256</dt><dd>{asset.sha256}</dd></dl>{localRender && <p>{asset.caption}</p>}{shareProvenance && <div><p>{shareProvenance.credit}</p><p><a href={shareProvenance.catalogue} target="_blank" rel="noopener noreferrer">Share catalogue record</a>{shareProvenance.source && <> · <a href={shareProvenance.source} target="_blank" rel="noopener noreferrer">Source notes</a></>}</p></div>}</details>
        <div className="row"><a className="button secondary" href={asset.download} download>Download</a>{savedClipUrl && <a className="button secondary" href={savedClipUrl}>Open in Video Clip</a>}<button type="button" className="secondary" data-action="rename-asset" data-id={asset.id}>Rename</button>{still && <button type="button" className="secondary" data-action="vary-asset" data-id={still.id}>{isVideo ? "Make a variation of its still" : "Make a variation"}</button>}</div>
        <div className="row"><button type="button" className="secondary" data-action="animate-asset" data-id={asset.id} disabled={asset.kind !== "image"}>Animate this still</button><button type="button" className="secondary" data-action="publish-asset" data-id={asset.id}>Publish page</button><button type="button" className="secondary" data-action="review-asset" data-id={asset.id} disabled={asset.kind === "audio"}>Review privately</button></div>
        {asset.kind === "image" && <div className="row"><button type="button" className="secondary" data-action="edit-asset" data-mode="fill" data-id={asset.id}>Masked fill / outpaint</button><button type="button" className="secondary" data-action="edit-asset" data-mode="cutout" data-id={asset.id}>Remove background</button><button type="button" className="secondary" data-action="edit-asset" data-mode="upscale" data-id={asset.id}>Upscale ×2</button></div>}
        {still ? <div className="stack launch-kit-source"><p className="eyebrow">Launch Kit source</p><div className="row"><a className="button secondary" href={still.download} download={`launch-kit-source-${still.id}.${extension(still.mime)}`}>{isVideo ? "Download poster for Launch Kit" : "Download for Launch Kit"}</a>{launchKitUrl && <a className="button secondary" href={launchKitUrl} target="_blank" rel="noopener noreferrer">Open Launch Kit</a>}</div><p className="small">{isVideo ? `1. Download the retained still${still.title ? ` “${still.title}”` : ""}. 2. Import that still into Launch Kit. The clip stays here; only the still becomes the source artwork.` : "1. Download the still. 2. Import it into Launch Kit as the source artwork. Finishing and export stay in Launch Kit."}{!launchKitUrl && " Open your own Launch Kit installation to import it."}</p></div> : <p className="notice asset-no-source">{isVideo ? "This clip has no retained poster or source still, so it cannot supply Launch Kit artwork or a variation reference. Choose a still in the library instead." : "This file type cannot be imported into Launch Kit or used as a variation reference. Upload a JPEG, PNG or WebP still."}{isVideo && <> <button type="button" className="quiet" data-action="choose-still">Choose a still</button></>}</p>}
        {isVideo && still && <p className="small">A variation uses “{still.title}”, the still, not this clip.</p>}
        <button type="button" className="quiet" data-action="delete-asset" data-id={asset.id}>Delete from library</button>
      </aside>
    </div>
  </div>;
}

let root: Root | undefined;
export function renderWork(container:HTMLElement,props:WorkProps):void { root ??= createRoot(container); flushSync(()=>root!.render(<ProjectWork key={props.project.id} {...props}/>)); }
export function renderLibrary(container: HTMLElement, props: LibraryProps): void { root ??= createRoot(container); flushSync(() => root!.render(<Library {...props}/>)); }
export function renderViewer(container: HTMLElement, props: ViewerProps): void { root ??= createRoot(container); flushSync(() => root!.render(<AssetViewer {...props}/>)); }
export function renderCreate(container: HTMLElement, props: CreateProps): void { root ??= createRoot(container); flushSync(() => root!.render(<CreateWorkbench {...props}/>)); }
export function renderHistory(container: HTMLElement, props: HistoryProps): void { root ??= createRoot(container); flushSync(() => root!.render(<History {...props}/>)); }
export function renderPublish(container: HTMLElement, props: PublishProps): void { root ??= createRoot(container); flushSync(() => root!.render(<Publish {...props}/>)); }
export function renderAssemble(container: HTMLElement, props: AssembleProps): void { root ??= createRoot(container); flushSync(() => root!.render(<Assemble {...props}/>)); }
export function renderSettings(container: HTMLElement, props: SettingsProps): void { root ??= createRoot(container); flushSync(() => root!.render(<Settings {...props}/>)); }
export function unmountMedia(): void { if (root) { root.unmount(); root = undefined; } }
