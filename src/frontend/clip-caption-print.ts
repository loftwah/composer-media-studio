import { createCaptionPainter, type CaptionStyle } from "./caption-paint.ts";
import type { VideoSample } from "mediabunny";
import type { clipCaptionCues } from "./clip-captions.ts";

export type PrintCues = NonNullable<ReturnType<typeof clipCaptionCues>>;

// The clip projection has already applied the trim and timing offset.
// Mediabunny presents the transformed samples on the output clock.
export function printPainter(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  cues: PrintCues,
  style: CaptionStyle,
  top: ReadonlySet<number> = new Set(),
) {
  if (!cues.length) throw new Error("Include a caption in the clip first.");
  const track = {
    sourceStartMs: 0,
    cues: cues.map(({ from, to, text, speaker }, index) => ({
      top: top.has(index),
      startMs: from,
      endMs: to,
      text,
      speaker,
    })),
  };
  try {
    return createCaptionPainter(context, width, height, track, style);
  } catch {
    for (const [i, cue] of track.cues.entries()) {
      try {
        createCaptionPainter(
          context,
          width,
          height,
          { sourceStartMs: 0, cues: [cue] },
          style,
        );
      } catch {
        throw new Error(
          `Caption ${i + 1} won’t fit. Split or shorten it in Review captions, or choose a wider frame.`,
        );
      }
    }
    throw new Error("Could not prepare the caption layout.");
  }
}

export function captionFrames(
  width: number,
  height: number,
  cues: PrintCues,
  style: CaptionStyle,
  top: ReadonlySet<number> = new Set(),
) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context)
    throw new Error(
      "This browser could not draw captions. Save the WebVTT instead.",
    );
  const paint = printPainter(context, width, height, cues, style, top);
  return (sample: VideoSample) => {
    sample.draw(context, 0, 0, width, height);
    paint(Math.round(sample.timestamp * 1000));
    return canvas;
  };
}
