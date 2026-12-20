// MIT. Prepare one local listening pair with installed FFmpeg and ffprobe.
import { spawnSync } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const rate = 48000;
const targetLufs = -19;
const peakHeadroomDbtp = -1.4;
const peakLimitDbtp = -1;
const maxDifferenceLu = 0.2;
const maximumDuration = 180;
const minimumDuration = 0.4;
const highPass = "highpass=f=42:p=2";
const treatments = new Map([
  ["low-cut", { label: "42 Hz two-pole high-pass", filters: [highPass] }],
  ["steady-hiss", {
    label: "Low cut, steady noise reduction and light de-essing",
    filters: [
      highPass,
      // At 48 kHz afftdn delays the signal by 25 ms without extending
      // the output. Flush its tail first, then remove the delayed start.
      "apad=pad_len=1200", "afftdn=nr=8:nf=-48", "atrim=start_sample=1200",
      "asetpts=N/SR/TB", "deesser=i=0.15:m=0.35",
    ],
  }],
  ["speech-cleanup", {
    label: "Low cut, EQ and compression",
    filters: [
      highPass,
      "equalizer=f=220:t=q:w=0.75:g=-1.4",
      "acompressor=threshold=0.22:ratio=1.8:attack=12:release=140:makeup=1",
    ],
  }],
]);
const resample = `aresample=${rate}`;
const pcm = new Set(["pcm_u8", "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_f64le"]);
const usage = "Usage: node scripts/prepare-wav-comparison.mjs --source input.wav --output new-folder [--start seconds] [--duration seconds] [--treatment low-cut|speech-cleanup|steady-hiss] [--blind]";

