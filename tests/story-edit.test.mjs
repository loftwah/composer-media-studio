import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, addAsset } from './harness.mjs';
import {
  createSongPlan,
  updateSongPlan,
  updateSongCaptions,
  alternateSongPlan,
  listSongPlans,
} from '../src/lib/song-plans.ts';
import { recut, phraseCuts } from '../src/frontend/story-order.ts';

test('order follows picture while caption boundaries stay on song time', () => {
  const shots = [
    { id: 'a', startMs: 500, endMs: 4000 },
    { id: 'b', startMs: 4000, endMs: 6000, inPointMs: 600 },
    { id: 'c', startMs: 6000, endMs: 7050 },
  ];
  const next = recut(shots, 1, 0);
  assert.deepEqual(next[0], { id: 'b', startMs: 500, endMs: 2500, inPointMs: 600 });
  assert.equal(next[1].endMs, 6000);
  assert.deepEqual(
    phraseCuts(next, [
      { startMs: 2100, endMs: 2800 },
      { startMs: 6000, endMs: 7050 },
    ]),
    [1],
  );
  const shorter = recut(next, 1, null);
  assert.equal(shorter[1].endMs, 3550);
  assert.equal(recut(shorter, 0, null), shorter);
  assert.equal(shots[0].id, 'a');
});

test('alternate cut keeps only matching captions and never inherits review, output or scene identity', async () => {
  const { env, project } = await setup();
  await addAsset(env, project, { id: 'audio', kind: 'audio', durationMs: 15000 });
  await addAsset(env, project, { id: 'clip', kind: 'video', durationMs: 5000 });
  const first = await createSongPlan(env, project, {
    songAssetId: 'audio',
    title: 'At sea',
    rightsConfirmed: true,
    aspect: '16:9',
    startMs: 1000,
    endMs: 13000,
    sceneCount: 3,
  });
  await updateSongPlan(env, project, first.id, {
    ...first,
    expectedRevision: 1,
    scenes: first.scenes.map((s, i) =>
      i === 2 ? { ...s, direction: 'Follow the keeper', selectedTakeId: 'clip', inPointMs: 300 } : s,
    ),
  });
  const source = await updateSongCaptions(env, project, first.id, {
    expectedRevision: 2,
    rightsConfirmed: true,
    cues: [
      { id: 'cue_01', startMs: 2400, endMs: 3400, text: 'First line' },
      { id: 'cue_02', startMs: 10000, endMs: 12200, text: 'Last line' },
    ],
  });
  const scenes = recut(recut(source.scenes, 2, 0), 1, null);
  const input = {
    ...source,
    scenes,
    title: 'Keeper',
    treatment: 'Look for the light.',
    expectedRevision: 3,
    endMs: 9000,
  };
  const copy = (patch = {}) => alternateSongPlan(env, project, first.id, { ...input, ...patch });
  await assert.rejects(copy({ expectedRevision: 2 }), (e) => e.status === 409);
  await assert.rejects(
    copy({ endMs: 11000, scenes: [scenes[0], { ...scenes[1], endMs: 11000 }] }),
    /caption/,
  );
  await assert.rejects(alternateSongPlan(env, { id: 'wrong' }, first.id, input), (e) => e.status === 404);
  const result = await copy();
  assert.notEqual(result.id, first.id);
  assert.equal(result.revision, 1);
  assert.equal(result.treatment, input.treatment);
  assert.equal(result.scenes[0].selectedTakeId, 'clip');
  assert.equal(result.scenes[0].inPointMs, 300);
  assert.equal(result.scenes[0].direction, 'Follow the keeper');
  assert.notEqual(result.scenes[0].id, source.scenes[2].id);
  assert.deepEqual(result.captions.cues, [source.captions.cues[0]]);
  const list = await listSongPlans(env, project);
  assert.equal(list.length, 2);
  assert.deepEqual(
    list.find((p) => p.id === first.id),
    source,
  );
});
