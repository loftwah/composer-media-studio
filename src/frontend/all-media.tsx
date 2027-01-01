import { VideoFrame } from "./video-frame";
import { ReleaseCheck } from "./release-check";
import { checkOriginal } from "./check-original.ts";
import { useEffect, useRef, useState } from "react";
import type { ProjectSummaryV1 } from "./contracts";
import { composerShare } from "../lib/composer-share.ts";

interface FileItem {
  id: string; project_id: string; title: string; name: string;
  caption: string; kind: string; mime: string; bytes: number;
  sha256?:string; copies?:number; preview: number; duration_ms: number | null; width: number | null; height: number | null;
}

function CheckFile({ project }: { project: string }) {
  const current = useRef<AbortController | null>(null);
  const [message, setMessage] = useState("");
  const [match, setMatch] = useState<{ title:string; href:string } | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function compare(file: File) {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setMessage("Checking the saved original…");
    setMatch(null);
    try {
      const found = await checkOriginal(project, file, controller.signal);
      if (controller.signal.aborted) return;
      setMatch(found);
      setMessage(found ? "Exact match. Open" : "No record matches the file’s bytes, size and type in this studio.");
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error && !(error instanceof TypeError)
        ? error.message : "Couldn’t verify this file. Check your connection and try again.");
    }
  }
  return <details>
    <summary>Check for a saved original</summary>
    {project ? <>
      <p>Only the fingerprint, size and file type go to the selected studio. Studio checks the saved bytes without sending the original to your browser.</p>
      <label>Choose a file to check
        <input type="file" onChange={event => {
          const file = event.currentTarget.files?.[0];
          if (file) void compare(file);
          event.currentTarget.value = "";
        }} />
      </label>
      <p role="status">{message} {match && <a href={(location.pathname === "/share-source" ? "/studio" : "")+match.href}>{match.title}</a>}</p>
    </> : <p>Choose a studio above to compare a file without uploading it.</p>}
  </details>;
}

function Thumbnail({ file, previews }: { file: FileItem; previews: boolean }) {
  const [unavailable, setUnavailable] = useState(false);
  if (unavailable) return <b>Image unavailable</b>;
  const id = encodeURIComponent(file.id);
  const original = "/api/assets/" + id + "/file";
  return <img loading="lazy" alt=""
    src={previews && file.preview ? "/api/studio/assets/" + id + "/preview" : original}
    onError={event => {
      if (event.currentTarget.getAttribute("src") === original) setUnavailable(true);
      else event.currentTarget.src = original;
    }}/>;
}

function FilePreview({ file }: { file: FileItem }) {
  const [failed, setFailed] = useState(false);
  const props = {
    src: "/api/assets/" + encodeURIComponent(file.id) + "/file",
    onError: () => setFailed(true),
  };
  return <div className="cue-screen">
    {failed ? <div role="alert">Preview unavailable. <button onClick={() => setFailed(false)}>Try again</button></div>
      : file.kind === "image" ? <img {...props} alt={file.caption || file.title}/>
      : file.kind === "audio" ? <audio {...props} controls preload="metadata" aria-label={file.title}/>
      : <video {...props} controls playsInline preload="metadata" aria-label={file.title}/>}
  </div>;
}

function PreviewDeck({ items, initial, dismiss }: {
  items: FileItem[]; initial: number; dismiss: () => void;
}) {
  const [index, select] = useState(initial);
  const dialog = useRef<HTMLDialogElement>(null);
  const file = items[index];
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function step(by: number) {
    select(position => (position + by + items.length) % items.length);
  }
  return <dialog className="cue-deck" aria-label="Media preview" ref={dialog} onClose={dismiss}
    onKeyDown={event => {
      if (event.target instanceof HTMLMediaElement || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        step(event.key === "ArrowRight" ? 1 : -1);
      }
    }}>
    <header>
      <div aria-live="polite" aria-atomic="true">
        <small>{index + 1} / {items.length} on this page · {file.name}</small>
        <strong title={file.title || file.id}>{file.title || file.id}</strong>
      </div>
      <button className="secondary" onClick={() => dialog.current?.close()}>Close</button>
    </header>
    <FilePreview key={file.id} file={file}/>
    <footer>
      <button className="secondary" disabled={items.length === 1} onClick={() => step(-1)} aria-keyshortcuts="ArrowLeft">Previous</button>
      <button className="secondary" disabled={items.length === 1} onClick={() => step(1)} aria-keyshortcuts="ArrowRight">Next</button>
      <a className="button" href={assetPath(file)} onClick={() => dialog.current?.close()}>Open file</a>
    </footer>
  </dialog>;
}

function assetPath(file: FileItem) {
  return (location.pathname === "/share-source" ? "/studio" : "") + "#/a/" + encodeURIComponent(file.project_id) + "/" + encodeURIComponent(file.id);
}

