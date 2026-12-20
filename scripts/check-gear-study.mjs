// Optional #492 check. The private lesson package stays with the owner.
// Only decode the exact known H.264 films and reference frames.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { decodePortableBundle } from "../src/lib/portable-bundle.mjs";

const root = process.argv[2];
if (!root) throw new Error("Pass the local Counting turns evidence directory.");
const checksum = (bytes) => createHash("sha256").update(bytes).digest("hex");
const bundle = await decodePortableBundle(
  readFileSync(join(root, "Gears.studio")),
);
assert.equal(bundle.manifest.assets.length, 2);
const frameBytes = 960 * 540 * 3;
function decoded(file, format, filter) {
  return execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-xerror",
      "-protocol_whitelist",
      "file",
      "-f",
      format,
      "-i",
      file,
      ...filter,
      "-fps_mode",
      "passthrough",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    { maxBuffer: frameBytes * 6, timeout: 15000 },
  );
}
for (const [count, expected] of [
  [40, "226c624549a468c1569abf713ac3df784a4bdca26bbab58770cce6b803e8b39c"],
  [30, "635e108cafcc3a55fbc826d31cef4dbb0d3488e9413e11724edaa6a89985fcbf"],
]) {
  const folder = join(root, count + "-48e005e84ab1"),
    file = join(folder, "export.mp4");
  assert.equal(checksum(readFileSync(file)), expected);
  assert.equal(checksum(bundle.blobs.get(expected)), expected);
  const samples = [0, 90, 180, 270, 359];
  const frames = decoded(file, "mov", [
    "-vf",
    "select=" + samples.map((i) => "eq(n\\," + i + ")").join("+"),
  ]);
  assert.equal(frames.length, frameBytes * samples.length);
  for (const [i, f] of samples.entries()) {
    const png = decoded(join(folder, "live" + f + ".png"), "png_pipe", []);
    assert.equal(png.length, frameBytes);
    let delta = 0;
    for (let j = 0; j < frameBytes; j++)
      delta += Math.abs(png[j] - frames[i * frameBytes + j]);
    const mean = delta / frameBytes;
    assert.ok(mean < 4);
    console.log(count, f, "mean RGB error", mean.toFixed(3));
  }
}
