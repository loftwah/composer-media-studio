// MIT. Both audio files stay in this tab as local object URLs.
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AudioCompareWaveforms } from "./audio-compare-waveforms";
import { createComparisonExample } from "./audio-compare-example";
import { MAX_LOCAL_AUDIO_SECONDS } from "./local-audio-limits";
import "./audio-trim.css";
import "./audio-compare.css";

const versions = ["A", "B"] as const;
type Version = typeof versions[number];
type Take = { file: File; url: string; duration: number };
const MAX_WAV_BYTES = 64 * 1024 * 1024;

function readPlayableWavDuration(url: string, signal: AbortSignal): Promise<number | null> {
  return new Promise((resolve) => {
    const probe = document.createElement("audio");
    probe.preload = "auto";
    const finish = (seconds: number | null) => {
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      probe.onloadedmetadata = probe.onloadeddata = probe.onerror = null;
      probe.removeAttribute("src");
      probe.load();
      resolve(seconds);
    };
    const cancel = () => finish(null);
    const timeout = window.setTimeout(cancel, 15_000);
    signal.addEventListener("abort", cancel, { once: true });
    probe.onloadedmetadata = () => {
      const seconds = probe.duration;
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_LOCAL_AUDIO_SECONDS) finish(seconds);
    };
    // A truncated WAV can advertise a valid duration and still fail to decode.
    probe.onloadeddata = () => finish(probe.duration);
    probe.onerror = cancel;
    probe.src = url;
  });
}

function formatTime(seconds: number): string {
  const hundredths = Math.round(seconds * 100);
  const minutes = Math.floor(hundredths / 6000);
  const remainder = (hundredths % 6000) / 100;
  return `${minutes}:${remainder.toFixed(2).padStart(5, "0")}`;
}

