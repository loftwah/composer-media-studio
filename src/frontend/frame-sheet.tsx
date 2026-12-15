import { useEffect, useRef, useState } from "react";
import { ALL_FORMATS, BlobSource, CanvasSink, Input } from "mediabunny";
import { clipTimeStamp } from "./clip-captions";
import { frameTimes } from "./frame-times";

import { sha256Hex } from "../lib/util.mjs";
import {
  saveTitleDraft,
  titleCompareDraftName,
  type TitleDraftPair,
} from "./image-title-compare-draft";

type Sheet = {
  url: string;
  times: number[];
  width: number;
  height: number;
  image: HTMLCanvasElement;
};
type Props = {
  file: File;
  start: number;
  end: number;
  demo: boolean;
  seek: (s: number) => void;
};

async function sample(
  file: File,
  start: number,
  end: number,
  count: 4 | 8,
  signal: AbortSignal,
) {
  const times = frameTimes(start, end, count);
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file),
  });
  const stop = () => input.dispose();
  signal.addEventListener("abort", stop, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw Error();
    const portrait =
      (await track.getDisplayHeight()) > (await track.getDisplayWidth());
    const width = portrait ? 405 : 720,
      height = portrait ? 720 : 405;
    const reader = new CanvasSink(track, { width, height, fit: "contain" });
    const image = document.createElement("canvas");
    image.width = width * 2;
    image.height = ((height + 48) * count) / 2;
    const ctx = image.getContext("2d")!;
    ctx.fillStyle = "#111827";
    ctx.fillRect(0, 0, image.width, image.height);
    ctx.font = "bold 24px system-ui";
    ctx.fillStyle = "#ffffff";
    const labels: number[] = [];
    for (let i = 0; i < times.length; i++) {
      signal.throwIfAborted();
      const frame = await reader.getCanvas(times[i]);
      if (!frame) throw Error();
      const x = (i % 2) * width,
        y = Math.floor(i / 2) * (height + 48);
      ctx.drawImage(frame.canvas, x, y);
      const ms = Math.round(times[i] * 1000);
      ctx.fillText(
        String(i + 1).padStart(2, "0") + "   /   " + clipTimeStamp(ms),
        x + 16,
        y + height + 32,
      );
      labels.push(ms);
    }
    const blob = await new Promise<Blob>((resolve, reject) =>
      image.toBlob((b) => (b ? resolve(b) : reject()), "image/png"),
    );
    return { blob, image, width, height, times: labels };
  } finally {
    signal.removeEventListener("abort", stop);
    input.dispose();
  }
}