export function AllMedia({projects}: {projects: ProjectSummaryV1[]}) {
  const embedded = location.pathname === "/share-source";
  const [params, update] = useState(() => new URLSearchParams(location.search));
  const [result, show] = useState<{ previews: boolean; items: FileItem[]; total: number } | null>();
  const [list, toggle] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const offset = Number(params.get("offset")) || 0;
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("offset");
    if (key === "q" && /^sha256:[a-f0-9]{64}$/.test(value)) next.delete("kind");
    if (value) next.set(key, value); else next.delete(key);
    // Keep private search terms out of navigation on reload.
    const saved = new URLSearchParams(next);
    saved.delete("q");
    if(next.has("q")) saved.delete("offset");
    history.replaceState(history.state, "", location.pathname + "?" + saved);
    setPreview(null);
    show(undefined);
    update(next);
  }
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/library/search", {method:"POST",headers:{"content-type":"application/json"},
          body:JSON.stringify(Object.fromEntries(params)),signal:controller.signal});
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!controller.signal.aborted) show(data);
      } catch { if (!controller.signal.aborted) show(null); }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [params]);
  return <div className="all-media">
    {!embedded && <header className="creative-intro">
      <div><a href="/">Your studios</a><h1>All media</h1>
      <p>Includes private files. Open a file to review it before sharing.</p></div>
      <a href={composerShare + "/library"} className="button secondary">Browse public media</a>
    </header>}
    <div className="media-tools">
      <input type="search" placeholder="Search titles, captions and studios" aria-label="Search media" maxLength={160} value={params.get("q") ?? ""} onChange={e=>change("q",e.target.value)}/>
      <select aria-label="Studio" value={params.get("project") ?? ""} onChange={e=>change("project",e.target.value)}>
        <option value="">All studios</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <button className="secondary" onClick={()=>toggle(!list)}>{list?"Grid view":"List view"}</button>
      <div role="group" aria-label="Media type" className="media-kinds">
        {Object.entries({ "": "All", image: "Images", video: "Videos", audio: "Audio" }).map(([kind, label]) =>
          <button key={kind} aria-pressed={(params.get("kind") ?? "") === kind}
            onClick={() => change("kind", kind)}>{label}</button>)}
      </div>
    </div>
    <details className="media-checks">
      <summary>Check originals, copies and releases</summary>
      <div className="row">
        <button className="secondary" aria-pressed={params.get("q")==="is:duplicate"}
          onClick={()=>change("q",params.get("q")==="is:duplicate"?"":"is:duplicate")}>
          {params.get("q")==="is:duplicate"?"Show all files":"Find copies"}
        </button>
        <small>Copies share a saved fingerprint within the selected studios. Check the original before reuse.</small>
      </div>
      <CheckFile key={params.get("project")} project={params.get("project") ?? ""}/>
      <ReleaseCheck key={"release-"+params.get("project")} project={projects.find(p=>p.id===params.get("project"))?.id??""} find={q=>change("q",q)}/>
    </details>
    <div role="status">{result === null ? <>Couldn’t load your files. <button onClick={()=>update(new URLSearchParams(params))}>Try again</button></> :
      !result ? "Finding files…" : result.total ? `${offset+1}–${offset+result.items.length} of ${result.total} · Newest first` : <>No matching files. <button onClick={()=>{history.replaceState(null,"",location.pathname+"?media=all");update(new URLSearchParams("media=all"))}}>Clear filters</button></>}</div>
    <div className={list?"media-list":"media-grid"}>{result?.items.map((f,index)=>{
      return <div key={f.id} className="file-match"><a href={assetPath(f)}>
        {f.kind==="image"?<Thumbnail file={f} previews={result.previews}/>:f.kind==="video"?<VideoFrame id={f.id} duration={f.duration_ms}/>:<b>Audio {f.duration_ms ? (f.duration_ms/1000).toFixed(1)+"s":""}</b>}
        <span><strong>{f.title || f.id}</strong><small>{f.name} · {f.kind}</small>
          {list && f.caption && <span>{f.caption}</span>}
          <small>{f.mime.split("/")[1]?.toUpperCase()} · {f.width && f.height ? f.width+" × "+f.height+" · ":""}{(f.bytes/1048576).toFixed(2)} MB</small></span>
      </a>
      <button className="cue-key" aria-label={`Preview ${f.title || f.id}`} aria-haspopup="dialog"
        onClick={() => setPreview(index)}>Preview</button>
      {f.sha256 && <button className="secondary" onClick={()=>change("q","sha256:"+f.sha256)}
        aria-label={`Find files with the same fingerprint as ${f.title || f.id}`}>
        {f.copies && f.copies>1 ? `${f.copies} copies · ` : "SHA-256 · "}{f.sha256.slice(0,10)}
      </button>}
      </div>
    })}</div>
    {preview !== null && result?.items[preview] &&
      <PreviewDeck items={result.items} initial={preview} dismiss={() => setPreview(null)}/>}
    <nav className="row" aria-label="Media pages">
      {offset>0 && <button onClick={()=>{change("offset",String(Math.max(0,offset-36)));window.scrollTo(0,0)}}>Previous</button>}
      {result && offset+36<result.total && <button onClick={()=>{change("offset",String(offset+36));window.scrollTo(0,0)}}>Next</button>}
    </nav>
  </div>;
}
