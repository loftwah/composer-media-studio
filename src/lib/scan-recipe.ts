import { z } from "zod/v4";

export const scanSettings = z
  .object({
    subject: z.enum(["camera", "radio"]),
    palette: z.enum(["lagoon", "ember"]),
    direction: z.enum(["up", "down"]),
    density: z.union([z.literal(32), z.literal(64), z.literal(96)]),
    duration: z.number().int().min(3).max(10),
    seed: z.number().int().min(0).max(999),
    rain: z.number().int().min(0).max(100),
    speed: z.number().int().min(25).max(200),
    portrait: z.boolean(),
  })
  .strict();
export const scanUpdate = z
  .object({
    expectedRevision: z.number().int().nonnegative(),
    settings: scanSettings,
  })
  .strict();
export const renderer = "studio-scan/webgl2-v1";
export const savedScan = z
  .object({
    version: z.literal(1),
    revision: z.number().int().positive(),
    renderer: z.literal(renderer),
    settings: scanSettings,
    previous: scanSettings.nullable(),
  })
  .strict();
export type SavedScan = z.infer<typeof savedScan>;
