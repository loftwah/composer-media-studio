import { inspectImage } from "./image-metadata.ts";

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type Watermark = { file: Blob; id: string; corner: Corner; size: number; opacity: number };

export async function readWatermark(file: File): Promise<Watermark> {
  const message = "Choose a still PNG up to 1024 px on each side and 4 MiB.";
  if (!file.size || file.size > 4 * 1024 * 1024) throw Error(message);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let source;
  try { source = inspectImage(bytes); } catch { throw Error(message); }
  if (source.format !== "png" || source.pngAnimated || Math.max(source.width, source.height) > 1024)
    throw Error(message);
  const png = new Blob([bytes], { type: "image/png" });
  const bitmap = await createImageBitmap(png);
  bitmap.close();
  return { file: png, id: crypto.randomUUID(), corner: "bottom-right", size: 20, opacity: 80 };
}

// Fit the longest dimension to a fraction of the finished image's short side.
export function watermarkRect(width: number, height: number, w: number, h: number, mark: Pick<Watermark, "size" | "corner">) {
  const edge = Math.min(width, height);
  const gap = Math.round(edge * .04);
  const scale = edge * mark.size / 100 / Math.max(w, h);
  const dx = Math.max(1, Math.round(w * scale));
  const dy = Math.max(1, Math.round(h * scale));
  const x = mark.corner.endsWith("right") ? width - gap - dx : gap;
  const y = mark.corner.startsWith("bottom") ? height - gap - dy : gap;
  return [x, y, dx, dy] as const;
}

export async function drawWatermark(ctx: CanvasRenderingContext2D, mark: Watermark) {
  const bitmap = await createImageBitmap(mark.file);
  ctx.save();
  try {
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = mark.opacity / 100;
    ctx.drawImage(bitmap, ...watermarkRect(ctx.canvas.width, ctx.canvas.height, bitmap.width, bitmap.height, mark));
  } finally {
    ctx.restore();
    bitmap.close();
  }
}
