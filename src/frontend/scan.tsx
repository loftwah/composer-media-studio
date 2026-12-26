import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  canEncodeVideo,
} from "mediabunny";
import { createStage, example, type Look } from "./scan-stage";
import { savedScan, scanSettings, type SavedScan } from "../lib/scan-recipe.ts";

// Keep unsaved controls when the panel closes, without retaining an old
// workspace, an encoder, a frame buffer or a download URL.
const drafts = new WeakMap<
  object,
  { look: Look; previous: Look; base: number }
>();
interface Props {
  project: object;
  initial: unknown;
  canEdit: boolean;
  save: (value: {
    expectedRevision: number;
    settings: Look;
  }) => Promise<SavedScan>;
}
const fps = 24;
async function encode(
  o: Look,
  signal: AbortSignal,
  onFrame: (count: number) => void,
) {
  const canvas = document.createElement("canvas");
  const width = (canvas.width = o.portrait ? 720 : 1280),
    height = (canvas.height = o.portrait ? 1280 : 720),
    bitrate = 5_000_000;
  if (!(await canEncodeVideo("avc", { width, height, bitrate })))
    throw Error(
      "MP4 needs an H.264 encoder. Open this project in a current Chrome browser.",
    );
  signal.throwIfAborted();
  const target = new BufferTarget(),
    out = new Output({
      format: new Mp4OutputFormat({ fastStart: "in-memory" }),
      target,
    });
  const stage = createStage(canvas, o);
  try {
    const video = new CanvasSource(canvas, { codec: "avc", bitrate });
    out.addVideoTrack(video, { frameRate: fps });
    await out.start();
    for (let i = 0; i < o.duration * fps; i++) {
      signal.throwIfAborted();
      stage.draw(i / fps);
      await video.add(i / fps, 1 / fps, { keyFrame: i % fps === 0 });
      onFrame(i + 1);
    }
    video.close();
    await out.finalize();
    return new Blob([target.buffer!], { type: "video/mp4" });
  } catch (error) {
    await out.cancel().catch(() => {});
    throw error;
  } finally {
    stage.dispose();
    canvas
      .getContext("webgl2")
      ?.getExtension("WEBGL_lose_context")
      ?.loseContext();
  }
}