function run(binary, args) {
  const result = spawnSync(binary, args, { encoding: "utf8", timeout: 120_000 });
  if (result.error?.code === "ENOENT") throw new Error(`Install ${binary} locally and run this command again.`);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${binary} failed. ${result.stderr.trim().split("\n").at(-1) ?? ""}`);
  return result;
}

function ffmpeg(args, measure = false) {
  return run("ffmpeg", ["-hide_banner", "-nostdin", "-nostats", "-loglevel", measure ? "info" : "error", "-n", ...args]);
}

// Resolve paths before invoking FFmpeg, force the WAV demuxer and admit only local I/O.
function input(path, seek) {
  return ["-protocol_whitelist", "file,pipe", "-f", "wav", ...(seek ? ["-ss", seek] : []), "-i", path];
}

function probe(path) {
  const output = run("ffprobe", [
    "-v", "error", ...input(path), "-select_streams", "a:0",
    "-show_entries", "stream=codec_name,sample_rate,channels,duration_ts,time_base",
    "-of", "json",
  ]).stdout;
  const stream = JSON.parse(output).streams?.[0];
  const sampleRate = Number(stream?.sample_rate);
  if (!stream || !pcm.has(stream.codec_name) || ![1, 2].includes(stream.channels) ||
      !Number.isSafeInteger(sampleRate) || !Number.isSafeInteger(stream.duration_ts) ||
      stream.duration_ts < 1 || stream.time_base !== `1/${sampleRate}`) {
    throw new Error("Choose a mono or stereo PCM WAV with a readable sample count.");
  }
  return { codec: stream.codec_name, channels: stream.channels, sampleRate, samples: stream.duration_ts };
}

function measure(path, filters = []) {
  const chain = [...filters, "ebur128=peak=true:framelog=verbose"];
  const { stderr } = ffmpeg([...input(path), "-map", "0:a:0", "-af", chain.join(","), "-f", "null", "-"], true);
  const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
  const integratedLufs = Number(summary.match(/Integrated loudness:\s*I:\s*(-?\d+(?:\.\d+)?)\s+LUFS/)?.[1]);
  const truePeakDbtp = Number(summary.match(/True peak:\s*Peak:\s*(-?\d+(?:\.\d+)?)\s+dBFS/)?.[1]);
  if (!Number.isFinite(integratedLufs) || integratedLufs <= -70 || !Number.isFinite(truePeakDbtp)) {
    throw new Error("FFmpeg could not measure a usable loudness and true peak. Choose an audible excerpt.");
  }
  return { integratedLufs, truePeakDbtp };
}

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest("hex");
}

function seconds(value, name) {
  if (typeof value !== "string" || !/^\d+(?:\.\d{1,6})?$/.test(value) || !Number.isFinite(Number(value))) {
    throw new Error(`Supply --${name} in seconds with up to six decimal places.`);
  }
  return Number(value);
}

function selectExcerpt(values, source) {
  const start = Math.round(seconds(values.start ?? "0", "start") * source.sampleRate);
  const length = values.duration === undefined
    ? source.samples - start
    : Math.round(seconds(values.duration, "duration") * source.sampleRate);
  if (start + length > source.samples || length < source.sampleRate * minimumDuration ||
      length > source.sampleRate * maximumDuration || !Number.isSafeInteger(start)) {
    throw new Error("Choose an excerpt from 0.4 to 180 seconds within the WAV.");
  }
  return { start, length };
}

// Publish the verified set only to a new directory. If a copy fails, remove
// only the files this run placed there.
async function finish(staged, destination, files) {
  await mkdir(destination, { mode: 0o700 });
  const copied = [];
  try {
    for (const file of files) {
      const path = join(destination, file);
      await copyFile(join(staged, file), path, constants.COPYFILE_EXCL);
      copied.push(path);
    }
  } catch (error) {
    await Promise.allSettled(copied.map(path => unlink(path)));
    await rmdir(destination).catch(() => {});
    throw error;
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    source: { type: "string" },
    output: { type: "string" },
    start: { type: "string" },
    duration: { type: "string" },
    treatment: { type: "string" },
    blind: { type: "boolean" },
    help: { type: "boolean" },
  } });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!values.source || !values.output) throw new Error(usage);
  const treatment = treatments.get(values.treatment ?? "low-cut");
  if (!treatment) throw new Error("Choose --treatment low-cut, speech-cleanup or steady-hiss.");
  const sourcePath = resolve(values.source);
  const destination = resolve(values.output);
  const before = await stat(sourcePath);
  if (!before.isFile()) throw new Error("Choose one local WAV file.");
  const source = probe(sourcePath);
  const { start, length } = selectExcerpt(values, source);
  const staged = await mkdtemp(join(tmpdir(), "studio-wav-comparison-"));
  try {
    const excerptFile = "source-native.wav";
    const excerptPath = join(staged, excerptFile);
    ffmpeg([
      ...input(sourcePath, (start / source.sampleRate).toFixed(9)),
      "-map", "0:a:0", "-map_metadata", "-1", "-af", `atrim=end_sample=${length}`,
      "-c:a", source.codec, excerptPath,
    ]);
    const excerpt = probe(excerptPath);
    if (excerpt.codec !== source.codec || excerpt.channels !== source.channels ||
        excerpt.sampleRate !== source.sampleRate || excerpt.samples !== length) {
      throw new Error("The source-format excerpt did not keep the expected audio format and length.");
    }

    const swap = values.blind && randomInt(2) === 1;
    const takes = [
      { file: swap ? "B.wav" : "A.wav", treatment: "control", filters: [resample] },
      { file: swap ? "A.wav" : "B.wav", treatment: treatment.label, filters: [resample, ...treatment.filters] },
    ].map(take => ({ ...take, beforeGain: measure(excerptPath, take.filters) }));
    const matchedTargetLufs = Math.min(targetLufs, ...takes.map(({ beforeGain }) =>
      beforeGain.integratedLufs + peakHeadroomDbtp - beforeGain.truePeakDbtp,
    ));
    const measured = [];
    for (const take of takes) {
      const path = join(staged, take.file);
      const gainDb = Number((matchedTargetLufs - take.beforeGain.integratedLufs).toFixed(3));
      ffmpeg([
        ...input(excerptPath), "-map", "0:a:0", "-map_metadata", "-1",
        "-af", [...take.filters, `volume=${gainDb}dB`].join(","),
        "-c:a", "pcm_s24le", path,
      ]);
      const format = probe(path);
      if (format.sampleRate !== rate || format.codec !== "pcm_s24le" || format.channels !== source.channels) {
        throw new Error("FFmpeg did not produce the expected 48 kHz, 24-bit format.");
      }
      measured.push({ ...take, gainDb, ...format, ...measure(path), sha256: await sha256(path) });
    }
    measured.sort((a, b) => a.file.localeCompare(b.file));
    const [a, b] = measured;
    const differenceLu = Number(Math.abs(a.integratedLufs - b.integratedLufs).toFixed(2));
    if (a.samples !== b.samples || Math.abs(a.samples - length * rate / source.sampleRate) > 1) {
      throw new Error("The two output WAVs did not keep the expected identical sample count.");
    }
    if (differenceLu > maxDifferenceLu ||
        measured.some(take => take.truePeakDbtp > peakLimitDbtp || take.integratedLufs > targetLufs + maxDifferenceLu)) {
      throw new Error("The encoded WAVs did not pass the loudness match or true-peak check.");
    }

    const sourceHash = await sha256(sourcePath);
    const after = await stat(sourcePath);
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs ||
        before.ino !== after.ino || before.dev !== after.dev) {
      throw new Error("The source WAV changed during preparation. Save it and try again.");
    }
    const receipt = {
      schema: "studio-wav-comparison/v1",
      ffmpeg: run("ffmpeg", ["-version"]).stdout.split("\n")[0],
      source: { sha256: sourceHash, bytes: before.size, ...source },
      excerpt: { file: excerptFile, startSample: start, ...excerpt, sha256: await sha256(excerptPath) },
      comparison: {
        blind: Boolean(values.blind),
        requestedLufsCeiling: targetLufs, matchedTargetLufs: Number(matchedTargetLufs.toFixed(2)),
        peakHeadroomDbtp, peakLimitDbtp, differenceLu,
      },
      takes: measured,
    };
    const receiptFile = "receipt.json";
    await writeFile(join(staged, receiptFile), JSON.stringify(receipt, null, 2) + "\n");
    await finish(staged, destination, [excerptFile, ...takes.map(take => take.file), receiptFile]);
    console.log(destination);
  } finally {
    await rm(staged, { recursive: true, force: true });
  }
}

await main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
