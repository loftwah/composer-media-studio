import { z } from "zod";
import { directions, shotRoles, type Shot } from "./shot-direction.ts";
const line = z
  .string()
  .max(240)
  .regex(/^[^\u0000-\u0008\u000b-\u001f]*$/);
export const shotFields = z
  .object({
    ...Object.fromEntries(
      Object.keys(directions).map((k) => [k, line.optional()]),
    ),
    frame: z.enum(["plate", "staged"]).optional(),
    defect: line.optional(),
    planning: z
      .array(
        z
          .object({
            assetId: z.string().regex(/^[a-z0-9_]{4,80}$/),
            sha256: z.string().regex(/^[a-f0-9]{64}$/),
            role: z.enum(shotRoles),
          })
          .strict(),
      )
      .max(13)
      .optional(),
  })
  .strict();
export function readShot(raw: unknown): Shot | undefined {
  const parsed = shotFields.safeParse(raw);
  return parsed.success ? (parsed.data as Shot) : undefined;
}