export function FrameSheet({ file, start, end, demo, seek }: Props) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const [picks, setPicks] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  async function savePicks() {
    if (active.current || !picks.length) return;
    const request = new AbortController();
    active.current = request;
    setSaving(true);
    setError("");
    const input = new Input({
      formats: ALL_FORMATS,
      source: new BlobSource(file),
    });
    request.signal.addEventListener("abort", () => input.dispose(), {
      once: true,
    });
    try {
      const digest = await sha256Hex(new Uint8Array(await file.arrayBuffer()));
      request.signal.throwIfAborted();
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw Error();
      const width = await track.getDisplayWidth(),
        height = await track.getDisplayHeight();
      const scale = Math.min(1, 1920 / Math.max(width, height));
      const reader = new CanvasSink(track, {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
        fit: "contain",
      });
      const pairs: TitleDraftPair[] = [];
      for (const ms of picks) {
        const frame = await reader.getCanvas(ms / 1000);
        if (!frame) throw Error();
        const canvas = frame.canvas;
        const blob =
          canvas instanceof HTMLCanvasElement
            ? await new Promise<Blob>((resolve, reject) =>
                canvas.toBlob((b) => (b ? resolve(b) : reject()), "image/png"),
              )
            : await canvas.convertToBlob({ type: "image/png" });
        request.signal.throwIfAborted();
        pairs.push({
          title: "",
          alt: "",
          hypothesis: "",
          anchor: "centre",
          note: `Source time ${clipTimeStamp(ms)} · Video SHA-256 ${digest}`,
          file: new File([blob], `frame-${ms}ms.png`, { type: "image/png" }),
        });
      }
      while (pairs.length < 3)
        pairs.push({
          title: "",
          alt: "",
          hypothesis: "",
          anchor: "centre",
          note: "",
          file: null,
        });
      const draft = saveTitleDraft({
        pairs,
        selectedId: "a",
        preferredId: null,
      });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(draft);
      link.download = titleCompareDraftName;
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      link.click();
      setSaved(true);
    } catch {
      if (!request.signal.aborted)
        setError("Couldn’t save the frames. Try one frame at a time.");
    } finally {
      input.dispose();
      if (active.current === request) {
        active.current = null;
        setSaving(false);
      }
    }
  }
  const region = useRef<HTMLElement>(null);
  const [current, setCurrent] = useState<number | null>(null);
  useEffect(
    () => () => {
      if (sheet) URL.revokeObjectURL(sheet.url);
    },
    [sheet],
  );
  async function make(count: 4 | 8) {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setError("");
    try {
      const result = await sample(file, start, end, count, request.signal);
      if (request.signal.aborted) return;
      setSheet({ ...result, url: URL.createObjectURL(result.blob) });
      setCurrent(null);
      setPicks([]);
      setSaved(false);
    } catch {
      if (!request.signal.aborted)
        setError(
          "Couldn’t read these frames. Try another range or an MP4 this browser can decode.",
        );
    } finally {
      if (active.current === request) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    if (demo) void make(4);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);
  useEffect(() => {
    if (sheet && demo)
      region.current?.scrollIntoView({ block: "center", behavior: "instant" });
  }, [sheet, demo]);
  return (
    <section
      id="frames"
      ref={region}
      className="clip-waveform"
      aria-label="Video contact sheet"
    >
      <div className="clip-waveform-head">
        <h3>Video contact sheet</h3>
        <span className="clip-waveform-window">
          {clipTimeStamp(Math.round(start * 1000))} –{" "}
          {clipTimeStamp(Math.round(end * 1000))}
        </span>
      </div>
      <p className="trim-note">
        Sample the original video across this trim. Select a frame to pause
        there. The PNG shows source times without captions or cropping.
      </p>
      <div className="video-tool-actions">
        {([4, 8] as const).map((n) => (
          <button
            key={n}
            type="button"
            disabled={busy || saving}
            className="secondary"
            onClick={() => void make(n)}
          >
            {n} frames
          </button>
        ))}
        {busy && (
          <button
            type="button"
            onClick={() => {
              active.current?.abort();
              active.current = null;
              setBusy(false);
            }}
          >
            Cancel
          </button>
        )}
        {sheet && !busy && (
          <a
            className="button"
            download={`review-${sheet.times.length}-frames.png`}
            href={sheet.url}
          >
            Save contact sheet PNG
          </a>
        )}
      </div>
      {busy && <p role="status">Reading frames on this device…</p>}
      {error && <p role="alert">{error}</p>}
      {sheet && !busy && (
        <>
          <p className="trim-note">
            Pick up to three frames for a thumbnail draft. Each pair keeps the
            source time and video checksum. The video stays on this device.
          </p>
          <div className="frame-sheet">
            {sheet.times.map((ms, i) => (
              <div key={ms}>
                <button
                  type="button"
                  className="secondary"
                  aria-label={"Jump to " + clipTimeStamp(ms)}
                  data-ms={ms}
                  aria-current={current === i || undefined}
                  onClick={() => {
                    setCurrent(i);
                    seek(ms / 1000);
                  }}
                >
                  <canvas
                    aria-hidden="true"
                    width={sheet.width}
                    height={sheet.height}
                    ref={(el) => {
                      if (el)
                        el.getContext("2d")?.drawImage(
                          sheet.image,
                          (i % 2) * sheet.width,
                          Math.floor(i / 2) * (sheet.height + 48),
                          sheet.width,
                          sheet.height,
                          0,
                          0,
                          sheet.width,
                          sheet.height,
                        );
                    }}
                  />
                  {clipTimeStamp(ms)}
                </button>
                <label className="frame-pick">
                  <input
                    type="checkbox"
                    checked={picks.includes(ms)}
                    aria-label={`Use ${clipTimeStamp(ms)} as a thumbnail`}
                    disabled={
                      saving || (picks.length === 3 && !picks.includes(ms))
                    }
                    onChange={(e) => {
                      setSaved(false);
                      setError("");
                      setPicks(
                        e.target.checked
                          ? [...picks, ms]
                          : picks.filter((time) => time !== ms),
                      );
                    }}
                  />
                  {picks.includes(ms)
                    ? "Pair " + "ABC"[picks.indexOf(ms)]
                    : "Pick"}
                </label>
              </div>
            ))}
          </div>
          <div className="video-tool-actions">
            <button
              type="button"
              disabled={!picks.length || saving}
              onClick={savePicks}
            >
              {saving ? "Preparing frames…" : "Save thumbnail draft"}
            </button>
          </div>
          <div role="status">
            {saved && (
              <p>
                In{" "}
                <a
                  href="/tools/images#image-title-compare-heading"
                  target="_blank"
                  rel="noopener"
                >
                  Title + thumbnail compare
                </a>
                , choose “Open editable draft” and select the file you just
                saved.
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
