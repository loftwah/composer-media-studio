// Trace the exposed edges of ink pixels. Right turns keep diagonally
// touching shapes separate. Even-odd filling preserves transparent counters.
export type MarkOptions = { mode: "alpha" | "dark" | "light"; threshold: number; colour: string };
const maxSide = 1024;
const maxEdges = 16384;

export function markDimensions(width: number, height: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function readMarkSettings(text: string, sha256: string): MarkOptions {
  const { version, source, mode, threshold, colour } = JSON.parse(text);
  if (version !== 1 || source !== sha256) throw Error("Choose settings saved with this exact finished image.");
  if (!["alpha", "dark", "light"].includes(mode) || !Number.isInteger(threshold) || threshold < 1 || threshold > 255 ||
      typeof colour !== "string" || !/^#[0-9a-f]{6}$/.test(colour))
    throw Error("Check the saved colour, threshold and ink choice.");
  return { mode, threshold, colour };
}

export function traceMark({ data, width, height }: Pick<ImageData, "data" | "width" | "height">, options: MarkOptions) {
  if (![width,height].every(n => Number.isSafeInteger(n) && n > 0 && n <= maxSide) || data.length !== width * height * 4)
    throw Error("Use a finished image up to 1,024 pixels on each side.");
  const ink = new Uint8Array(width * height);
  let count = 0;
  for (let i = 0; i < ink.length; i++) {
    const n = i * 4;
    const brightness = (54 * data[n] + 183 * data[n + 1] + 19 * data[n + 2]) / 256;
    const level = options.mode === "alpha" ? data[n + 3] :
      (options.mode === "light" ? brightness : 255 - brightness) * data[n + 3] / 255;
    if (level >= options.threshold) {
      ink[i] = 1;
      count++;
    }
  }
  if (!count) throw Error("No visible ink. Lower the threshold or choose another ink source.");
  if (count === ink.length) throw Error("This would fill the whole image. Choose dark or light ink to separate the mark from its background.");

  const stride = width + 1;
  const steps = [1, stride, -1, -stride];
  const edges = new Map<number, number>();
  let length = 0;
  function edge(start: number, direction: number) {
    if (++length > maxEdges) throw Error("Too many edges for a simple mark. Use a flatter image, adjust the threshold or resize first.");
    edges.set(start, (edges.get(start) ?? 0) | (1 << direction));
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (!ink[i]) continue;
    const corner = y * stride + x;
    if (!y || !ink[i - width]) edge(corner, 0);
    if (x === width - 1 || !ink[i + 1]) edge(corner + 1, 1);
    if (y === height - 1 || !ink[i + width]) edge(corner + stride + 1, 2);
    if (!x || !ink[i - 1]) edge(corner + stride, 3);
  }

  const commands: string[] = [];
  for (const start of edges.keys()) {
    while (edges.get(start)) {
      let at = start;
      let dir = Math.floor(Math.log2(edges.get(start)!));
      commands.push(`M${at % stride} ${Math.floor(at / stride)}`);
      do {
        const choices = edges.get(at)!;
        const next = [(dir + 1) % 4, dir, (dir + 3) % 4].find(d => choices & (1 << d));
        if (next === undefined) throw Error("Could not close this outline.");
        dir = next;
        do {
          edges.set(at, edges.get(at)! & ~(1 << dir));
          at += steps[dir];
        } while (at !== start && edges.get(at) === (1 << dir));
        commands.push(dir % 2 ? `V${Math.floor(at / stride)}` : `H${at % stride}`);
      } while (at !== start);
      commands.push("Z");
    }
  }
  return commands.join("");
}

export function markSvg(path: string, colour: string, width: number, height: number) {
  if (!/^#[0-9a-f]{6}$/.test(colour) || !/^[MHVZ0-9 ]+$/.test(path) ||
      ![width, height].every(n => Number.isInteger(n) && n > 0 && n <= maxSide)) throw Error("Invalid mark.");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><path fill="${colour}" fill-rule="evenodd" d="${path}"/></svg>`;
}
