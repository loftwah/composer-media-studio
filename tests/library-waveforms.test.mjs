import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function fixture() {
  const source = readFileSync(new URL("../public/studio.js", import.meta.url), "utf8");
  const section = source.slice(source.indexOf("const waveformCache"), source.indexOf("/* ---------- events ----------"));
  const state = { requests: [], painted: [], closed: 0, opened: 0, decoded: 0 };
  class AudioContext {
    constructor() { state.opened++; }
    async decodeAudioData() {
      state.decoded++;
      return { getChannelData: () => new Float32Array(120) };
    }
    async close() { state.closed++; }
  }
  const document = { querySelectorAll: () => state.canvases };
  const fetch = (url, options) => new Promise((resolve, reject) => {
    state.requests.push({ url, credentials: options.credentials, resolve, reject });
  });
  const draw = vm.runInNewContext(section + "\npaintWaveform = record; drawWaveforms", {
    document, window: { AudioContext }, fetch,
    record: canvas => state.painted.push(canvas),
  });
  state.show = (...urls) => {
    state.canvases = urls.map(waveform => ({ dataset: { waveform }, isConnected: true }));
    return draw();
  };
  return state;
}

const response = { ok: true, arrayBuffer: async () => new ArrayBuffer(120) };

test("overlapping searches share one decode and only paint the current grid", async () => {
  const f = fixture();
  const initial = f.show("a", "b");
  const latest = f.show("a");
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].credentials, "same-origin");
  f.requests[0].resolve(response);
  await Promise.all([initial, latest]);
  assert.deepEqual(f.requests.map(r => r.url), ["a"]);
  assert.equal(f.decoded, 1);
  assert.deepEqual(f.painted, f.canvases);
  await f.show("a");
  assert.equal(f.painted[1], f.canvases[0]);
  assert.equal(f.opened, 1);
  assert.equal(f.closed, 1);
});

test("a search with no results retires the old queue and a dropped request can retry", async () => {
  const f = fixture();
  const first = f.show("a", "b");
  await f.show();
  f.requests[0].reject(new Error("offline"));
  await first;
  assert.equal(f.requests.length, 1);
  assert.equal(f.painted.length, 0);
  const retry = f.show("a");
  f.requests[1].resolve(response);
  await retry;
  assert.deepEqual(f.painted, f.canvases);
  assert.equal(f.closed, 2);
});

test("a replacement file need not wait for the old file to finish", async () => {
  const f = fixture();
  const stale = f.show("a", "b");
  const latest = f.show("c");
  f.requests[1].resolve(response);
  await latest;
  f.requests[0].resolve(response);
  await stale;
  assert.deepEqual(f.requests.map(r => r.url), ["a", "c"]);
  assert.deepEqual(f.painted, f.canvases);
  assert.equal(f.closed, 2);
});
