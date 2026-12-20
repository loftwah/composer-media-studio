import { useEffect, useRef, useState, type RefObject } from "react";
import type { CaptionStyle } from "./caption-paint";
import type { CropAnchor } from "./clip-crop";
import { printPainter, type PrintCues } from "./clip-caption-print";

export function PrintPreview({
  width,
  height,
  video,
  cues,
  fit,
  anchor,
  busy,
  make,
}: {
  width: number;
  height: number;
  video: RefObject<HTMLVideoElement | null>;
  cues: PrintCues;
  fit: "cover" | "contain";
  anchor: CropAnchor;
  busy: boolean;
  make: (style: CaptionStyle) => void;
}) {
  const [style, setStyle] = useState<CaptionStyle>("lower-third");
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const selected = Math.min(index, cues.length - 1);
  const cue = cues[selected];
  useEffect(() => {
    const source = video.current;
    const context = canvas.current?.getContext("2d");
    if (!source || !context) {
      setError("This browser could not draw the preview.");
      return;
    }
    function preview() {
      if (!source || !context) return;
      context.fillStyle = "#000";
      context.fillRect(0, 0, width, height);
      if (source.readyState >= 2 && source.videoWidth && source.videoHeight) {
        const scale = (fit === "contain" ? Math.min : Math.max)(
          width / source.videoWidth,
          height / source.videoHeight,
        );
        const w = source.videoWidth * scale,
          h = source.videoHeight * scale;
        const position =
          fit === "contain" || anchor === "center"
            ? 0.5
            : anchor === "topLeft"
              ? 0
              : 1;
        context.drawImage(
          source,
          (width - w) * position,
          (height - h) * position,
          w,
          h,
        );
      }
      try {
        printPainter(context, width, height, cues, style)(cue.from);
        setError("");
      } catch (e) {
        setError((e as Error).message);
      }
    }
    preview();
    source.addEventListener("seeked", preview);
    source.addEventListener("pause", preview);
    return () => {
      source.removeEventListener("seeked", preview);
      source.removeEventListener("pause", preview);
    };
  }, [video, width, height, cues, style, cue, fit, anchor]);
  return (
    <details className="script-panel" id="printed-captions">
      <summary>Make a copy with permanent captions</summary>
      <div className="script-body">
        <p className="trim-note">
          This copy keeps the words on screen in any player. Make MP4 below
          still gives you a clean video.
        </p>
        <div className="trim-fields">
          <label>
            Caption style
            <select
              value={style}
              disabled={busy}
              onChange={(e) => setStyle(e.target.value as CaptionStyle)}
            >
              <option value="lower-third">Left with orange stripe</option>
              <option value="classic">Centred</option>
            </select>
          </label>
          <label>
            Preview line
            <select
              value={selected}
              disabled={busy}
              onChange={(e) => setIndex(Number(e.target.value))}
            >
              {cues.map((row, i) => (
                <option value={i} key={row.sourceIndex}>
                  Line {i + 1}
                </option>
              ))}
            </select>
          </label>
        </div>
        <canvas
          ref={canvas}
          width={width}
          height={height}
          style={{
            display: "block",
            maxWidth: "100%",
            width: "auto",
            maxHeight: "22rem",
            height: "auto",
            objectFit: "contain",
          }}
          role="img"
          aria-label={`Caption sample on the paused frame. ${cue.speaker} ${cue.text}`}
        />
        <p className="trim-note">
          This sample uses the current video frame. The exported copy follows
          your caption timings.
        </p>
        {error && <p role="alert">{error}</p>}
        <button
          type="button"
          disabled={busy || !!error}
          onClick={() => make(style)}
        >
          Make captioned MP4
        </button>
      </div>
    </details>
  );
}
