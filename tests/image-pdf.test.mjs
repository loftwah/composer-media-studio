import assert from "node:assert/strict";
import test from "node:test";
import { placePhoto } from "../src/frontend/image-pdf.ts";

test("auto paper follows each picture and centres it inside metric margins", () => {
  for (const [width, height] of [[120, 340], [1200, 40], [200, 200]]) {
    const page = placePhoto({ width, height }, { paper: "A4", orientation: "auto", margin: 12 });
    assert.equal(page.width > page.height, width > height);
    const { photo } = page;
    assert.ok(Math.abs(Math.min(photo.x, photo.y) * 25.4 / 72 - 12) < .001);
    assert.ok(Math.abs(photo.width / photo.height - width / height) < .001);
    assert.equal(photo.x * 2 + photo.width, page.width);
    assert.equal(photo.y * 2 + photo.height, page.height);
  }
});

test("Letter has physical dimensions and a forced landscape page keeps tall pictures upright", () => {
  const settings = { paper: "Letter", orientation: "landscape", margin: 0 };
  const page = placePhoto({ width: 200, height: 400 }, settings);
  assert.deepEqual(page, { width: 792, height: 612, photo: { width: 306, height: 612, x: 243, y: 0 } });
  assert.throws(() => placePhoto({ width: 0, height: 2 }, settings));
  assert.throws(() => placePhoto({ width: 100, height: 200 }, { ...settings, margin: 250 }));
});