function Reveal({ project, initial, canEdit, save }: Props) {
  const [saved, setSaved] = useState(() => savedScan.safeParse(initial).data);
  const draft = drafts.get(project);
  const pending = draft?.base === (saved?.revision ?? 0) ? draft : undefined;
  const [look, setLook] = useState<Look>(
    pending?.look ?? saved?.settings ?? example,
  );
  const [previous, setPrevious] = useState<Look | null>(
    pending?.previous ?? saved?.previous ?? null,
  );
  const [dry, setDry] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [frame, setFrame] = useState(() =>
    Math.round(
      look.duration *
        fps *
        (matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 0.5),
    ),
  );
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<ReturnType<typeof createStage> | null>(null);
  const [epoch, refresh] = useState(0);
  const [problem, setProblem] = useState("");
  const [note, setNote] = useState("");
  const [progress, setProgress] = useState(0);
  const [saving, setSaving] = useState(false);
  const cancel = useRef<AbortController | null>(null);
  const [download, setDownload] = useState("");
  const busy = Boolean(progress) || saving;
  const total = look.duration * fps;
  const [small, setSmall] = useState(() => innerWidth < 640);
  const w = small ? 512 : 960,
    h = (w * 9) / 16;
  useEffect(() => {
    const resize = () => setSmall(innerWidth < 640);
    addEventListener("resize", resize);
    return () => {
      cancel.current?.abort();
      removeEventListener("resize", resize);
    };
  }, []);
  useEffect(
    () => () => {
      if (download) URL.revokeObjectURL(download);
    },
    [download],
  );
  useEffect(() => {
    const c = canvas.current!;
    const lost = (event: Event) => {
      event.preventDefault();
      setPlaying(false);
      setProblem(
        "Graphics paused. Waiting for the browser to restore the preview.",
      );
    };
    const restore = () => refresh((x) => x + 1);
    c.addEventListener("webglcontextlost", lost);
    c.addEventListener("webglcontextrestored", restore);
    try {
      stage.current = createStage(c, look);
      setProblem("");
    } catch (error) {
      setProblem((error as Error).message);
      setPlaying(false);
    }
    return () => {
      c.removeEventListener("webglcontextlost", lost);
      c.removeEventListener("webglcontextrestored", restore);
      stage.current?.dispose();
      stage.current = null;
    };
  }, [look, epoch, small]);
  useEffect(() => {
    try {
      stage.current?.draw(frame / fps, dry);
    } catch (error) {
      setProblem((error as Error).message);
      setPlaying(false);
    }
  }, [look, frame, dry, epoch, small]);
  useEffect(() => {
    if (!playing) return;
    const start = performance.now() - (frame * 1000) / fps;
    let handle = 0;
    function tick(t: number) {
      const next = Math.max(0, Math.floor(((t - start) * fps) / 1000));
      setFrame(Math.min(total, next));
      if (next < total) handle = requestAnimationFrame(tick);
      else setPlaying(false);
    }
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing, total]);
  function change(patch: Partial<Look>) {
    const next = scanSettings.parse({ ...look, ...patch });
    setPlaying(false);
    setPrevious(look);
    drafts.set(project, {
      look: next,
      previous: look,
      base: saved?.revision ?? 0,
    });
    setLook(next);
    setDownload("");
    setNote("");
    setFrame(Math.round((frame * next.duration) / look.duration));
  }
  async function persist() {
    setSaving(true);
    try {
      const result = await save({
        expectedRevision: saved?.revision ?? 0,
        settings: look,
      });
      if (drafts.get(project)?.look === look) drafts.delete(project);
      setSaved(result);
      setNote("Saved revision " + result.revision + ".");
    } catch (error) {
      setNote((error as Error).message);
    } finally {
      setSaving(false);
    }
  }
  async function renderVideo() {
    setPlaying(false);
    setDry(false);
    setNote("");
    setDownload("");
    const token = (cancel.current = new AbortController());
    setProgress(1);
    try {
      const file = await encode(look, token.signal, setProgress);
      if (!token.signal.aborted) setDownload(URL.createObjectURL(file));
    } catch (error) {
      setNote(
        token.signal.aborted ? "Export cancelled." : (error as Error).message,
      );
    } finally {
      setProgress(0);
    }
  }
  function select(
    key: keyof Look,
    label: string,
    options: Record<string, string>,
  ) {
    return (
      <label>
        {label}
        <select
          value={String(look[key])}
          onChange={(e) =>
            change({
              [key]:
                key === "density"
                  ? Number(e.target.value)
                  : key === "portrait"
                    ? e.target.value === "true"
                    : e.target.value,
            })
          }
        >
          {Object.entries(options).map(([value, title]) => (
            <option key={value} value={value}>
              {title}
            </option>
          ))}
        </select>
      </label>
    );
  }
  function slider(
    key: "duration" | "speed" | "rain" | "seed",
    label: string,
    min: number,
    max: number,
    unit = "",
  ) {
    return (
      <label>
        {label} · {look[key]}
        {unit}
        <input
          type="range"
          min={min}
          max={max}
          value={look[key]}
          onChange={(e) => change({ [key]: +e.target.value })}
        />
      </label>
    );
  }
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,320px),1fr))",
        alignItems: "start",
        gap: "1rem",
        paddingTop: "1rem",
      }}
    >
      <div style={{ minWidth: 0 }}>
        <canvas
          aria-label={look.subject + " mesh reveal"}
          ref={canvas}
          width={look.portrait ? h : w}
          height={look.portrait ? w : h}
          style={{
            display: problem ? "none" : "block",
            width: "100%",
            height: "auto",
            maxHeight: "56vh",
            objectFit: "contain",
            background: "#040819",
            borderRadius: 10,
          }}
        />
        {problem ? (
          <p role="alert">{problem}</p>
        ) : (
          <>
            <label>
              Preview · {(frame / fps).toFixed(2)} s
              <input
                type="range"
                min="0"
                max={total}
                value={frame}
                onChange={(e) => {
                  setPlaying(false);
                  setFrame(+e.target.value);
                }}
              />
            </label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (frame === total) setFrame(0);
                  setPlaying(!playing);
                }}
              >
                {playing ? "Pause" : frame === total ? "Replay" : "Play"}
              </button>
              <button
                type="button"
                disabled={busy}
                aria-pressed={dry}
                onClick={() => setDry(!dry)}
              >
                {dry ? "Show rain" : "Compare dry"}
              </button>
            </div>
          </>
        )}
        <p className="small">
          The scan runs from silhouette to solid. Rain fades in and out. The dry
          comparison only changes the preview.
        </p>
      </div>
      <div style={{ minWidth: 0 }}>
        <fieldset
          disabled={busy}
          style={{
            border: 0,
            padding: 0,
            margin: 0,
            minWidth: 0,
            display: "grid",
            gap: 12,
            gridTemplateColumns: "repeat(auto-fit,minmax(min(140px,100%),1fr))",
          }}
        >
          {select("subject", "Object", { camera: "Camera", radio: "Radio" })}
          {select("palette", "Colour", { lagoon: "Lagoon", ember: "Ember" })}
          {select("direction", "Scan", { up: "Up", down: "Down" })}
          {select("density", "Mesh", { 32: "Light", 64: "Medium", 96: "Fine" })}
          {select("portrait", "Frame", {
            false: "Wide · 16:9",
            true: "Tall · 9:16",
          })}
          {slider("duration", "Length", 3, 10, " s")}
          {slider("rain", "Rain", 0, 100, "%")}
          {slider("speed", "Fall speed", 25, 200, "%")}
          {slider("seed", "Pattern", 0, 999)}
        </fieldset>
        <p className="small">
          Original Studio geometry · v1. Export a silent 720p MP4 at 24 fps on
          this device. Add the download to your Library to use it in a cut.
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <button
            type="button"
            disabled={busy || !previous}
            onClick={() => previous && change(previous)}
          >
            Undo change
          </button>
          {canEdit && (
            <button type="button" disabled={busy} onClick={persist}>
              Save reveal
            </button>
          )}
          {progress ? (
            <button type="button" onClick={() => cancel.current?.abort()}>
              Cancel export · {progress}/{total}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || !!problem}
              onClick={renderVideo}
            >
              Export MP4
            </button>
          )}
        </div>
        <div role="status">
          {note}
          {download && (
            <a download={"studio-" + look.subject + "-v1.mp4"} href={download}>
              Download MP4
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

export function mountScan(node: HTMLElement, props: Props) {
  const root = createRoot(node);
  root.render(<Reveal {...props} />);
  return () => root.unmount();
}
