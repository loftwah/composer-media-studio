import { z } from "zod/v4";

// Geometry instructions are data only. No file paths, URLs or executable expressions.
const axis = z.number().finite().min(-1000).max(1000);
const position = z.tuple([axis, axis, axis]);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const id = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/);
const object = z
  .object({ id, label: z.string().trim().min(1).max(60), position, color })
  .strict();
export const scenePlan = z
  .object({
    version: z.literal(1),
    title: z.string().trim().min(1).max(80),
    units: z.literal("metres"),
    objects: z.array(object).min(1).max(20),
  })
  .strict()
  .refine(
    (plan) =>
      new Set(plan.objects.map((item) => item.id)).size === plan.objects.length,
  );
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const fingerprints = z.object({ blend: digest, glb: digest }).strict();
type FilePair = z.infer<typeof fingerprints>;
function samePair(a?: FilePair, b?: FilePair) {
  return !!a && !!b && a.blend === b.blend && a.glb === b.glb;
}
export const savedScene = z
  .object({
    revision: z.number().int().positive(),
    plan: scenePlan,
    previous: scenePlan.nullable(),
    fingerprints: fingerprints.optional(),
    previousPair: z.object({
      revision: z.number().int().positive(),
      fingerprints,
    }).strict().optional(),
  })
  .strict()
  .refine(({ previousPair, previous, revision, fingerprints }) =>
    !previousPair || (previous !== null &&
      previousPair.revision === revision - (fingerprints ? 2 : 1) &&
      previousPair.fingerprints.blend !== previousPair.fingerprints.glb &&
      !samePair(previousPair.fingerprints, fingerprints)),
  );

export const sceneUpdate = z.union([
  z
    .object({ expectedRevision: z.number().int().positive(), fingerprints })
    .strict(),
  z.object({ expectedRevision: z.literal(0), plan: scenePlan }).strict(),
  z
    .object({
      expectedRevision: z.number().int().positive(),
      objectId: id,
      color: color.optional(),
      position: position.optional(),
    })
    .strict()
    .refine((change) => Boolean(change.position || change.color)),
]);

export function reviseScene(
  current: unknown,
  change: z.infer<typeof sceneUpdate>,
) {
  const prior = savedScene.safeParse(current).data;
  if (current !== undefined && !prior) return null;
  if (change.expectedRevision !== (prior?.revision ?? 0)) return null;
  if ("plan" in change)
    return { revision: 1, plan: change.plan, previous: null };
  // Never carry hashes across a geometry change or overwrite an earlier pair.
  if ("fingerprints" in change) {
    if (
      !prior ||
      prior.fingerprints ||
      change.fingerprints.blend === change.fingerprints.glb ||
      // Reject stale files on a new binding. An older archive might already
      // contain a mixed pair and must still be readable for recovery.
      prior.previousPair?.fingerprints.blend === change.fingerprints.blend ||
      prior.previousPair?.fingerprints.glb === change.fingerprints.glb
    )
      return null;
    return {
      ...prior,
      revision: prior.revision + 1,
      fingerprints: change.fingerprints,
    };
  }
  if (!prior) return null;
  const target = prior.plan.objects.find((item) => item.id === change.objectId);
  if (!target) return null;
  if (
    (!change.color || target.color === change.color) &&
    (!change.position ||
      change.position.every((n, i) => target.position[i] === n))
  )
    return prior;
  return {
    revision: prior.revision + 1,
    previous: prior.plan,
    // Carry only the immediately preceding layout's receipt, never its files.
    ...(prior.fingerprints && {
      previousPair: { revision: prior.revision, fingerprints: prior.fingerprints },
    }),
    plan: {
      ...prior.plan,
      objects: prior.plan.objects.map((item) =>
        item.id !== change.objectId
          ? item
          : {
              ...item,
              color: change.color ?? item.color,
              position: change.position ?? item.position,
            },
      ),
    },
  };
}
