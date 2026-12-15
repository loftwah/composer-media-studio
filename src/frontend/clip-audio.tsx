import { localMixToolUrl, localTrimFits, newLocalMixToken, openLocalMixHandoff, type LocalMixHandoff } from "./local-mix-handoff";
import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { ALL_FORMATS, BlobSource, Input } from "mediabunny";
import { encodeWav } from "../../public/wav.js";
import { probeMediaTrack } from "./media-probe";
import { scheduleSoundtrack } from "./soundtrack";

async function extract(file: File, start: number, end: number, signal: AbortSignal) {
  const duration = end - start;
  const frames = Math.round(duration * 44100);
  if (!Number.isFinite(duration) || start < 0 || duration > 60 || frames < 1)
    throw Error("Choose up to 60 seconds of video.");
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const audio = await probeMediaTrack(() => input.getPrimaryAudioTrack(), "audio");
    signal.throwIfAborted();
    if (!audio) throw Error("This video has no audio track.");
    const offline = new OfflineAudioContext(2, frames, 44100);
    const present = await scheduleSoundtrack(audio, offline, start, duration, 1, signal);
    if (!present) throw Error("No audio samples in this selection. Try a different start or end.");
    signal.throwIfAborted();
    const rendered = await offline.startRendering();
    signal.throwIfAborted();
    return encodeWav(rendered);
  } finally {
    input.dispose();
  }
}

type Props = { file: File; start: number; end: number; disabled: boolean };

export function ClipAudio({ file, start, end, disabled }: Props) {
  const [url, setUrl] = useState("");
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const request = useRef<AbortController | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!url) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  const clip = useRef<Blob | null>(null);
  const player = useRef<HTMLAudioElement>(null);
  const handoff = useRef<LocalMixHandoff | null>(null);
  const [sending, setSending] = useState(false);
  useLayoutEffect(() => () => {
    clip.current = null;
    handoff.current?.close();
  }, []);

  function openTrim() {
    const wav = clip.current;
    if (disabled || !wav || !localTrimFits(wav) || handoff.current) return;
    player.current?.pause();
    const token = newLocalMixToken();
    const target = localMixToolUrl("audioTrim", token);
    const fallback = "Save the WAV and choose it in Audio Trim.";
    if (!target) { setMessage(fallback); return; }
    handoff.current = openLocalMixHandoff({
      popup: window.open(target, "_blank"), token, origin: window.location.origin,
      file: new File([wav], "clip.wav", { type: wav.type }),
      isCurrent: () => clip.current === wav,
      onStatus: status => setMessage(status === "sent"
        ? "Sent the soundtrack to Audio Trim on this device."
        : "Audio Trim did not receive the clip. " + fallback),
      onDone: () => { handoff.current = null; setSending(false); },
    });
    if (!handoff.current) { setMessage("The new tab was blocked. " + fallback); return; }
    setSending(true);
    setMessage("Opening Audio Trim…");
  }

  async function prepare() {
    if (disabled || request.current) return;
    const job = new AbortController();
    request.current = job;
    setWorking(true);
    setMessage("Reading the original soundtrack on this device…");
    try {
      const wav = await extract(file, start, end, job.signal);
      if (job.signal.aborted) return;
      clip.current = wav;
      setUrl(URL.createObjectURL(wav));
      setMessage("Stereo WAV ready at 44.1 kHz. Add fades in a new Audio Trim tab on this device.");
    } catch (error) {
      if (!job.signal.aborted)
        setMessage(error instanceof Error && error.name === "Error" ? error.message : "Could not read this soundtrack. Try a shorter clip or another video.");
    } finally {
      if (request.current === job) {
        request.current = null;
        setWorking(false);
      }
    }
  }

  function cancel() {
    request.current?.abort();
    request.current = null;
    setWorking(false);
    setMessage("Audio export cancelled.");
    button.current?.focus();
  }

  return <section className="clip-waveform" aria-label="Clip soundtrack">
    <div className="video-tool-actions">
      <button ref={button} type="button" className="secondary" disabled={disabled}
        aria-disabled={working || !!url} onClick={() => { if (!url) void prepare(); }}>Extract clip audio</button>
      {working && <button type="button" className="secondary" onClick={cancel}>Cancel audio export</button>}
      {url && <a className="button" href={url} download={`${file.name.replace(/\.[^.]+$/, "")}-${Math.round(start*1000)}-${Math.round(end*1000)}ms.wav`}>Save clip WAV</a>}
      {url && <button type="button" className="secondary" disabled={disabled || sending} onClick={openTrim}>Open in Audio Trim</button>}
    </div>
    <p className="trim-note" role="status">{message || "Save the original soundtrack between these points. Mute applies only to the MP4."}</p>
    {url && <audio ref={player} controls src={url} aria-label="Extracted clip audio"/>}
  </section>;
}
