// Local companion to the owner's reference catalogue. No project API, storage or provider access.
import { z } from 'zod';

const key = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const text = z.string().trim().min(1).max(400);
const metric = z
  .object({
    unit: z.enum([
      'seconds',
      'wpm',
      'LUFS',
      'scene changes/min',
      'jump cuts/min',
    ]),
    method: text,
    samples: z.number().int().positive(),
    median: z.number().finite().nullable(),
    range: z.tuple([z.number().finite(), z.number().finite()]).nullable(),
  })
  .strict()
  .refine(
    (x) =>
      (x.median !== null || x.range !== null) &&
      (!x.range ||
        (x.range[0] <= x.range[1] &&
          (x.median === null ||
            (x.range[0] <= x.median && x.median <= x.range[1])))) &&
      (x.unit === 'LUFS' || ((x.median ?? 0) >= 0 && (x.range?.[0] ?? 0) >= 0)),
  );
const study = z
  .object({
    id: key,
    work: key,
    creator: text,
    surface: text,
    format: text,
    observedOn: z.iso.date(),
    anchor: text,
    atSeconds: z.number().nonnegative(),
    sampleSize: z.number().int().positive(),
    observed: text,
    inference: text,
    tradeoff: text,
    rights: text,
    missing: z.array(text).max(12),
    metrics: z.array(metric).max(12),
  })
  .strict()
  .refine((x) => x.metrics.every((m) => m.samples <= x.sampleSize));
const recipe = z
  .object({
    id: key,
    name: text,
    cues: z.array(text).min(1).max(24),
    studies: z.array(key).min(1).max(6),
    hook: text,
    beats: z.array(text).min(2).max(6),
    pacing: text,
    packaging: text,
    avoid: text,
  })
  .strict();
const library = z
  .object({
    format: z.literal('studio-reference-direction/v1'),
    projectId: key,
    revision: z.number().int().positive(),
    studies: z.array(study).min(1).max(60),
    recipes: z.array(recipe).min(1).max(36),
  })
  .strict();
export type Library = z.infer<typeof library>;
const scene = z
  .object({ spoken: z.string().max(600), visual: z.string().max(600) })
  .strict();
const request = z
  .object({
    projectId: key,
    title: z.string().max(300).default(''),
    audience: z.string().max(300).default(''),
    cta: z.string().max(300).default(''),
    brief: z.string().max(1600),
    aspect: z.enum(['16:9', '9:16', '1:1']),
    targetSeconds: z.number().positive().max(7200),
    actualSeconds: z.number().positive().max(86400).nullable().default(null),
    influences: z.array(text).max(6).default([]),
    mode: z.enum(['suggest', 'none']).default('suggest'),
    scenes: z.array(scene).min(2).max(6),
    choice: key.optional(),
  })
  .strict();

export function readLibrary(
  raw: string,
  projectId: string,
  previous?: Library,
): Library {
  const fail = () => {
    throw Error(
      'Choose a valid direction file for this project. Check its version, measurements and study IDs.',
    );
  };
  if (new TextEncoder().encode(raw).length > 256 * 1024) return fail();
  let parsed;
  try {
    parsed = library.safeParse(JSON.parse(raw));
  } catch {
    return fail();
  }
  if (!parsed.success || parsed.data.projectId !== projectId) return fail();
  const data = parsed.data;
  const ids = new Set(data.studies.map((x) => x.id));
  if (
    ids.size !== data.studies.length ||
    new Set(data.recipes.map((x) => x.id)).size !== data.recipes.length ||
    data.recipes.some(
      (x) =>
        new Set(x.studies).size !== x.studies.length ||
        x.studies.some((id) => !ids.has(id)),
    )
  )
    return fail();
  if (
    previous &&
    (previous.projectId !== projectId ||
      data.revision < previous.revision ||
      (data.revision === previous.revision &&
        JSON.stringify(data) !== JSON.stringify(previous)))
  )
    throw Error('Choose a newer revision. Check the revision number.');
  return data;
}

