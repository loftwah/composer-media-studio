// Original pixel art. The recipe is data only, and every frame is drawn independently.
export const effects = {
  beacon: "Floating crystal",
  burst: "Pickup burst",
  confirm: "Ready check",
} as const;

export type PixelRecipe = {
  version: 1;
  effect: keyof typeof effects;
  seed: number;
  colour: string;
  delay: number;
};
export const size = 32;
export const frameCount = 8;
export const initial: PixelRecipe = { version: 1, effect: "beacon", seed: 27, colour: "#1cc4ea", delay: 100 };

export function parseRecipe(text: string): PixelRecipe {
  const value = JSON.parse(text);
  if (!value || value.version !== 1 || typeof value.effect !== "string" ||
      !Object.hasOwn(effects, value.effect) || typeof value.colour !== "string" ||
      !/^#[0-9a-f]{6}$/i.test(value.colour) ||
      !Number.isInteger(value.seed) || value.seed < 1 || value.seed > 999 ||
      !Number.isInteger(value.delay) || value.delay < 50 || value.delay > 250 ||
      value.delay % 10 || Object.keys(value).length !== 5)
    throw Error("Choose a Studio pixel effect recipe.");
  return { version: 1, effect: value.effect, seed: value.seed, colour: value.colour, delay: value.delay };
}

export function pixelFrame(recipe: PixelRecipe, frame: number) {
  const pixels = new Uint8ClampedArray(size * size * 4);
  const rgb = [1, 3, 5].map(i => parseInt(recipe.colour.slice(i, i + 2), 16));
  const palette = [[23, 19, 55], rgb.map((c, i) => c * 0.48 + [3, 0, 49][i]), rgb,
    rgb.map(c => 150 + c * 0.4), [255, 255, 245]];
  function dot(x: number, y: number, ink: number) {
    const i = 4 * (y * size + x);
    pixels.set(palette[ink], i);
    pixels[i + 3] = 255;
  }
  function star(x: number, y: number, r: number) {
    for (let n = -r; n <= r; n++) {
      dot(x + n, y, 2);
      dot(x, y + n, 2);
    }
    dot(x, y, 4);
  }

  let seed = recipe.seed;
  function random() {
    seed = seed * 16807 % 2147483647;
    return seed / 2147483647;
  }
  const t = frame;
  if (recipe.effect === "beacon") {
    const y = [14, 13, 12, 13, 14, 15, 16, 15][t];
    const w = Math.floor((16 - y) / 2);
    for (let x = 9 + w; x <= 21 - w; x++) {
      dot(x, 28, 0);
      if (x > 10 + w && x < 20 - w) dot(x, 27, 1);
    }
    for (let j = -8; j <= 9; j++) {
      const r = j < -4 ? j + 8 + 3 : j < 0 ? 7 : Math.round(7 - j * 0.76);
      for (let x = -r; x <= r; x++) {
        const outer = Math.abs(x) === r || j === -8;
        const edge = x < -r * .46 || x > r * .48;
        const glint = Math.abs(x + 6 - t * 2 - j) < 2;
        const ink = j < -4 ? (x < 0 ? 4 : 3)
          : j < 0 ? (glint ? 4 : edge ? (x < 0 ? 2 : 1) : 3)
          : edge ? 1 : x < -1 ? 3 : 2;
        dot(15 + x, y + j, outer ? 0 : ink);
      }
    }
    for (let i = 0; i < 3; i++) {
      const phase = (t + i * 3 + recipe.seed) % 8;
      const r = [-1, 0, 1, 2, 1, 0, -1, -1][phase];
      const drift = Math.floor(random() * 4);
      if (r >= 0) star([5, 26, 25][i], [10, 5, 19][i] + drift, r);
    }
  } else if (t < 7) {
    const check = recipe.effect === "confirm";
    const radius = (check ? [3, 10, 9, 9, 9, 8, 4] : [2, 6, 7, 8, 9, 11, 12])[t];
    for (let j = -radius; j <= radius; j++) for (let i = -radius; i <= radius; i++) {
      const d = Math.hypot(i, j);
      if (d > radius) continue;
      if (check) {
        const tick = i >= -5 && i <= 5 && Math.abs(j - (i < -1 ? i + 4 : 2 - i)) < 2;
        const shadow = i >= -5 && i <= 5 && j === (i < -1 ? i + 6 : 4 - i);
        dot(i + 16, j + 16, d > radius - 1 ? 0 : tick ? 4 : shadow ? 0 : j > 1 ? 1 : j < -5 ? 3 : 2);
      } else if (d > radius - 4 + t * .55 && t < 5) dot(i + 16, j + 16, t < 2 ? 4 : t === 4 ? 1 : 2);
    }
    if (!check && t <= 3) star(16, 16, [3, 9, 5, 1][t]);
    for (let i = 0; i < 7; i++) {
      const a = (i + random() * .65) * 2 * Math.PI / 7;
      const travel = random() * 2;
      const drift = check ? Math.min(13, 8 + t * 2.3 + travel)
        : [2, 6, 9, 11, 11, 12, 12][t] + travel;
      if (t === 6 && i % 2 === 0) continue;
      const r = [0, 1, 2, 1, 1, 0, 0][t];
      const distance = Math.min(14 - r, drift);
      if (!check && t >= 2 && t <= 4) {
        dot(16 + Math.round(Math.cos(a) * (distance - 2)), 16 + Math.round(Math.sin(a) * (distance - 2)), 3);
      }
      star(16 + Math.round(Math.cos(a) * distance), 16 + Math.round(Math.sin(a) * distance), r);
    }
  }
  return pixels;
}
