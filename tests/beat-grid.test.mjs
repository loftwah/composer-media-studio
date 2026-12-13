import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beatGrid } from '../src/frontend/beat-grid.ts';
const scenes = [1000, 3190, 6100].map((startMs,i) => ({startMs,endMs:[3190,6100,8000][i],selectedTakeId:String(i)}));
test('snap both edges of a cut to the same song beat, preserving the rest', () => {
  const next = beatGrid(scenes,120,1100,1);
  assert.deepEqual(next,[{...scenes[0],endMs:3100},{...scenes[1],startMs:3100},scenes[2]]);
  assert.equal(scenes[0].endMs,3190);
  assert.deepEqual(beatGrid(scenes,120,1000,0).map(s => s.endMs),[3000,6000,8000]);
  assert.equal(beatGrid(scenes,127,1000,0)[1].endMs,1000+Math.round(11*60000/127));
});
test('refuse collapsed scenes, gaps, bad clocks and missing cuts', () => {
  for (const args of [[0,0,0],[NaN,0,0],[120,0,3],[120,-1,0],[120,0.4,0]])
    assert.equal(beatGrid(scenes,...args),null);
  assert.equal(beatGrid([scenes[0],scenes[2]],120,0,0),null);
  assert.equal(beatGrid([{startMs:0,endMs:70},{startMs:70,endMs:3000}],120,0,0),null);
});
