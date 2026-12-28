import { usePreviewSound } from "./preview-sound";
import { ALL_FORMATS, BlobSource, Input } from "mediabunny";
import { localAudioFits, trimWavFits, MAX_LOCAL_AUDIO_SECONDS, MAX_LOCAL_PCM_BYTES, MAX_TRIM_SECONDS, DEFAULT_TRIM_SECONDS } from "./local-audio-limits.ts";
import { probeMediaTrack } from "./media-probe";
import { LocalImport } from "./local-import";
import {
  localMixTokenFromHash, receiveLocalMix, localMixToolUrl, localTrimFits, newLocalMixToken, openLocalMixHandoff, type LocalMixHandoff,
} from "./local-mix-handoff";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { encodeWav } from "../../public/wav.js";
import { AudioCutList } from "./audio-cut-list";
import { copySlice } from "./audio-cuts";
import { LOW_CUT_HZ } from "./audio-trim-low-cut";
import { moveSelection } from "./move-selection";
import "./audio-trim.css";

const MAX_BYTES = 16 * 1024 * 1024;
const afterHours = {
  hash: "#example=after-hours",
  url: "/samples/after-hours-lesson-v1.mp3",
  name: "After Hours — lesson excerpt.mp3",
  original: "https://fm.loftwah.com/media/refined/After%20Hours.mp3",
  bytes: 1_442_025,
};

