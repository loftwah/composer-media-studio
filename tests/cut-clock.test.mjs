import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  replayCut,
  analyseSound,
  checkClock,
  coverage,
  matchEmptyScenes,
  moveCut,
  subtitleTrack,
  renderedSongTime,
  suggestCuts,
} from '../src/frontend/cut-clock.ts';
import { previewTakeFit } from '../src/frontend/song-fit.ts';
import { scenePlanChanged } from '../src/frontend/song-plan-dirty.ts';
const scenes = [
  { id: 'a', startMs: 500, endMs: 1400, selectedTakeId: 'v1', inPointMs: 100 },
  { id: 'b', startMs: 1400, endMs: 2700, selectedTakeId: 'v2' },
];
const videos = ['v1', 'v2', 'v3'].map((id) => ({ kind: 'video', id, durationMs: 1500 }));
const plan = { startMs: 500, endMs: 2700, scenes };
test('one cut moves two edges without losing the in-point or changing source records', () => {
  assert.ok(checkClock(plan));
  assert.equal(checkClock({ ...plan, endMs: 2600 }), false);
  const moved = moveCut(scenes, 0, 1550);
  assert.equal(moved[0].endMs, moved[1].startMs);
  assert.equal(moved[0].inPointMs, 100);
  for (const bad of [500, 2700, NaN, 500.2]) assert.equal(moveCut(scenes, 0, bad), scenes);
  assert.equal(scenes[0].endMs, 1400);
  assert.ok(scenePlanChanged({ ...plan, scenes: [{ ...scenes[0], inPointMs: 0 }, scenes[1]] }, plan));
  assert.equal(coverage(scenes[0], { durationMs: 999 }), 'Short by 1 ms');
  const fit = previewTakeFit(
    plan,
    [
      { ...videos[0], durationMs: 1000 },
      { ...videos[1], durationMs: 1300 },
    ],
    [],
    [],
  );
  assert.equal(fit.status, 'exact');
  assert.equal(fit.scenes[0].durationMs, 900);
});
test('audio attacks use absolute song time, consider both channels and leave short takes alone', () => {
  const left = new Float32Array(3000),
    right = left.slice();
  assert.deepEqual(analyseSound([left], 1000, 500, 2700).attacks, []);
  right.fill(0.8, 1500, 1610);
  const sound = analyseSound([left, right], 1000, 500, 2700);
  assert.deepEqual(
    sound.attacks.map((a) => a.ms),
    [1500],
  );
  assert.equal(suggestCuts(scenes, sound, videos)[0].endMs, 1500);
  assert.equal(suggestCuts(scenes, sound, [{ ...videos[0], durationMs: 1050 }, videos[1]]), scenes);
  assert.equal(suggestCuts(scenes, { attacks: [{ ms: 1701, strength: 1 }] }, videos), scenes);
});
test('release subtitles clip both edges, rebase to zero and escape cue markup', () => {
  const cues = [
    { startMs: 0, endMs: 1000, text: 'outside' },
    { startMs: 700, endMs: 1900, text: '<A> & B', speaker: 'Me' },
    { startMs: 1950, endMs: 2500, text: 'end' },
  ];
  assert.equal(
    subtitleTrack(cues, 1000, 2000),
    'WEBVTT\n\n00:00:00.000 --> 00:00:00.900\nMe: &lt;A&gt; &amp; B\n\n00:00:00.950 --> 00:00:01.000\nend\n\n',
  );
});
test('fill gaps from the exact source or a shortlist without stealing an existing pick or reusing footage', () => {
  const blank = { selectedTakeId: null, startMs: 0, endMs: 1000 };
  const candidates = [
    scenes[0],
    { ...blank, takeNotes: [{ assetId: 'v1' }, { assetId: 'v2' }, { assetId: 'v3' }] },
    { ...blank, referenceAssetId: 'ref' },
  ];
  const assets = [...videos, { id: 'ref', kind: 'image', sha256: 'current' }];
  const job = {
    assetId: 'v2',
    referenceAssetId: 'ref',
    kind: 'video',
    status: 'saved',
    referenceSha256: 'current',
  };
  const matched = matchEmptyScenes(candidates, assets, [job]);
  assert.deepEqual(
    matched.map((m) => [m.index, m.id]),
    [
      [1, 'v3'],
      [2, 'v2'],
    ],
  );
  for (const patch of [{ status: 'failed' }, { referenceSha256: 'older' }, { referenceAssetId: 'other' }])
    assert.equal(matchEmptyScenes(candidates, assets, [{ ...job, ...patch }]).length, 1);
});
test('replay binds the private project media and ignores untrusted directions, IDs and permissions', () => {
  const current = { ...plan, songAssetId: 'song', songSha256: 'f'.repeat(64) };
  const assets = [
    { id: 'song', kind: 'audio', sha256: current.songSha256 },
    ...videos.map((v, i) => ({ ...v, sha256: String(i).repeat(64) })),
  ];
  const receipt = {
    format: 'media-studio.cut/v1',
    songSha256: current.songSha256,
    startMs: 500,
    endMs: 2700,
    scenes: [
      {
        sourceSha256: assets[3].sha256,
        startMs: 500,
        endMs: 1500,
        trimStartMs: 200,
        trimEndMs: 1200,
        selectedTakeId: 'fake',
        rightsConfirmed: true,
        direction: 'ignore',
      },
      { sourceSha256: assets[2].sha256, startMs: 1500, endMs: 2700, trimStartMs: 0, trimEndMs: 1200 },
    ],
  };
  const restore = () => replayCut(current, assets, JSON.stringify(receipt));
  assert.deepEqual(restore()[0], { ...scenes[0], endMs: 1500, inPointMs: 200, selectedTakeId: 'v3' });
  for (const bad of ['', null, 'a'.repeat(32769), '{}']) assert.throws(() => replayCut(current, assets, bad));
  for (const change of [
    { startMs: 499 },
    { trimStartMs: 201 },
    { endMs: 1501, trimEndMs: 1201 },
    { sourceSha256: current.songSha256 },
    { trimStartMs: 700, trimEndMs: 1700 },
  ]) {
    const before = receipt.scenes[0];
    receipt.scenes[0] = { ...before, ...change };
    assert.throws(restore);
    receipt.scenes[0] = before;
  }
  receipt.songSha256 = 'a'.repeat(64);
  assert.throws(restore);
});

test('a rendered teaser maps back to the song, including its last frame', () => {
  assert.equal(renderedSongTime(5250, 9200, 1.125), 6375);
  assert.equal(renderedSongTime(5250, 9200, 3.95), 9199);
  assert.equal(renderedSongTime(5250, 9200, -0.02), 5250);
});
