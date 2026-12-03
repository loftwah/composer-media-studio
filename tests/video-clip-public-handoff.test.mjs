// MIT. Focused boundary checks for the public Watch page -> local clip tool
// handoff. The page only advertises an eligible publication; the tool fetches
// that publication's own media itself, after an explicit visitor action.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  MAX_PUBLIC_VIDEO_BYTES,
  publicVideoAddMusicUrl,
  publicVideoClipUrl,
  publicVideoClipFromHash,
  publicVideoFromHash,
  publicVideoRefusal,
  publishedVideoToolUrl,
} from "../src/frontend/video-clip-source.ts";
import { publicPage } from "../src/lib/ui.mjs";

const origin = "https://media.example";
const film = {
  origin,
  slug: "Film_1",
  title: "A public film",
  kind: "video",
  mime: "video/mp4",
  media: "/p/Film_1/media",
  download: "/p/Film_1/download",
  bytes: 40 * 1024 * 1024,
  durationMs: 120_000,
  listed: true,
  publishedAt: 1_760_000_000_000,
};

test("the Watch page hands one exact publication ID to the clip tool", () => {
  const tool = publishedVideoToolUrl("Film_1");
  assert.equal(tool, "/tools/video-clip#public-video=Film_1");
  assert.deepEqual(publicVideoFromHash(new URL(tool, origin).hash), {
    page: "/p/Film_1",
    media: "/p/Film_1/media",
  });
  assert.ok(publicPage(film).includes(`href="${tool}" data-clip-video>Clip this video</a>`));
});

test("only public MP4s inside known input limits advertise the handoff", () => {
  assert.ok(publicPage(film).includes("Clip this video"));
  assert.ok(publicVideoClipUrl({ ...film, bytes: MAX_PUBLIC_VIDEO_BYTES, durationMs: 180_000 }));
  for (const change of [
    { kind: "image" },
    { kind: "audio", mime: "audio/mpeg" },
    { mime: "video/webm" },
    { mime: "video/quicktime" },
    { media: "/p/Other/media" },
    { media: "/p/Film_1/download" },
    { slug: "Film_1/media" },
    { bytes: MAX_PUBLIC_VIDEO_BYTES + 1 },
    { bytes: 0 },
    { bytes: null },
    { durationMs: 180_001 },
    { durationMs: -1 },
    { durationMs: "120000" },
  ]) {
    assert.equal(publicVideoClipUrl({ ...film, ...change }), null, JSON.stringify(change));
    assert.doesNotMatch(publicPage({ ...film, ...change }), /Clip this video/, JSON.stringify(change));
  }
});

test("a legacy MP4 can use local duration validation when the stored duration is missing", () => {
  assert.match(publicPage({ ...film, durationMs: null }), /Clip this video/);
  assert.match(publicPage({ ...film, durationMs: undefined }), /Clip this video/);
  assert.match(publicPage({ ...film, durationMs: 0 }), /Clip this video/);
});

test("only the whole single-ID fragment resolves, to the fixed media path", () => {
  for (const hash of [
    "",
    "#public-video=",
    "#public-video=/p/Film_1/media",
    "#public-video=Film_1/media",
    "#public-video=Film_1&public-still=Still_1",
    "#public-video=Film_1#private",
    "#public-video=https://elsewhere.example/p/Film_1/media",
    "#public-video=//elsewhere.example/p/Film_1/media",
    "#public-video=Film_1\n",
    "#public-still=Film_1",
  ]) assert.equal(publicVideoFromHash(hash), null, hash);
  assert.equal(publishedVideoToolUrl("Film_1/media"), null);
  assert.equal(publishedVideoToolUrl("https://elsewhere.example"), null);
  assert.equal(publishedVideoToolUrl(""), null);
});

test("the local clip tool can bring the moment, but only from the same fixed public video", () => {
  const source = { page: "/p/Film_1", media: "/p/Film_1/media" };
  assert.deepEqual(publicVideoClipFromHash("#public-video=Film_1"), { source, start: null });
  assert.deepEqual(publicVideoClipFromHash("#public-video=Film_1&t=12.34"), { source, start: 12.34 });
  for (const hash of [
    "#public-video=Film_1&t=-1",
    "#public-video=Film_1&t=1.234",
    "#public-video=Film_1&t=12&t=4",
    "#public-video=Film_1&t=12.34&asset=private",
    "#public-video=Film_1&t=12.34\n",
    "#public-video=//example.net&t=12.34",
  ]) assert.equal(publicVideoClipFromHash(hash), null, hash);
  assert.equal(publicVideoFromHash("#public-video=Film_1&t=12.34"), null, "Add Music keeps its original handoff format");
});

test("a short published MP4 is offered to Add Music through the one bounded source", () => {
  const shortFilm = { ...film, durationMs: 45_000 };
  const tool = publicVideoAddMusicUrl(shortFilm);
  assert.equal(tool, "/tools/add-music#public-video=Film_1");
  // Add Music reuses Clip's whole-fragment hash and fixed /media attachment.
  assert.deepEqual(publicVideoFromHash(new URL(tool, origin).hash), {
    page: "/p/Film_1",
    media: "/p/Film_1/media",
  });
  assert.ok(publicPage(shortFilm).includes(`href="${tool}">Mix this video locally</a>`));
  assert.ok(publicVideoAddMusicUrl({ ...shortFilm, durationMs: 60_000 }));
  // Like Clip, a legacy MP4 with no stored duration still offers Mix: the
  // editor decodes the exact bytes and enforces <=60s after the visitor acts.
  for (const durationMs of [null, undefined, 0]) {
    assert.ok(publicVideoAddMusicUrl({ ...shortFilm, durationMs }), String(durationMs));
    assert.match(publicPage({ ...shortFilm, durationMs }), /Mix this video locally/, String(durationMs));
  }
  // Clip still offers the longer source; only Add Music caps at 60s. A known
  // duration that is malformed, negative or above the cap is still refused.
  assert.ok(publicPage(film).includes("Clip this video"));
  assert.doesNotMatch(publicPage(film), /Mix this video locally/);
  for (const change of [
    { durationMs: 60_001 },
    { durationMs: "45000" },
    { durationMs: 45_000.5 },
    { durationMs: -1 },
    { kind: "image" },
    { mime: "video/webm" },
    { media: "/p/Film_1/download" },
    { bytes: MAX_PUBLIC_VIDEO_BYTES + 1 },
  ]) {
    assert.equal(publicVideoAddMusicUrl({ ...shortFilm, ...change }), null, JSON.stringify(change));
    assert.doesNotMatch(publicPage({ ...shortFilm, ...change }), /Mix this video locally/, JSON.stringify(change));
  }
});

test("a public response that cannot reuse the picker intake returns a reason", () => {
  assert.equal(publicVideoRefusal({ ok: true, type: "video/mp4", bytes: 1 }), null);
  assert.equal(publicVideoRefusal({ ok: true, type: "video/mp4", bytes: null }), null);
  assert.match(publicVideoRefusal({ ok: false, type: "video/mp4", bytes: 1 }) ?? "", /unavailable/);
  assert.match(publicVideoRefusal({ ok: true, type: "image/png", bytes: 1 }) ?? "", /MP4/);
  assert.match(publicVideoRefusal({ ok: true, type: "video/mp4", bytes: Number.NaN }) ?? "", /128 MB/);
  assert.match(publicVideoRefusal({ ok: true, type: "video/mp4", bytes: MAX_PUBLIC_VIDEO_BYTES + 1 }) ?? "", /128 MB/);
});
