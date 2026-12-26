// Run after pnpm build:frontend with the same Playwright module as images.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  digest,
  downloadLink,
  runLocalImages,
} from "../../scripts/local-image-workbench.mjs";

// 36 × 26 red fixture. The first visible column has alpha 1.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAACQAAAAaCAYAAADfcP5FAAAAMElEQVR4nO3OoREAIBDAsLL/0M8CGAyG9K4+pYum1tS8HggICAgICAgICAjoF5AObUGWDVCkpFqHAAAAAElFTkSuQmCC",
  "base64",
);
const dir = mkdtempSync(join(tmpdir(), "studio-replay-"));
const source = join(dir, "input.png");
const output = join(dir, "trim.png");
const receipt = join(dir, "receipt.json");

function cli(script, ...args) {
  const text = execFileSync(
    process.execPath,
    ["scripts/" + script, "--source", source, ...args],
    { encoding: "utf8" },
  );
  const result = JSON.parse(text);
  assert.equal(result.networkRequestsPassedThrough, 0);
  return result;
}

try {
  writeFileSync(source, png);
  const trim = cli("local-trim-transparent.mjs", "--output", output);
  assert.deepEqual(trim.trim, { width: 30, height: 22 });
  assert.equal(trim.receiptVerified, true);
  assert.equal(trim.output.sha256, digest(readFileSync(output)));

  const ui = await runLocalImages(png, async (page) => {
    await page
      .getByRole("button", { name: "Apply Web-ready image", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Make this image", exact: true })
      .click();
    await page.getByText("Result details", { exact: true }).click();
    const json = await downloadLink(
      page,
      page.getByRole("link", {
        name: "Download image receipt (.json)",
        exact: true,
      }),
    );
    const image = await downloadLink(
      page,
      page.getByRole("link", { name: "Download WEBP", exact: true }),
    );
    writeFileSync(receipt, json.bytes);
    return { sha256: digest(image.bytes) };
  });
  const replay = cli("replay-web-ready-image.mjs", "--receipt", receipt);
  assert.equal(replay.output.sha256, ui.sha256);
  assert.deepEqual(readFileSync(source), png);
  console.log(JSON.stringify({ trim, ui, replay }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