function AudioTrim() {
  const sound = usePreviewSound();
  const [file, setFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState("");
  const [outputUrl, setOutputUrl] = useState("");
  const [outputBlob, setOutputBlob] = useState<Blob | null>(null);
  const [importing, setImporting] = useState(false);
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [fadeIn, setFadeIn] = useState(0);
  const [fadeOut, setFadeOut] = useState(0);
  const [lowCut, setLowCut] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingExample, setLoadingExample] = useState(false);
  const [entry, setEntry] = useState(() => location.hash);
  const showExample = entry === afterHours.hash;
  // Settings recorded only when a render succeeds: proof of what the finished
  // WAV actually contains, not what the controls currently show.
  const [applied, setApplied] = useState<{ settings: string; filename: string; seconds: number } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const loopPlayer = useRef<HTMLAudioElement>(null);
  const original = useRef<HTMLAudioElement>(null);
  const exported = useRef<HTMLAudioElement>(null);
  const preview = useRef<HTMLAudioElement | null>(null);
  const [position, setPosition] = useState(0);
  const [looping, setLooping] = useState(false);
  const length = buffer?.duration ?? 0;
  const valid = start >= 0 && end <= length && end > start;
  const locked = busy || importing || loadingExample;

  function stopLoop() {
    const audio = preview.current;
    if (!audio) return;
    preview.current = null;
    audio.pause();
    audio.ontimeupdate = null;
    URL.revokeObjectURL(audio.src);
    audio.removeAttribute("src");
    audio.load();
    setLooping(false);
    setPosition(original.current?.currentTime ?? 0);
  }

  function listen(wav: Blob) {
    original.current?.pause();
    exported.current?.pause();
    const audio = loopPlayer.current;
    if (!audio) return;
    // Read the source directly even if its native volumechange is still queued.
    if (original.current) sound.change(original.current.muted, original.current.volume);
    audio.src = URL.createObjectURL(wav);
    preview.current = audio;
    audio.loop = true;
    audio.ontimeupdate = () => {
      if (preview.current === audio) setPosition(start + audio.currentTime);
    };
    setPosition(start);
    setLooping(true);
    setMessage("");
    void audio.play().catch(() => {
      if (preview.current !== audio) return;
      stopLoop();
      setMessage("Could not loop this selection. Choose Make WAV to play it in the audio player.");
    });
  }

  function seek(value: number) {
    stopLoop();
    const track = original.current;
    if (!track) return;
    track.pause();
    track.currentTime = value;
    setPosition(value);
  }

  const span = end - start;
  const movable = valid && length - span >= .01;
  const lastTick = movable ? Math.ceil((length - span) * 100 - 1e-8) : 0;
  function moveCut(target: number) {
    const next = moveSelection(start, end, length, target);
    if (!next || locked || looping) return;
    seek(next.start);
    setStart(next.start);
    setEnd(next.end);
    setMessage("");
  }

  function selectTenSeconds() {
    // Use the same hundredths as the fields. Near the end, move the entire
    // selection back so the exported clip is still exactly ten seconds.
    const at = Math.round(position * 100);
    const first = Math.min(at, Math.floor(length * 100) - 1000);
    if (first < 0) return;
    seek(first / 100);
    setStart(first / 100);
    setEnd((first + 1000) / 100);
    setMessage(fadeIn + fadeOut > 10
      ? "Shorten the fades to fit the ten-second selection."
      : first < at ? "Selected the last ten seconds." : "Selected ten seconds from the playhead.");
  }

  function mark(edge: "start" | "end") {
    original.current?.pause();
    const time = position >= length ? length : Math.min(length, Math.round(position * 100) / 100);
    if (edge === "start") setStart(time);
    else setEnd(time);
    setMessage("");
  }
  useEffect(() => {
    document.addEventListener("visibilitychange", stopLoop);
    return () => {
      document.removeEventListener("visibilitychange", stopLoop);
      stopLoop();
    };
  }, []);
  const chooser = useRef<HTMLInputElement>(null);
  const revision = useRef(0);
  const exampleRequest = useRef<AbortController | null>(null);
  useEffect(() => () => { if (sourceUrl) URL.revokeObjectURL(sourceUrl); }, [sourceUrl]);
  useEffect(() => () => { if (outputUrl) URL.revokeObjectURL(outputUrl); }, [outputUrl]);
  useEffect(() => {
    const navigate = () => setEntry(location.hash);
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  useEffect(() => () => {
    revision.current++;
    exampleRequest.current?.abort();
  }, []);
  // A finished WAV outlives draft edits: only a successful replacement, or a
  // valid new source, clears it. The draft key is compared with the recorded
  // one on every render, so returning to the same settings drops the note.
  const draft = [start, end, fadeIn, fadeOut, lowCut].join("|");
  const previous = applied !== null && applied.settings !== draft;
  const handoff = useRef<LocalMixHandoff | null>(null);
  const [sending, setSending] = useState(false);
  const currentWav = useRef<Blob | null>(null);
  useLayoutEffect(() => {
    currentWav.current = previous || locked ? null : outputBlob;
    return () => { currentWav.current = null; };
  }, [previous, locked, outputBlob]);
  useEffect(() => () => handoff.current?.close(), []);

  function addToVideo() {
    const wav = currentWav.current;
    if (!wav || !applied || handoff.current || !localTrimFits(wav)) return;
    stopLoop();
    original.current?.pause();
    exported.current?.pause();
    const token = newLocalMixToken();
    const url = localMixToolUrl("addMusic", token);
    const fallback = "Save WAV, then choose it as the audio in Add Music.";
    if (!url) { setMessage(fallback); return; }
    handoff.current = openLocalMixHandoff({
      popup: window.open(url, "_blank"), token, origin: window.location.origin,
      file: new File([wav], applied.filename, { type: wav.type }),
      isCurrent: () => currentWav.current === wav,
      onStatus: status => setMessage(status === "sent"
        ? "Sent the WAV to Add Music. Choose your video there."
        : status === "stale" ? "The trim changed. Check the current WAV and try again."
        : "Add Music did not receive the clip. " + fallback),
      onDone: () => { handoff.current = null; setSending(false); },
    });
    if (!handoff.current) { setMessage("The new tab was blocked. " + fallback); return; }
    setSending(true);
    setMessage("Opening Add Music…");
  }
  useEffect(() => {
    if (!buffer || !canvas.current) return;
    const ctx = canvas.current.getContext("2d");
    if (!ctx) return;
    const { width, height } = canvas.current;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--teal").trim();
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    const step = buffer.length / width;
    for (let x = 0; x < width; x++) {
      let peak = 0;
      const first = Math.floor(x * step);
      const limit = Math.min(buffer.length, Math.ceil((x + 1) * step));
      for (const samples of channels) {
        for (let j = first; j < limit; j++) peak = Math.max(peak, Math.abs(samples[j]));
      }
      ctx.fillRect(x, height / 2 - peak * height / 2, 1, Math.max(1, peak * height));
    }
  }, [buffer]);
  const [incoming] = useState(() => localMixTokenFromHash(window.location.hash));
  const stopReceive = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!incoming || revision.current || exampleRequest.current) return;
    setMessage("Waiting for the soundtrack from Video Clip…");
    stopReceive.current = receiveLocalMix({
      token: incoming, origin: window.location.origin, opener: window.opener, acceptWav: "only",
      onDeliver: wav => { void choose(wav); },
      onStatus: () => setMessage("The soundtrack didn’t arrive. Save the WAV in Video Clip and choose it here."),
    });
    return () => stopReceive.current?.();
  }, [incoming]);

  function refuse(text: string, retained: boolean) {
    setMessage(retained ? `${text} Your current track is still ready.` : text);
    const element = chooser.current;
    if (element) element.value = "";
    const activeElement = document.activeElement;
    if (element && (!activeElement || activeElement === document.body || activeElement === element)) element.focus();
  }
  async function choose(next: File | undefined) {
    if (busy || importing) return;
    if (!next) return;
    stopReceive.current?.();
    stopLoop();
    const current = ++revision.current;
    const retained = file !== null;
    if (next.size > MAX_BYTES) { refuse("Choose a file under 16 MB.", retained); return; }
    setBusy(true);
    try {
      const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(next) });
      let info: { seconds: number; channels: number; sourceRate: number };
      try {
        const track = await probeMediaTrack(() => input.getPrimaryAudioTrack(), "audio");
        if (!track || !await track.canDecode()) throw new Error("This browser cannot decode that audio file.");
        const channels = await track.getNumberOfChannels(), sourceRate = await track.getSampleRate();
        const first = await track.getFirstTimestamp(), end = await track.computeDuration();
        info = { seconds: end - first, channels, sourceRate };
      } finally { input.dispose(); }
      if (current !== revision.current) return;
      const context = new AudioContext();
      let decoded: AudioBuffer;
      try {
        if (!localAudioFits({ ...info, deviceRate: context.sampleRate })) throw new Error("Choose mono or stereo audio up to 5 minutes that decodes to at most 128 MiB on this device.");
        decoded = await context.decodeAudioData(await next.arrayBuffer());
        if (!Number.isFinite(decoded.duration) || decoded.duration <= 0 || decoded.duration > MAX_LOCAL_AUDIO_SECONDS || decoded.numberOfChannels > 2 || decoded.length * decoded.numberOfChannels * 4 > MAX_LOCAL_PCM_BYTES) throw new Error("The decoded audio exceeds this tool's local limits.");
      } finally { await context.close(); }
      if (current !== revision.current) return;
      setPosition(0);
      setFile(next);
      setBuffer(decoded);
      setSourceUrl(URL.createObjectURL(next));
      setStart(0);
      setEnd(decoded.duration > MAX_TRIM_SECONDS ? Math.min(decoded.duration, DEFAULT_TRIM_SECONDS) : decoded.duration);
      setFadeIn(0);
      setFadeOut(0);
      setLowCut(false);
      setOutputUrl("");
      setOutputBlob(null);
      setApplied(null);
      setMessage("Ready. Choose a start and end, then make your WAV.");
    } catch (error) {
      if (current === revision.current) refuse(error instanceof Error ? error.message : "Could not open this file.", retained);
    }
    finally { if (current === revision.current) setBusy(false); }
  }
  async function loadExample() {
    if (busy || importing || exampleRequest.current) return;
    stopReceive.current?.();
    stopLoop();
    const controller = new AbortController();
    exampleRequest.current = controller;
    setLoadingExample(true);
    try {
      const response = await fetch(afterHours.url, {
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (!response.ok || response.headers.get("Content-Type") !== "audio/mpeg" ||
          Number(response.headers.get("Content-Length")) !== afterHours.bytes) {
        await response.body?.cancel();
        throw new Error("The example could not be downloaded.");
      }
      const audio = await response.blob();
      if (audio.size !== afterHours.bytes) throw new Error("The example download was incomplete.");
      await choose(new File([audio], afterHours.name, { type: audio.type }));
    } catch {
      if (!controller.signal.aborted) setMessage(
        file ? "The example could not be loaded. Your current track is still ready." : "The example could not be loaded. Try again or choose your own audio.",
      );
    } finally {
      exampleRequest.current = null;
      if (!controller.signal.aborted) setLoadingExample(false);
    }
  }
  function makeClip(loop = false) {
    stopLoop();
    if (!buffer || busy) return;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > buffer.duration || start >= end) { setMessage("Choose an end after the start and within the track."); return; }
    const length = end - start;
    if (length > MAX_TRIM_SECONDS) { setMessage("Choose a clip no longer than 3 minutes."); return; }
    if (!Number.isFinite(fadeIn) || !Number.isFinite(fadeOut) || fadeIn < 0 || fadeOut < 0 || fadeIn + fadeOut > length) { setMessage("Fades must fit inside the selected clip."); return; }
    const first = Math.round(start * buffer.sampleRate);
    const frames = Math.min(buffer.length - first, Math.round(length * buffer.sampleRate));
    if (frames < 1) { setMessage("Select a longer clip."); return; }
    if (!trimWavFits(frames, buffer.numberOfChannels)) { setMessage("This clip exceeds the local output memory limit. Choose a shorter clip."); return; }
    let result: AudioBuffer;
    try {
      const context = new OfflineAudioContext(buffer.numberOfChannels, frames, buffer.sampleRate);
      result = context.createBuffer(buffer.numberOfChannels, frames, buffer.sampleRate);
    } catch {
      setMessage("This browser cannot create the audio clip. Try a shorter file or another browser.");
      return;
    }
    copySlice(buffer,result,first,frames,0,{start,end,fadeIn,fadeOut,lowCut});
    const wav = encodeWav(result);
    if (loop) return listen(wav);
    const sourceName = file?.name.replace(/\.[^.]+$/, "") || "audio";
    const treatment = lowCut ? `-low-cut-${LOW_CUT_HZ}hz` : "";
    setOutputBlob(wav);
    setOutputUrl(URL.createObjectURL(wav));
    setApplied({ settings: draft, seconds: frames / buffer.sampleRate, filename: `${sourceName}-trimmed${treatment}.wav` });
    setMessage("Your WAV is ready to play or save.");
  }
  const change = (setter: (n: number) => void, value: string) => { stopLoop(); setter(value === "" ? NaN : Number(value)); };
  return <main className="trim-page" id="main">
    <header><a href="/">← Media Studio</a><h1>Trim a song</h1><p>Choose a short audio file, mark the part you want and save a WAV. Your source stays on this device; you can choose to upload the finished clip to Studio.</p><p><a href="/tools/audio-compare">Compare two WAVs</a></p></header>
    <section {...sound.listeners} className="trim-work" aria-labelledby="source-heading"><h2 id="source-heading">Your audio</h2>
      {entry === "#album" && !outputUrl && <p className="trim-note" id="album">
        Choose a recording you can share. Move the playhead and choose Select 10 seconds, or mark a shorter section of at least 0.25 seconds. Listen with Loop selection, then choose Make WAV and Save WAV.
      </p>}
      {(showExample || !file) && <div className="trim-example" id={afterHours.hash.slice(1)} tabIndex={-1}>
        {showExample ? <>
          <button type="button" disabled={busy || importing || loadingExample} onClick={() => void loadExample()}>{file ? "Replace audio with After Hours excerpt" : "Load After Hours excerpt"}</button>
          <p className="trim-note">36-second excerpt from <a href={afterHours.original}>After Hours by LoftwahFM</a>, made with Suno. Choose a 15-second section and add fades.</p>
        </> : <a href={afterHours.hash}>Try an example</a>}
      </div>}
      <label className="trim-file">
        Choose audio
        <input
          ref={chooser}
          type="file"
          accept="audio/*,.mp3,.wav,.m4a"
          disabled={importing || loadingExample}
          aria-disabled={busy}
          onClick={event => { if (busy) event.preventDefault(); }}
          onChange={event => { if (!busy && !importing && !exampleRequest.current) void choose(event.currentTarget.files?.[0]); }}
        />
      </label>
      <p className="trim-note">Sources up to 16 MB and 5 minutes, mono or stereo. Make a WAV of up to 3 minutes and 64 MiB; high-rate audio may need a shorter selection. Longer sources start with a 60-second selection. Decoded audio must fit within 128 MiB on this device; browser support varies.</p>
      {file && buffer && <><p><strong>{file.name}</strong> · {buffer.duration.toFixed(2)} seconds</p>
        <div className="trim-wave-track">
          <canvas ref={canvas} width="800" height="110" className="trim-wave" aria-label="Waveform of the original audio" role="img"/>
          {valid && <span className="trim-range" style={{ left: start / length * 100 + "%", width: (end - start) / length * 100 + "%" }}/>}
          <span className="trim-head" style={{ left: Math.min(100, position / length * 100) + "%" }}/>
          <input type="range" aria-label="Audio playhead" aria-valuetext={position.toFixed(2) + " seconds"}
            min={0} max={length} step="0.01" disabled={locked}
            value={position} onChange={e => seek(+e.target.value)} />
        </div>
        <div className="trim-time">
          <span>{looping ? "Loop" : "Playhead"} {position.toFixed(2)} s</span>
          <strong>{valid ? (end - start).toFixed(2) + " s selected" : "Check start and end"}</strong>
        </div>
        <div className="trim-shuttle" role="group" aria-label="Move the cut without changing its length">
          <button className="secondary" disabled={!movable || locked || looping || start <= 0}
            onClick={() => moveCut(start - span)} aria-label="Previous cut" title="Move back one selection length">
            <svg viewBox="0 0 20 16" aria-hidden="true"><path d="M2 1h2v14H2zM18 1v14L6 8z"/></svg>
          </button>
          <label>Move selection
            <span>{valid ? `${start.toFixed(2)} – ${end.toFixed(2)} s` : "Check times"}</span>
            <input type="range" min={0} max={lastTick || 1} step={1}
              disabled={!movable || locked || looping} aria-label="Move selection"
              aria-valuetext={valid ? `${start.toFixed(2)} to ${end.toFixed(2)} seconds` : "Check times"}
              value={movable ? (end === length ? lastTick : Math.round(start * 100)) : 0}
              onChange={event => moveCut(+event.currentTarget.value / 100)}/>
          </label>
          <button className="secondary" disabled={!movable || locked || looping || end >= length}
            onClick={() => moveCut(start + span)} aria-label="Next cut" title="Move forward one selection length">
            <svg viewBox="0 0 20 16" aria-hidden="true"><path d="M16 1h2v14h-2zM2 1v14l12-7z"/></svg>
          </button>
        </div>
        <label className="trim-low-cut">
          <input type="checkbox" checked={sound.muted} onChange={e => sound.change(e.target.checked)}/>
          Mute previews only
        </label>
        <audio ref={loopPlayer} hidden={!looping} controls aria-label="Selection loop"/>
        <audio ref={original} hidden={looping} controls src={sourceUrl} aria-label="Original audio"
          onPlay={stopLoop}
          onTimeUpdate={e => { if (!preview.current) setPosition(e.currentTarget.currentTime); }} />
        <div className="trim-locate">
          <button type="button" className="secondary" disabled={locked || looping} onClick={() => mark("start")}>Set start here</button>
          <button type="button" className="secondary" disabled={locked || looping} onClick={() => mark("end")}>Set end here</button>
          {length >= 10 && <button type="button" className="secondary" disabled={locked || looping} onClick={selectTenSeconds}>Select 10 seconds</button>}
          <button type="button" className="secondary" disabled={locked && !looping} onClick={() => looping ? stopLoop() : makeClip(true)}>
            {looping ? "Stop loop" : "Loop selection"}
          </button>
        </div>
        <p className="trim-note">Tap the waveform or use the arrow keys to place the playhead. Set the start and end. Move selection slides both together. Use the side buttons to skip by the length of your cut.</p>
        <div className="trim-fields">
          <label>Start (seconds)<input type="number" min="0" max={buffer.duration} step="0.01" disabled={importing || busy || loadingExample} value={Number.isNaN(start) ? "" : start} onChange={e => change(setStart,e.target.value)} /></label>
          <label>End (seconds)<input type="number" min="0" max={buffer.duration} step="0.01" disabled={importing || busy || loadingExample} value={Number.isNaN(end) ? "" : end} onChange={e => change(setEnd,e.target.value)} /></label>
          <label>Fade in (seconds)<input type="number" min="0" step="0.01" disabled={importing || busy || loadingExample} value={Number.isNaN(fadeIn) ? "" : fadeIn} onChange={e => change(setFadeIn,e.target.value)} /></label>
          <label>Fade out (seconds)<input type="number" min="0" step="0.01" disabled={importing || busy || loadingExample} value={Number.isNaN(fadeOut) ? "" : fadeOut} onChange={e => change(setFadeOut,e.target.value)} /></label>
        </div>
        <div>
          <label className="trim-low-cut">
            <input type="checkbox" checked={lowCut} disabled={importing || busy || loadingExample}
              aria-describedby="trim-low-cut-help" onChange={(event) => { stopLoop(); setLowCut(event.currentTarget.checked); }} />
            Low cut ({LOW_CUT_HZ} Hz)
          </label>
          <p className="trim-note" id="trim-low-cut-help">Cuts low rumble in the loop and the finished WAV.</p>
        </div>
        <button type="button" disabled={importing || busy || loadingExample} onClick={() => makeClip()}>Make WAV</button>
        <AudioCutList key={sourceUrl} source={buffer} file={file} locked={locked}
          selection={{start,end,fadeIn,fadeOut,lowCut}} stop={stopLoop} load={cut=>{
            seek(cut.start);setStart(cut.start);setEnd(cut.end);setFadeIn(cut.fadeIn);setFadeOut(cut.fadeOut);setLowCut(cut.lowCut);
            canvas.current?.scrollIntoView({block:"start"});
          }}/></>}
      <p role="status" aria-live="polite">{busy ? "Reading audio on this device…" : loadingExample ? "Downloading the example…" : message}</p>
      {outputUrl && applied && <div className="trim-result" aria-busy={busy}>
        <h2>{previous ? "Previous export" : "Your clip"}</h2>
        {previous && <p className="trim-note">Your settings changed after this WAV was made. Make WAV updates it; until then this is your last successful export.</p>}
        <audio ref={exported} onPlay={stopLoop} controls src={outputUrl} aria-label="Trimmed audio" />
        <a className="button" href={outputUrl} download={applied.filename}>Save WAV</a>
        <p className="trim-note">The original is unchanged.</p>
        {outputBlob && !previous && !locked && (applied.seconds >= 0.25 ? <div className="trim-sleeve">
          <a href="https://composer.loftwah.com/play/album" target="_blank" rel="noopener noreferrer">Make an album sleeve in Composer ↗</a>
          <p className="trim-note">Save WAV first. In Composer, open Add a recording and choose the saved file. Add a sound credit before downloading the kit. The link opens a new tab without sending audio.</p>
        </div> : entry === "#album" && <p className="trim-note">Choose at least a quarter of a second for an album sleeve.</p>)}
        {outputBlob && !previous && (localTrimFits(outputBlob) ? <>
          <button type="button" className="secondary" disabled={locked} aria-disabled={sending}
            onClick={addToVideo}>Use this WAV in a video</button>
          <p className="trim-note">Opens Add Music with this clip in a new tab on your device. Choose the video there.</p>
        </> : <p className="trim-note">Add Music takes audio up to 16 MiB. Make a shorter clip to use it in a video.</p>)}
        {outputBlob && <div inert={busy || undefined}>
          <LocalImport key={outputUrl} blob={outputBlob} filename={applied.filename} operation="trim audio" format="wav" onBusyChange={setImporting} />
        </div>}
      </div>}
    </section>
  </main>;
}

export function mountAudioTrim(container: HTMLElement) { createRoot(container).render(<AudioTrim />); }
