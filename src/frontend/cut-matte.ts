// Keep the foreground uncropped. Sample the centre of the same frame at low
// resolution so a portrait background costs a few hundred pixels per update.
export function paintMatte(ctx: CanvasRenderingContext2D, source: CanvasImageSource, w: number, h: number) {
  if (!w || !h) return;
  const { width, height } = ctx.canvas;
  const scale = Math.max(width / w, height / h) * 1.3;
  ctx.drawImage(source, (width - scale * w) / 2, (height - scale * h) / 2, w * scale, h * scale);
  ctx.fillStyle = 'rgba(6,7,17,.45)';
  ctx.fillRect(0, 0, width, height);
}
