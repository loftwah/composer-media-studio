// Opt-in local verification. Requires installed FFmpeg and ffprobe.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { encodeWav } from "../public/wav.js";

const cli = fileURLToPath(new URL("./prepare-wav-comparison.mjs", import.meta.url));
const rate = 44100;

function invoke(source, output, ...args) {
  return spawnSync(process.execPath, [cli, "--source", source, "--output", output, ...args], { encoding: "utf8" });
}

async function writeFixture(path, quiet = false) {
  const length = 3 * rate;
  const waves = [90, 180].map(frequency => Float32Array.from({ length }, (_, i) => {
    if (quiet) return 0;
    const time = i / rate;
    // Give one short part a high crest so the lower-safe-target branch is exercised.
    const amplitude = time > 0.98 && time < 0.988 ? 0.93 : 0.05;
    return amplitude * Math.sin(2 * Math.PI * frequency * time);
  }));
  const blob = encodeWav({ length, sampleRate: rate, numberOfChannels: 2, getChannelData: index => waves[index] });
  await writeFile(path, Buffer.from(await blob.arrayBuffer()));
}

function pcmData(wav) {
  for (let offset = 12; offset + 8 <= wav.length;) {
    const size = wav.readUInt32LE(offset + 4);
    if (wav.toString("ascii", offset, offset + 4) === "data") return wav.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + (size % 2);
  }
  throw new Error("Fixture WAV is missing PCM data.");
}

test("keeps the exact native excerpt and verifies a matched stereo listening pair", async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-wav-fixture-"));
  try {
    const input = join(root, "stereo source.wav");
    const output = join(root, "comparison");
    await writeFixture(input);
    const sourceBytes = await readFile(input);
    const args = ["--start", "0.25", "--duration", "1.75"];
    const result = invoke(input, output, ...args);
    assert.equal(result.status, 0, result.stderr);
    const reportPath = join(output, "receipt.json");
    const reportBytes = await readFile(reportPath);
    const report = JSON.parse(reportBytes);
    const [native, a, b] = await Promise.all([
      readFile(join(output, "source-native.wav")),
      readFile(join(output, "A.wav")),
      readFile(join(output, "B.wav")),
    ]);
    assert.equal(report.schema, "studio-wav-comparison/v1");
    assert.equal(report.source.sha256, createHash("sha256").update(sourceBytes).digest("hex"));
    assert.equal(report.excerpt.sampleRate, rate);
    assert.equal(report.excerpt.startSample, rate * 0.25);
    const fromByte = report.excerpt.startSample * 2 * 2;
    const before = pcmData(sourceBytes);
    assert.deepEqual(pcmData(native), before.subarray(fromByte, fromByte + rate * 1.75 * 2 * 2));
    assert.equal(pcmData(a).length, 48000 * 1.75 * 2 * 3);
    assert.equal(pcmData(b).length, pcmData(a).length);
    assert.notDeepEqual(pcmData(a), pcmData(b));
    for (const [take, bytes] of [[report.takes[0], a], [report.takes[1], b]]) {
      assert.equal(take.sha256, createHash("sha256").update(bytes).digest("hex"));
      assert.equal(take.sampleRate, 48000);
      assert.equal(take.codec, "pcm_s24le");
      assert.equal(take.channels, 2);
      assert(take.truePeakDbtp <= -1);
    }
    assert(report.comparison.matchedTargetLufs < report.comparison.requestedLufsCeiling);
    assert(report.comparison.differenceLu <= 0.2);
    assert(!reportBytes.toString().includes("stereo source.wav"));

    const rerun = invoke(input, output, ...args);
    assert.notEqual(rerun.status, 0);
    assert.deepEqual(await readFile(reportPath), reportBytes);
    assert.deepEqual(await readFile(input), sourceBytes);

    const cleanup = join(root, "speech cleanup");
    const cleanupResult = invoke(input, cleanup, ...args, "--treatment", "speech-cleanup");
    assert.equal(cleanupResult.status, 0, cleanupResult.stderr);
    const cleanupReport = JSON.parse(await readFile(join(cleanup, "receipt.json")));
    assert.equal(cleanupReport.excerpt.sha256, report.excerpt.sha256);
    assert.deepEqual(cleanupReport.takes[0].filters, report.takes[0].filters);
    assert.deepEqual(cleanupReport.takes[1].filters, [
      ...report.takes[1].filters,
      "equalizer=f=220:t=q:w=0.75:g=-1.4",
      "acompressor=threshold=0.22:ratio=1.8:attack=12:release=140:makeup=1",
    ]);
    assert.notEqual(cleanupReport.takes[1].sha256, report.takes[1].sha256);
    assert(cleanupReport.comparison.differenceLu <= 0.2);
    assert(cleanupReport.takes.every(take => take.truePeakDbtp <= -1));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects silent or out-of-bounds excerpts without creating a result folder", async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-wav-fixture-"));
  try {
    const input = join(root, "silent.wav");
    const output = join(root, "comparison");
    await writeFixture(input, true);
    assert.match(invoke(input, output, "--treatment", "constructor").stderr, /Choose --treatment/);
    await assert.rejects(access(output), { code: "ENOENT" });
    assert.match(invoke(input, output).stderr, /Choose an audible excerpt/);
    await assert.rejects(access(output), { code: "ENOENT" });
    assert.match(invoke(input, output, "--start", "4").stderr, /within the WAV/);
    await assert.rejects(access(output), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("blind hiss treatment keeps the transient aligned and the reveal tied to the files", async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-wav-hiss-"));
  try {
    const input = join(root, "source.wav");
    const output = join(root, "blind");
    await writeFixture(input);
    const result = invoke(input, output, "--blind", "--treatment", "steady-hiss");
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(await readFile(join(output, "receipt.json")));
    assert.equal(report.comparison.blind, true);
    assert.deepEqual(report.takes.map(take => take.file), ["A.wav", "B.wav"]);
    assert.equal(report.takes.filter(take => take.treatment === "control").length, 1);
    assert(report.takes.some(take => take.filters.includes("afftdn=nr=8:nf=-48")));
    for (const take of report.takes) {
      const wav = await readFile(join(output, take.file));
      assert.equal(take.sha256, createHash("sha256").update(wav).digest("hex"));
      const samples = pcmData(wav);
      assert.equal(samples.length, 3 * 48000 * 6);
      let peak = 0, frame = -1;
      for (let i = 0; i < samples.length; i += 6) {
        const value = Math.abs(samples.readIntLE(i, 3));
        if (value > peak) { peak = value; frame = i / 6; }
      }
      assert(frame >= 0.979 * 48000 && frame <= 0.989 * 48000, String(frame));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