export function measured(words: number, seconds: number, hits: number) {
  if (
    ![words, hits].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    !Number.isFinite(seconds) ||
    seconds <= 0
  )
    throw Error('Check counts and duration.');
  return {
    wpm: (words * 60) / seconds,
    sceneChangesPerMinute: (hits * 60) / seconds,
  };
}
export function planDirection(lib: Library | null, input: unknown) {
  const parsed = request.safeParse(input);
  if (!parsed.success) throw Error('Check your brief, scene count and timing.');
  const q = parsed.data;
  const use = q.mode === 'suggest';
  if (use && (!lib || lib.projectId !== q.projectId))
    throw Error('Choose a direction file for this project.');
  const normal = (s: string) => s.normalize('NFKC').toLowerCase().trim();
  const tokens = ' ' + normal(q.brief).replace(/[^\p{L}\p{N}:]+/gu, ' ') + ' ';
  const wanted = use ? [...new Set(q.influences.map(normal))] : [];
  const eligible = use ? lib!.recipes : [];
  const studies = use ? lib!.studies : [];
  const matches = eligible
    .map((r) => {
      const cues = r.cues.filter((c) => tokens.includes(' ' + normal(c) + ' '));
      const refs = r.studies.map((id) => studies.find((s) => s.id === id)!);
      const names = wanted.filter((w) =>
        refs.some((s) => normal(s.creator) === w),
      );
      return {
        recipe: r,
        cues,
        names,
        refs,
        score: names.length * 100 + cues.length,
      };
    })
    .sort((a, b) => b.score - a.score);
  if (wanted.some((w) => !matches.some((m) => m.names.includes(w))))
    throw Error(
      'An influence is unavailable. Check the creator names or choose your own approach.',
    );
  const tie =
    !wanted.length &&
    matches.length > 1 &&
    matches[0].score === matches[1].score;
  const chosen = q.choice
    ? matches.find((m) => m.recipe.id === q.choice)
    : tie
      ? undefined
      : matches.find((m) => m.score > 0);
  if (q.choice && !chosen) throw Error('That treatment is unavailable.');
  const picks = chosen ? [chosen] : [];
  for (const name of wanted) {
    if (!picks.some((x) => x.names.includes(name)))
      picks.push(matches.find((x) => x.names.includes(name))!);
  }
  const refs = [
    ...new Map(picks.flatMap((p) => p.refs).map((s) => [s.id, s])).values(),
  ];
  const works = [...new Set(refs.map((r) => r.work))];
  const count = q.scenes.length;
  const words = q.scenes.flatMap((s) =>
    s.spoken.trim().split(/\s+/).filter(Boolean),
  ).length;
  const beats = chosen?.recipe.beats;
  const timeline = q.scenes.map((s, i) => ({
    startMs: Math.round((i * q.targetSeconds * 1000) / count),
    endMs: Math.round(((i + 1) * q.targetSeconds * 1000) / count),
    ...s,
    suggestion:
      beats?.[Math.round((i * (beats.length - 1)) / (count - 1))] ?? null,
  }));
  return {
    format: 'studio-direction-plan/v1',
    projectId: q.projectId,
    revision: use ? lib!.revision : null,
    title: q.title,
    audience: q.audience,
    cta: q.cta,
    brief: q.brief,
    aspect: q.aspect,
    targetSeconds: q.targetSeconds,
    actualSeconds: q.actualSeconds,
    difference:
      q.actualSeconds === null ? null : q.actualSeconds - q.targetSeconds,
    words,
    estimatedSeconds: words ? Math.round((words * 60) / 140) : null,
    treatments: picks.map(({ recipe, cues, names }) => ({
      recipe,
      cues,
      names,
    })),
    alternatives: matches
      .filter((x) => !picks.includes(x))
      .map((x) => ({ id: x.recipe.id, name: x.recipe.name, cues: x.cues })),
    sources: refs,
    distinctWorks: works.length,
    timeline,
    review:
      'Proposed equal scene lengths. Check the measured cut, rights and legibility. Suggestions do not replace your edits. No provider was contacted.',
  };
}
