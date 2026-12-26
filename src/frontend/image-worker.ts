import { adjustPixels, type Adjustments } from "./image-adjust.ts";
import { sharpenPixels, type SharpenSettings } from "./image-sharpen.ts";
import { alphaBounds } from "./image-colour.ts";
import { encodeGif, type GifEncodeOptions } from "./image-gif.ts";

type Pixels = {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
};
export type Job =
  | (Pixels & {
      kind: "filter";
      sharpen?: SharpenSettings;
      adjustments?: Adjustments;
    })
  | (Pixels & { kind: "trim" })
  | { kind: "gif"; options: GifEncodeOptions };

function compute(job: Job) {
  if (job.kind === "gif") return encodeGif(job.options);
  const { data, width, height } = job;
  if (job.kind === "trim") return alphaBounds(data, { width, height });
  let sharpenChanged = 0,
    adjustChanged = 0;
  if (job.sharpen) {
    const result = sharpenPixels(data, { width, height, sharpen: job.sharpen });
    if (!result.ok) throw new Error(result.error);
    sharpenChanged = result.changed;
  }
  if (job.adjustments) {
    const result = adjustPixels(data, {
      width,
      height,
      adjustments: job.adjustments,
    });
    if (!result.ok) throw new Error(result.error);
    adjustChanged = result.changed;
  }
  return { data, sharpenChanged, adjustChanged };
}

export type Result<K extends Job["kind"]> = K extends "gif"
  ? ReturnType<typeof encodeGif>
  : K extends "trim"
    ? ReturnType<typeof alphaBounds>
    : Extract<ReturnType<typeof compute>, { data: Pixels["data"] }>;

self.onmessage = ({ data }: MessageEvent<Job>) => {
  try {
    const value = compute(data);
    const transfer =
      value instanceof Uint8Array
        ? [value.buffer]
        : "data" in value
          ? [value.data.buffer]
          : [];
    self.postMessage({ value }, { transfer });
  } catch (error) {
    self.postMessage(
      {
        error:
          error instanceof Error ? error.message : "Image processing failed.",
      },
      {},
    );
  }
};