function AudioCompare() {
  const [takes, setTakes] = useState<Record<Version, Take | null>>({ A: null, B: null });
  const [selected, setSelected] = useState<Version>("A");
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [message, setMessage] = useState("");
  const [showWaveforms, setShowWaveforms] = useState(false);
  const audio = useRef<Record<Version, HTMLAudioElement | null>>({ A: null, B: null });
  const inputs = useRef<Record<Version, HTMLInputElement | null>>({ A: null, B: null });
  const urls = useRef<Partial<Record<Version, string>>>({});
  const pending = useRef<Partial<Record<Version, AbortController>>>({});
  const exampleButton = useRef<HTMLButtonElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const active = useRef<Version>("A");
  const playAttempt = useRef(0);
  const boundaryTimer = useRef<number | undefined>(undefined);
  const duration = Math.min(takes.A?.duration ?? 0, takes.B?.duration ?? 0);
  const attachAudio = useMemo(() => {
    const attach = (version: Version) => (element: HTMLAudioElement | null) => {
      if (!element) return;
      audio.current[version] = element;
      return () => {
        element.pause();
        audio.current[version] = null;
      };
    };
    return { A: attach("A"), B: attach("B") };
  }, []);

  useEffect(() => {
    const objectUrls = urls.current;
    const requests = pending.current;
    return () => {
      playAttempt.current++;
      window.clearTimeout(boundaryTimer.current);
      for (const version of versions) {
        requests[version]?.abort();
        const url = objectUrls[version];
        if (url) URL.revokeObjectURL(url);
      }
    };
  }, []);

  useEffect(() => {
    if (duration > 0 && document.activeElement === exampleButton.current) {
      playButton.current?.focus();
    }
  }, [duration]);

  function tryExample() {
    if (versions.some((version) => urls.current[version] || pending.current[version])) return;
    const [dry, echo] = createComparisonExample();
    void choose("A", dry);
    void choose("B", echo);
  }

  function refuseReplacement(version: Version, detail: string) {
    setMessage(urls.current[version] ? `${detail} Your current WAV ${version} is still ready.` : detail);
  }

  async function choose(version: Version, file?: File) {
    if (!file) return;
    pending.current[version]?.abort();
    delete pending.current[version];
    if (!/\.wav$/i.test(file.name) || file.size === 0 || file.size > MAX_WAV_BYTES) {
      refuseReplacement(version, `Choose a WAV for ${version} up to 64 MiB.`);
      return;
    }
    const controller = new AbortController();
    pending.current[version] = controller;
    const url = URL.createObjectURL(file);
    const reading = `Reading WAV ${version} on this device…`;
    setMessage(reading);
    const seconds = await readPlayableWavDuration(url, controller.signal);
    if (controller.signal.aborted) {
      URL.revokeObjectURL(url);
      return;
    }
    delete pending.current[version];
    if (seconds === null || !Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_LOCAL_AUDIO_SECONDS) {
      URL.revokeObjectURL(url);
      refuseReplacement(version, seconds === null
        ? `This browser couldn’t play WAV ${version}. Choose another WAV.`
        : `Choose a WAV for ${version} up to 5 minutes.`);
      return;
    }
    playAttempt.current++;
    window.clearTimeout(boundaryTimer.current);
    for (const element of Object.values(audio.current)) {
      element?.pause();
      if (element && element.readyState >= 1) element.currentTime = 0;
    }
    const previous = urls.current[version];
    urls.current[version] = url;
    if (previous) URL.revokeObjectURL(previous);
    setTakes((old) => ({ ...old, [version]: { file, url, duration: seconds } }));
    setPlaying(false);
    setPosition(0);
    setMessage((current) => current === reading ? "" : current);
  }

  function reject(version: Version, url: string, detail: string) {
    if (urls.current[version] !== url) return;
    playAttempt.current++;
    window.clearTimeout(boundaryTimer.current);
    for (const element of Object.values(audio.current)) element?.pause();
    URL.revokeObjectURL(url);
    delete urls.current[version];
    setTakes((old) => ({ ...old, [version]: null }));
    setPlaying(false);
    setPosition(0);
    setMessage(detail);
  }

  function sync(version: Version, element: HTMLAudioElement) {
    if (active.current !== version || audio.current[version] !== element || !duration) return;
    if (element.currentTime >= duration && !element.paused) {
      element.pause();
      element.currentTime = duration;
    }
    setPosition(Math.min(element.currentTime, duration));
    setPlaying(!element.paused && !element.ended);
  }

  function watchBoundary(version: Version, element: HTMLAudioElement) {
    if (active.current !== version || audio.current[version] !== element) return;
    window.clearTimeout(boundaryTimer.current);
    if (!duration || element.paused || element.ended) return;
    const remaining = duration - element.currentTime;
    if (remaining <= 0) {
      sync(version, element);
      return;
    }
    boundaryTimer.current = window.setTimeout(
      () => watchBoundary(version, element),
      Math.max(10, remaining * 1000),
    );
  }

  function play(element: HTMLAudioElement) {
    const attempt = ++playAttempt.current;
    setMessage("");
    void element.play().catch(() => {
      if (attempt !== playAttempt.current) return;
      setPlaying(false);
      setMessage("Playback didn’t start. Press Play to try again.");
    });
  }

  function togglePlayback() {
    const element = audio.current[active.current];
    if (!duration || !element) return;
    if (!element.paused) {
      playAttempt.current++;
      element.pause();
      return;
    }
    if (element.currentTime >= duration) element.currentTime = 0;
    play(element);
  }

  function switchTo(version: Version) {
    if (!duration || active.current === version) return;
    const from = audio.current[active.current], to = audio.current[version];
    if (!from || !to) return;
    const seconds = Math.min(from.currentTime, duration);
    const resume = !from.paused && !from.ended && seconds < duration;
    playAttempt.current++;
    window.clearTimeout(boundaryTimer.current);
    from.pause();
    active.current = version;
    to.currentTime = seconds;
    setSelected(version);
    setPosition(seconds);
    setPlaying(false);
    if (resume) play(to);
  }

  return <main className="trim-page audio-compare" id="main">
    <header>
      <a href="/tools/audio-trim">← Audio Trim</a>
      <h1>Compare two WAVs</h1>
      <p>Switch between versions at the same point. Both files stay on this device.</p>
    </header>
    <section className="trim-work" aria-label="Local audio comparison">
      <div className="trim-example">
        <button type="button" className="secondary" ref={exampleButton} aria-disabled={Boolean(takes.A || takes.B)} onClick={tryExample}>
          Try an example
        </button>
      </div>
      <div className="audio-compare-sources">
        {versions.map((version) => {
          const take = takes[version];
          return <div className="audio-compare-source" key={version}>
            <p><strong>WAV {version}</strong></p>
            <input
              hidden
              type="file"
              accept=".wav,audio/wav,audio/x-wav"
              ref={(element) => { inputs.current[version] = element; }}
              onChange={(event) => {
                void choose(version, event.currentTarget.files?.[0]);
                event.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              className="secondary"
              aria-label={`${take ? "Replace" : "Choose"} WAV ${version}`}
              onClick={() => inputs.current[version]?.click()}
            >{take ? "Replace WAV" : "Choose WAV"}</button>
            {take && <p className="trim-note">{take.file.name} · {formatTime(take.duration)}</p>}
            {take && <audio
              key={take.url}
              ref={attachAudio[version]}
              src={take.url}
              preload="metadata"
              onError={() => reject(version, take.url, `This browser couldn’t play WAV ${version}. Choose another WAV.`)}
              onTimeUpdate={(event) => sync(version, event.currentTarget)}
              onPlay={(event) => {
                if (active.current !== version) event.currentTarget.pause();
                else sync(version, event.currentTarget);
              }}
              onPlaying={(event) => watchBoundary(version, event.currentTarget)}
              onSeeked={(event) => watchBoundary(version, event.currentTarget)}
              onPause={(event) => {
                watchBoundary(version, event.currentTarget);
                sync(version, event.currentTarget);
              }}
              onEnded={(event) => sync(version, event.currentTarget)}
            />}
          </div>;
        })}
      </div>
      <p className="trim-note">Up to 5 minutes and 64 MiB each. Playback stops at the end of the shorter file.</p>
      <div className="audio-compare-transport">
        <div className="audio-compare-controls">
          <button type="button" ref={playButton} disabled={!duration} onClick={togglePlayback}>{playing ? "Pause" : "Play"}</button>
          <div className="audio-compare-switch" role="group" aria-label="Listening version">
            {versions.map((version) => <button
              className="secondary"
              key={version}
              type="button"
              aria-pressed={selected === version}
              disabled={!duration}
              onClick={() => switchTo(version)}
            >Listen to {version}</button>)}
          </div>
        </div>
        <label className="audio-compare-position">
          <span>Playhead <span aria-hidden="true">{formatTime(position)} / {formatTime(duration)}</span></span>
          <input
            type="range"
            disabled={!duration}
            min={0}
            max={duration || 1}
            step={0.01}
            value={position}
            aria-valuetext={`${formatTime(position)} of ${formatTime(duration)}`}
            onChange={(event) => {
              const element = audio.current[active.current];
              if (!element) return;
              element.currentTime = Number(event.currentTarget.value);
              setPosition(element.currentTime);
            }}
          />
        </label>
      </div>
      <details className="audio-compare-waveforms" onToggle={(event) => setShowWaveforms(event.currentTarget.open)}>
        <summary>Waveforms</summary>
        {showWaveforms && (duration > 0 && takes.A && takes.B ? <AudioCompareWaveforms
          key={`${takes.A.url} ${takes.B.url}`}
          first={takes.A.file}
          second={takes.B.file}
          duration={duration}
          durationLabel={formatTime(duration)}
          position={position}
        /> : <p className="trim-note">Choose two WAVs to see their waveforms.</p>)}
      </details>
      <p className="audio-compare-status" role="status">{message}</p>
    </section>
  </main>;
}

export function mountAudioCompare(container: HTMLElement) {
  createRoot(container).render(<AudioCompare />);
}
