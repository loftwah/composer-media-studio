// Optional #788 replay. Only fresh harness bindings and fictional decisions.
// No server, secrets, remote fetches or production publication.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../src/worker.mjs";
import { createSession } from "../src/lib/auth.mjs";
import { setup } from "../tests/harness.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const source = new URL(
  "../docs/evidence/2026-12-06-video-clip-timing/timing-fixture.mp4",
  import.meta.url,
);
const frozen = readFileSync(source);
assert.equal(
  sha(frozen),
  "d3da911219603c4ad01a7681d349fa205b3a227480c07e160efa6d92869bf311",
);
const modes = ["stage", "focused", "combined"];
const rows = [];
async function run(mode) {
  const dir = mkdtempSync(join(tmpdir(), "studio-review-"));
  const { env, project } = await setup();
  const cookie =
    "studio_session=" + (await createSession(env, { mode: "owner" }));
  let processes = 0,
    requests = 0,
    reviews = 0,
    failures = 0;
  const start = performance.now();
  const steps = [];
  function tool(program, ...args) {
    processes++;
    return execFileSync(program, ["-v", "error", ...args], {
      cwd: dir,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 10000,
      maxBuffer: 16 * 1024 * 1024,
    });
  }
  function review(file, frames) {
    reviews++;
    const data = JSON.parse(
      tool(
        "ffprobe",
        "-count_frames",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,nb_read_frames",
        "-of",
        "json",
        file,
      ),
    ).streams[0];
    assert.deepEqual(
      [data.width, data.height, Number(data.nb_read_frames)],
      [320, 180, frames],
    );
  }
  async function call(path, body, owner = true, status = 200) {
    requests++;
    const form = body instanceof FormData;
    const res = await worker.fetch(
      new Request("https://studio.test" + path, {
        method: body ? "POST" : "GET",
        headers: {
          ...(owner ? { cookie } : {}),
          ...(body && !form ? { "content-type": "application/json" } : {}),
        },
        body: form ? body : JSON.stringify(body),
      }),
      env,
    );
    if (res.status !== status)
      throw new Error(
        path + " returned " + res.status + " " + (await res.text()),
      );
    return res;
  }
  try {
    // Two stills, one deliberately missing encoder, one two-shot assembly.
    const stamps = ["0.25", "2.25"];
    for (const [i, time] of stamps.entries()) {
      tool(
        "ffmpeg",
        "-ss",
        time,
        "-i",
        fileURLToPath(source),
        "-vf",
        "scale=320:180",
        "-frames:v",
        "1",
        i + ".png",
      );
      if (mode === "stage") review(i + ".png", 1);
    }
    steps.push(performance.now() - start);
    const inputs = stamps.flatMap((_, i) => [
      "-loop",
      "1",
      "-framerate",
      "24",
      "-t",
      "1",
      "-i",
      i + ".png",
    ]);
    function encode(codec) {
      tool(
        "ffmpeg",
        ...inputs,
        "-filter_complex",
        "[0:v][1:v]concat=n=2:v=1:a=0,format=yuv420p[v]",
        "-map",
        "[v]",
        "-c:v",
        codec,
        "-threads",
        "1",
        "-movflags",
        "+faststart",
        codec + ".mp4",
      );
    }
    assert.throws(
      () => encode("fixture_missing_encoder"),
      (e) => /fixture_missing_encoder/.test(String(e.stderr)),
    );
    failures++;
    encode("libx264");
    const cut = "libx264.mp4",
      bytes = readFileSync(join(dir, cut));
    if (mode !== "combined") review(cut, 48);
    const raw = tool(
      "ffmpeg",
      "-xerror",
      "-i",
      cut,
      "-fps_mode",
      "passthrough",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    );
    const size = 320 * 180 * 3;
    assert.equal(raw.length, 48 * size);
    const frame = (i) => raw.subarray(size * i, size * (i + 1));
    assert.notEqual(sha(frame(0)), sha(frame(24)));
    for (const [i] of stamps.entries()) {
      const expected = tool(
        "ffmpeg",
        "-i",
        i + ".png",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
      );
      assert.equal(expected.length, size);
      for (let f = i * 24; f < (i + 1) * 24; f++) {
        const actual = frame(f);
        let error = 0;
        for (let j = 0; j < size; j++)
          error += Math.abs(actual[j] - expected[j]);
        assert.ok(error / size < 8, "unexpected frame or damaged colour");
      }
    }
    steps.push(performance.now() - start);
    const upload = new FormData();
    upload.set("file", new File([bytes], "study.mp4", { type: "video/mp4" }));
    const base = "/api/projects/" + project.id;
    const { asset } = await (
      await call(base + "/assets", upload, true, 201)
    ).json();
    assert.equal(asset.sha256, sha(bytes));
    assert.deepEqual(
      [asset.width, asset.height, asset.durationMs],
      [320, 180, 2000],
    );
    if (mode === "stage")
      assert.equal(
        sha(
          Buffer.from(
            await (
              await call("/api/assets/" + asset.id + "/file")
            ).arrayBuffer(),
          ),
        ),
        sha(bytes),
      );
    const { room, reviewUrl } = await (
      await call(
        base + "/review-rooms",
        {
          assetId: asset.id,
          versionLabel: "Synthetic study",
          expiresInHours: 24,
        },
        true,
        201,
      )
    ).json();
    const token = reviewUrl.split("/").pop();
    const reviewed = await call("/r/" + token + "/media", undefined, false);
    assert.equal(sha(Buffer.from(await reviewed.arrayBuffer())), sha(bytes));
    await call(
      "/api/review/" + token + "/decision",
      {
        decision: "approved",
        reviewerName: "Test fixture",
        note: "Synthetic approval in isolated test.",
      },
      false,
    );
    const path = "/api/assets/" + asset.id + "/publish";
    await call(path, { title: "Fixture" }, false, 401);
    const { publication } = await (
      await call(path, { title: "Fixture" }, true, 201)
    ).json();
    const record = env.DB.db
      .prepare("SELECT * FROM publications WHERE id=?")
      .get(publication.id);
    assert.deepEqual(
      [
        record.review_room_id,
        record.review_decision,
        record.review_asset_sha256,
      ],
      [room.id, "approved", sha(bytes)],
    );
    const result = await call(publication.path + "/media", undefined, false);
    assert.equal(sha(Buffer.from(await result.arrayBuffer())), sha(bytes));
    assert.equal(sha(readFileSync(source)), sha(frozen));
    const elapsed = performance.now() - start;
    rows.push({
      mode,
      processes,
      requests,
      extraProbes: reviews,
      expectedEncoderFailures: failures,
      hash: sha(bytes),
      ms: Math.round(elapsed),
      stages: [steps[0], steps[1] - steps[0], elapsed - steps[1]].map(
        Math.round,
      ),
    });
  } finally {
    env.DB.db.close();
    rmSync(dir, { recursive: true });
  }
}
for (let round = 0; round < 6; round++) {
  const order = round < 3 ? modes : [...modes].reverse();
  for (let i = 0; i < 3; i++) await run(order[(i + round) % 3]);
}
assert.equal(new Set(rows.map((r) => r.hash)).size, 1);
console.log(JSON.stringify(rows, null, 2));
