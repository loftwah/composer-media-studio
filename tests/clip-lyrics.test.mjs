import test from "node:test";
import assert from "node:assert/strict";
import {
  parseClipLyrics,
  clipLyricsFile,
} from "../src/frontend/clip-lyrics.ts";
import { captionFileFromText } from "../src/frontend/caption-paste.ts";
import { parseCaptionFile } from "../src/frontend/caption-import.ts";
import { serializeClipCaptions } from "../src/frontend/clip-captions.ts";

test("pasted LRC keeps original bytes, repeated lines, a silent break and exact video end", async () => {
  const source =
    "\ufeff[ti:Example]\r\n[offset:0]\r\n[00:00.2][00:03]Call & reply\r\n[00:01.00]\r\n[00:02.025]A: 東京";
  const { file } = captionFileFromText(source);
  assert.equal(file.name, "pasted-captions.lrc");
  assert.deepEqual(
    new Uint8Array(await file.arrayBuffer()),
    new TextEncoder().encode(source),
  );
  const cues = parseClipLyrics(source, 4017);
  assert.deepEqual(cues, [
    { startMs: 200, endMs: 1000, text: "Call & reply", speaker: "" },
    { startMs: 2025, endMs: 3000, text: "A: 東京", speaker: "" },
    { startMs: 3000, endMs: 4017, text: "Call & reply", speaker: "" },
  ]);
  const vtt = serializeClipCaptions(cues, 0, 4.017, 0);
  assert.deepEqual(parseCaptionFile(vtt, 0, 4017), cues);
  assert.throws(() => parseCaptionFile(source, 0, 4017));
});

test("plain line lyrics reject ambiguous timing, markup, overlong tracks and unsupported offsets", () => {
  for (const text of [
    "[00:01]A\n[00:01]B",
    "[00:01]A\n[00:06]B",
    "[00:05]X",
    "[00:01]<00:01.000>Word",
    "[00:01]One\nuntimed",
    "[00:01]<i>Style</i>",
    "[offset:100]\n[00:00]A",
    "[00:00]" + "x".repeat(301),
    "[00:61]Bad",
    "[00:00]",
    Array.from(
      { length: 101 },
      (_, i) => "[00:00." + String(i).padStart(3, "0") + "]A",
    ).join("\n"),
  ])
    assert.throws(() => parseClipLyrics(text, 5000), text.slice(0, 30));
  assert.equal(parseClipLyrics("[00:01.20]Stop\n[00:05]", 5000)[0].endMs, 5000);
});

test("LRC downloads preserve exact times and gaps, flatten supplied speakers and withhold ambiguous lyrics", () => {
  const input =
    "WEBVTT\n\n00:00.215 --> 00:01.149\n<v Chris>Call &amp; reply</v>\n\n00:02.250 --> 00:03.000\nEcho\n";
  assert.equal(
    clipLyricsFile(input, 4000),
    "[00:00.215]Chris: Call & reply\n[00:01.149]\n[00:02.250]Echo\n[00:03.000]\n",
  );
  for (const bad of [
    null,
    "",
    input.replace("Echo", "[00:00.200]Oops"),
    input.replace("Call &amp; reply", "a".repeat(299)),
  ])
    assert.equal(clipLyricsFile(bad, 4000), null);
  assert.equal(clipLyricsFile(input, 2999), null);
});
