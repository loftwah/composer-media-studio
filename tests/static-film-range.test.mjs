// MIT. Streaming recovery on the existing public artwork-to-motion film.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.mjs";

const films = ["https://media.example.test/films/artwork-to-motion.mp4", "https://media.example.test/image-workbench-demo.mp4"];
const bytes = Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7]);
const etag = '"fixture"';

for (const url of films) test(`the static film ${url} returns exact ranges and preserves full-file fallback`, async () => {
  let assetRange;
  const env = {
    ASSETS: {
      fetch(request) {
        assetRange = request.headers.get("range");
        return new Response(bytes, { headers: { "content-type": "video/mp4", etag } });
      },
    },
  };
  const request = (headers = {}) => worker.fetch(new Request(url, { headers }), env);
  const part = await request({ range: "bytes=2-4", "if-range": etag });
  assert.equal(part.status, 206);
  assert.equal(assetRange, null);
  assert.equal(part.headers.get("content-range"), "bytes 2-4/8");
  assert.equal(part.headers.get("content-length"), "3");
  assert.equal(part.headers.get("content-type"), "video/mp4");
  assert.equal(part.headers.get("etag"), etag);
  assert.deepEqual(new Uint8Array(await part.arrayBuffer()), bytes.slice(2, 5));

  const refused = await request({ range: "bytes=50-" });
  assert.equal(refused.status, 416);
  assert.equal(refused.headers.get("content-range"), "bytes */8");
  assert.equal(await refused.text(), "");

  const stale = await request({ range: "bytes=0-0", "if-range": '"old"' });
  assert.equal(stale.status, 200);
  assert.deepEqual(new Uint8Array(await stale.arrayBuffer()), bytes);
});
