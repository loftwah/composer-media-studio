import { test } from "node:test";
import assert from "node:assert/strict";
import { readWatermark, watermarkRect } from "../src/frontend/image-watermark.ts";

test("watermarks fit tall and wide outputs and preserve the logo aspect", () => {
  assert.deepEqual(watermarkRect(2000,1000,100,50,{corner:"bottom-right",size:20}), [1760,860,200,100]);
  assert.deepEqual(watermarkRect(1000,2000,50,100,{corner:"top-left",size:20}), [40,40,100,200]);
  for (const corner of ["top-left","top-right","bottom-left","bottom-right"]) {
    for (let edge=1;edge<1000;edge++) {
      const [x,y,w,h]=watermarkRect(edge,edge*2,1,509,{corner,size:40});
      assert.ok(w>0 && h>0 && x>=0 && y>=0 && x+w<=edge && y+h<=edge*2);
    }
  }
});

test("a renamed invalid PNG or oversized file never reaches the bitmap decoder", async () => {
  await assert.rejects(readWatermark(new File(["<svg/>"], "test.png", {type:"image/png"})), /Choose a still PNG/);
  await assert.rejects(readWatermark({size:4194305}), /Choose a still PNG/);
});
