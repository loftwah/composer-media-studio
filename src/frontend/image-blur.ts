// MIT. Browser-local decorative soft blur for the image region panel.
// Solid cover stays the privacy treatment; this only softens pixels inside the
// same validated, whole-pixel rectangles.

import type { CoverRegion } from "./image-cover-region.ts";

export const BLUR_RADIUS = 8;
export const BLUR_MAX_RADIUS = 12;
export const BLUR_PIXEL_BUDGET = 2_000_000;

/** Bound the readback and scratch space across all rectangles in one export. */
export function blurFitsPixelBudget(regions: readonly CoverRegion[]): boolean {
  return regions.reduce((pixels, region) => pixels + region.width * region.height, 0) <= BLUR_PIXEL_BUDGET;
}

export type BlurPixels = { data: Uint8ClampedArray; width: number; height: number };

function isWholeRectangle(region: CoverRegion, width: number, height: number): boolean {
  return [region.left, region.top, region.width, region.height].every(Number.isSafeInteger) &&
    region.left >= 0 && region.top >= 0 &&
    region.width >= 1 && region.height >= 1 &&
    region.left + region.width <= width && region.top + region.height <= height;
}

/**
 * Soften only `region` with one horizontal box pass and one vertical box pass.
 * Both passes clip their sample window to the rectangle, so pixels outside it
 * never enter the result. Colour is alpha-weighted: transparent samples add
 * their opacity to the average but cannot darken the visible colour. A fully
 * transparent window stays fully transparent. The buffer is RGBA in
 * `width` × `height` order, as returned by `getImageData`.
 */
export function blurPixels(
  pixels: BlurPixels,
  region: CoverRegion,
  radius = BLUR_RADIUS,
): void {
  const { data, width, height } = pixels;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 1 || height < 1 || data.length !== width * height * 4) {
    throw new Error("The pixel buffer does not match its dimensions.");
  }
  if (!isWholeRectangle(region, width, height)) {
    throw new Error("The blur rectangle must be whole pixels inside the image.");
  }
  if (!Number.isSafeInteger(radius) || radius < 1 || radius > BLUR_MAX_RADIUS) {
    throw new Error(`The blur radius must be a whole number from 1 to ${BLUR_MAX_RADIUS}.`);
  }

  const regionWidth = region.width;
  const regionHeight = region.height;
  // Keep the rounded horizontal pass in region-sized scratch space.
  const horizontal = new Uint8ClampedArray(regionWidth * regionHeight * 4);
  const start = (region.top * width + region.left) * 4;
  for (let y = 0; y < regionHeight; y += 1) {
    blurLine(data, start + y * width * 4, 4, horizontal, y * regionWidth * 4, 4, regionWidth, radius);
  }
  for (let x = 0; x < regionWidth; x += 1) {
    blurLine(horizontal, x * 4, regionWidth * 4, data, start + x * 4, width * 4, regionHeight, radius);
  }
}

// Slide along one row or column. Only the entering and leaving pixels change
// the integer sums. Clip at each end instead of repeating the edge pixel.
function blurLine(
  source: Uint8ClampedArray, start: number, step: number,
  target: Uint8ClampedArray, out: number, outStep: number,
  length: number, radius: number,
): void {
  let alpha = 0;
  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  for (let i = -radius; i < length; i += 1) {
    if (i + radius < length) {
      const index = start + (i + radius) * step;
      const a = source[index + 3];
      alpha += a;
      red += source[index] * a;
      green += source[index + 1] * a;
      blue += source[index + 2] * a;
      count += 1;
    }
    if (i < 0) continue;
    if (i > radius) {
      const index = start + (i - radius - 1) * step;
      const a = source[index + 3];
      alpha -= a;
      red -= source[index] * a;
      green -= source[index + 1] * a;
      blue -= source[index + 2] * a;
      count -= 1;
    }
    target[out + 3] = Math.round(alpha / count);
    target[out] = alpha > 0 ? Math.round(red / alpha) : 0;
    target[out + 1] = alpha > 0 ? Math.round(green / alpha) : 0;
    target[out + 2] = alpha > 0 ? Math.round(blue / alpha) : 0;
    out += outStep;
  }
}
