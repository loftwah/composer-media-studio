// Lay out on the actual output surface so each social aspect gets its own fit.
export type Lettering = { inset?: boolean; top: string; bottom: string; style: "outline" | "label"; size: "regular" | "large" };

export function fitLines(text: string, limit: number, measure: (value: string) => number): string[] | null {
  const words = text.trim().split(/\s+/u);
  if (!words[0]) return [];
  const line = words.join(" ");
  if (measure(line) <= limit) return [line];
  let best: string[] | null = null;
  let widest = Infinity;
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const span = Math.max(...lines.map(measure));
    if (span <= limit && span < widest) {
      best = lines;
      widest = span;
    }
  }
  return best;
}

export function drawLettering(ctx: CanvasRenderingContext2D, text: Lettering) {
  const { width, height } = ctx.canvas;
  const outlined = text.style === "outline";
  const edge = Math.min(width, height);
  const gap = edge * 0.04;
  const preferred = Math.floor(edge * (text.size === "large" ? 0.119 : 0.077));
  const minimum = Math.max(10, Math.floor(edge * 0.025));
  ctx.save();
  try {
    ctx.globalCompositeOperation = "source-over";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    for (let px = preferred; px >= minimum; px = Math.min(px - 1, Math.floor(px * .94))) {
      ctx.font = `${outlined ? 900 : 700} ${px}px system-ui, sans-serif`;
      const layout = (value: string) => fitLines(value, width - gap * 2 - px, line => ctx.measureText(line).width);
      const top = layout(text.top), bottom = layout(text.bottom);
      if (!top || !bottom) continue;
      const step = px * 1.25;
      const paint = (lines: string[], start: number) => lines.forEach((line, i) => {
        const y = start + i * step;
        if (outlined) {
          ctx.strokeStyle = "#111";
          ctx.lineWidth = px * .13;
          ctx.strokeText(line, width / 2, y);
        } else {
          const w = ctx.measureText(line).width + px * .9;
          ctx.fillStyle = "#100d21";
          ctx.fillRect((width - w) / 2, Math.floor(y - step / 2), w, Math.ceil(step) + 1);
        }
        ctx.fillStyle = "white";
        ctx.fillText(line, width / 2, y);
      });
      paint(top, gap + step / 2);
      paint(bottom, height - (text.inset ? height * .15 : gap) - (bottom.length - .5) * step);
      return;
    }
    throw new Error("The text won’t fit at this size. Shorten the words or increase the output dimensions.");
  } finally { ctx.restore(); }
}
