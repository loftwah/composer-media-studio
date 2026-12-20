import assert from "node:assert/strict";
import test from "node:test";
import { quickCues } from "../src/frontend/caption-pace.ts";

const cue = (startMs,endMs,text="This is a long caption") => ({startMs,endMs,text,speaker:""});
test("preserve starts, next cue, trim edge and at least part of a long pause",()=>{
  const rows=quickCues([cue(0,200),cue(200,400),cue(600,700,"a".repeat(80)),cue(6000,6200)],0,6400,17);
  assert.deepEqual(rows.map(r=>r.until),[200,600,2700,6400]);
});
test("count a joined emoji once and assess only visible playback time",()=>{
  const cues=[cue(0,100,"👩‍💻"),cue(200,1500,"abcdefghijkl")];
  assert.equal(quickCues(cues,0,1500,12).length,0);
  const [row]=quickCues(cues,1100,1200,12);
  assert.deepEqual([row.index,row.from,row.until],[1,1100,1200]);
});
