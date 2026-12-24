import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readLibrary,
  planDirection,
  measured,
} from '../src/lib/reference-direction.ts';
const sample = {
  id: 'one',
  work: 'w',
  creator: 'River',
  surface: 'Watch',
  format: 'wide',
  observedOn: '2025-03-01',
  anchor: 'Field notes',
  atSeconds: 3,
  sampleSize: 2,
  observed: 'One screen.',
  inference: 'Stay wide.',
  tradeoff: 'Hard to read.',
  rights: 'Study only.',
  missing: ['retention'],
  metrics: [
    {
      unit: 'LUFS',
      samples: 2,
      median: -17,
      range: [-19, -15],
      method: 'Integrated',
    },
  ],
};
const treatment = {
  id: 'demo',
  name: 'Still',
  cues: ['table'],
  studies: ['one', 'two'],
  hook: 'Hold',
  beats: ['Wait', 'Stop'],
  pacing: 'Slow',
  packaging: 'Mobile',
  avoid: 'Skip for news.',
};
const pack = {
  format: 'studio-reference-direction/v1',
  projectId: 'north',
  revision: 1,
  studies: [sample, { ...sample, id: 'two', surface: 'Feed' }],
  recipes: [treatment],
};
const load = (obj = pack, prior) =>
  readLibrary(JSON.stringify(obj), 'north', prior);
const input = {
  projectId: 'north',
  brief: 'A table.',
  targetSeconds: 17,
  scenes: [
    { spoken: '  one two ', visual: ' kept ' },
    { spoken: '', visual: '' },
  ],
  aspect: '16:9',
};
test('units, sample sizes and source contexts', () => {
  assert.deepEqual(measured(255, 90, 3), {
    wpm: 170,
    sceneChangesPerMinute: 2,
  });
  assert.throws(() => measured(1, 0, 1));
  const p = planDirection(load(), input);
  assert.equal(p.distinctWorks, 1);
  assert.deepEqual(p.sources, pack.studies);
  assert.equal(p.actualSeconds, null);
  assert.equal(p.difference, null);
  assert.equal(p.estimatedSeconds, 1);
  assert.equal(p.timeline[0].visual, ' kept ');
  assert.equal(p.timeline[0].spoken, '  one two ');
  assert.equal(p.timeline.at(-1).endMs, 17000);
  assert.equal(
    planDirection(load(), { ...input, actualSeconds: 16.3 }).difference,
    16.3 - 17,
  );
});
test('strict revision import, no orphan studies, silent sampling errors or duplicate identities', () => {
  const first = load();
  assert.deepEqual(first, load(pack, first));
  const update = { ...pack, revision: 2 };
  assert.throws(() => load(pack, load(update, first)));
  for (const mod of [
    { format: 'v2' },
    { studies: [sample, sample] },
    { recipes: [treatment, treatment] },
    { recipes: [{ ...treatment, studies: ['unknown'] }] },
    { studies: [{ ...sample, sampleSize: 1 }, pack.studies[1]] },
    { studies: [{ ...sample, anchor: 'New' }, pack.studies[1]] },
  ])
    assert.throws(() => load({ ...pack, ...mod }, first));
});
test('unavailable, no influence, workspace boundaries, unsupported providers', () => {
  for (const mod of [
    { projectId: 'west' },
    { provider: 'test' },
    { influences: ['Riv'] },
    { choice: 'bad' },
  ])
    assert.throws(() => planDirection(load(), { ...input, ...mod }));
  assert.throws(() => readLibrary(JSON.stringify(pack), 'west'));
  for (const mod of [{ mode: 'none' }, { brief: 'tablets' }])
    assert.deepEqual(planDirection(load(), { ...input, ...mod }).sources, []);
  assert.equal(planDirection(null, { ...input, mode: 'none' }).revision, null);
  assert.equal(
    planDirection(load(), { ...input, brief: '', influences: ['river'] })
      .sources.length,
    2,
  );
});
test('ambiguous cues leave the decision open and retain both alternatives', () => {
  const lib = load({
    ...pack,
    recipes: [treatment, { ...treatment, id: 'alternate' }],
  });
  const p = planDirection(lib, input);
  assert.equal(p.alternatives.length, 2);
  assert.equal(p.sources.length, 0);
  assert.equal(
    planDirection(lib, { ...input, choice: 'alternate' }).treatments[0].recipe
      .id,
    'alternate',
  );
});
