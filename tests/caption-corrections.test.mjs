import assert from "node:assert/strict";
import test from "node:test";
import { correctionRows, correctedTrack } from "../src/frontend/caption-corrections.ts";

const cues = ["Mae paid $8. Twice $8.", "MAE said $8.", "Mae nodded."].map((text, i) =>
  Object.freeze({ startMs:i * 1000, endMs:(i+1)*1000, text, speaker:i===1?"Sam":"Mae" }));

test("a literal correction keeps times, voice names and excluded source rows", () => {
  const rows = correctionRows(cues, [0, 2], "$8.", "$&9.", false);
  assert.equal(rows.length, 1);
  const result = correctedTrack(cues, rows);
  assert.deepEqual(result.cues, [{...cues[0], text:"Mae paid $&9. Twice $&9."}, ...cues.slice(1)]);
});

test("case matching, deselection and stale previews preserve original cues", () => {
  assert.equal(correctionRows(cues, [0,1,2], "Mae", "May", true).length, 2);
  const all = correctionRows(cues, [0,1,2], "Mae", "May", false);
  assert.equal(all.length, 3);
  assert.deepEqual(correctedTrack(cues, [all[1]]).cues, [cues[0], {...cues[1], text:"May said $8."}, cues[2]]);
  assert.match(correctedTrack(cues.map(c=>({...c})), all).problem, /changed/);
});

test("refuse long updates and blank searches without a partial edit", () => {
  assert.deepEqual(correctionRows(cues,[0]," ","Hi",false),[]);
  const rows = correctionRows(cues, [0,1], "$8", "X".repeat(180), false);
  assert.match(correctedTrack(cues, rows).problem, /300/);
  assert.equal(correctedTrack(cues, rows.slice(1)).cues[0].text,cues[0].text);
});
