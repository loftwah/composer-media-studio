// Drive the signed-out tool against an existing local Worker or the live origin.
// Example: STUDIO_AUDIO_ORIGIN=http://localhost:8787 node tests/browser/audio-compare.mjs
import assert from "node:assert/strict";
import { encodeWav } from "../../public/wav.js";

const origin = process.env.STUDIO_AUDIO_ORIGIN ?? "http://localhost:8787";
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const engine = process.env.STUDIO_BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch({ channel: process.env.STUDIO_CHROME_CHANNEL });
const sampleRate = 8000;
async function tone(name, frequency, duration, level = () => 0.1) {
  const length = sampleRate * duration;
  const samples = Float32Array.from({ length }, (_, i) => {
    const second = i / sampleRate;
    return level(second) * Math.sin(2 * Math.PI * frequency * second);
  });
  const wav = encodeWav({ numberOfChannels: 1, length, sampleRate, getChannelData: () => samples });
  return { name, mimeType: wav.type, buffer: Buffer.from(await wav.arrayBuffer()) };
}

try {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width === 390, isMobile: width === 390 });
    await context.addInitScript(() => {
      const revoke = URL.revokeObjectURL;
      window.revokedWavs = [];
      URL.revokeObjectURL = function (url) {
        window.revokedWavs.push(url);
        return revoke.call(URL, url);
      };
      window.maxAudible = 0;
      document.addEventListener("play", () => {
        const audible = [...document.querySelectorAll("audio")].filter((media) => !media.paused && !media.muted);
        window.maxAudible = Math.max(window.maxAudible, audible.length);
      }, true);
    });
    const page = await context.newPage();
    const httpMedia = [], waveformScripts = [], writes = [];
    page.on("request", (request) => {
      if (request.resourceType() === "media" && /^https?:/.test(request.url())) httpMedia.push(request.url());
      if (request.url().includes("clip-waveform-peaks")) waveformScripts.push(request.url());
      if (!["GET", "HEAD"].includes(request.method()) && !new URL(request.url()).pathname.endsWith("/rum")) writes.push(request.url());
    });
    await page.goto(origin + "/tools/audio-trim");
    const compareLink = page.getByRole("link", { name: "Compare two WAVs" });
    if (width === 390) await compareLink.tap();
    else await compareLink.press("Enter");
    const play = page.getByRole("button", { name: "Play", exact: true });
    const switchA = page.getByRole("button", { name: "Listen to A" });
    const switchB = page.getByRole("button", { name: "Listen to B" });
    const slider = page.getByRole("slider", { name: "Playhead" });
    const disclosure = page.locator(".audio-compare-waveforms summary");
    const plots = page.getByRole("img", { name: /WAV [AB] waveform/ });
    async function pickFile(action, file) {
      const button = page.getByRole("button", { name: action, exact: true });
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        width === 390 ? button.tap() : button.press("Enter"),
      ]);
      await chooser.setFiles(file);
    }
    const media = () => page.evaluate(() => [...document.querySelectorAll("audio")].map((element) => ({
      time: element.currentTime, paused: element.paused, url: element.currentSrc,
    })));
    await play.waitFor();
    assert(await play.isDisabled());
    await pickFile("Choose WAV A", await tone("Original.wav", 330, 8, (second) => {
      if (second >= 6.1) return 0.95;
      return second < 0.5 || (second >= 2 && second < 3) ? 0.5 : 0.05;
    }));
    await pickFile("Choose WAV B", await tone("Treated.wav", 550, 6, (second) => second >= 2 && second < 3 ? 0.25 : 0.025));
    await page.waitForFunction(() => !document.querySelector("input[type=range]").disabled);
    await slider.press("ArrowRight");
    assert(Number(await slider.inputValue()) > 0);
    if (width === 390) await play.tap();
    else await play.press("Enter");
    await page.waitForFunction(() => document.querySelector("audio").currentTime > 0.3);
    if (width === 390) await switchB.tap();
    else await switchB.press("Enter");
    await page.waitForFunction(() => !document.querySelectorAll("audio")[1].paused);
    const [first, second] = await media();
    assert(first.paused && !second.paused);
    assert(Math.abs(second.time - first.time) < 0.25);
    assert.notEqual(first.url, second.url);
    await page.getByRole("button", { name: "Pause", exact: true }).press("Enter");
    const [, stopped] = await media();
    await switchA.press("Enter");
    const [returned] = await media();
    assert(returned.paused && Math.abs(stopped.time - returned.time) < 0.04);
    assert.equal(await plots.count(), 0);
    assert.deepEqual(waveformScripts, []);
    if (width === 390) await disclosure.tap();
    else await disclosure.press("Enter");
    await page.getByRole("img", { name: "WAV A waveform. Peak 50.0% of full scale." }).waitFor();
    await page.getByRole("img", { name: "WAV B waveform. Peak 25.0% of full scale." }).waitFor();
    assert((await disclosure.boundingBox()).height >= 44);
    assert((await media()).every((element) => element.paused));
    const paths = await plots.locator(".audio-compare-peaks").evaluateAll((paths) => paths.map((path) => path.getAttribute("d").split(" ").filter((_, i) => i % 2 === 1)));
    assert.equal(paths[0][40], "16.00V48.00");
    assert.equal(paths[1][40], "24.00V40.00");
    assert.equal(paths[0][60], "30.40V33.60");
    const marker = () => plots.locator("line").evaluateAll((lines) => lines.map((line) => Number(line.getAttribute("x1"))));
    assert((await marker()).every((x) => x > 0));
    await slider.press("End");
    assert.deepEqual(await marker(), [120, 120]);
    await slider.press("Home");
    assert.deepEqual(await marker(), [0, 0]);
    await slider.press("ArrowRight");
    const keptPosition = await slider.inputValue();
    const keptPlot = await plots.nth(1).locator(".audio-compare-peaks").getAttribute("d");
    const incompleteSample = Buffer.from((await tone("Incomplete.wav", 660, 1)).buffer.subarray(0, 45));
    incompleteSample.writeUInt32LE(37, 4);
    incompleteSample.writeUInt32LE(2, 40);
    for (const [name, buffer] of [
      ["Unreadable.wav", Buffer.from("Unreadable test fixture")],
      ["Incomplete.wav", incompleteSample],
    ]) {
      const revokedBefore = await page.evaluate(() => window.revokedWavs.length);
      await pickFile("Replace WAV B", { name, mimeType: "audio/wav", buffer });
      await page.waitForFunction((count) => window.revokedWavs.length > count, revokedBefore);
      await page.getByText("Your current WAV B is still ready.", { exact: false }).waitFor();
      assert.equal((await media())[1].url, second.url);
      assert.equal(await slider.inputValue(), keptPosition);
      assert.equal(await plots.nth(1).locator(".audio-compare-peaks").getAttribute("d"), keptPlot);
      assert.equal(await play.isEnabled(), true);
      assert.equal(await page.evaluate((url) => window.revokedWavs.includes(url), second.url), false);
    }
    await pickFile("Replace WAV B", await tone("Short.wav", 660, 1.5, () => 0.8));
    await page.waitForFunction(() => Number(document.querySelector("input[type=range]").max) === 1.5);
    await page.getByRole("img", { name: "WAV B waveform. Peak 80.0% of full scale." }).waitFor();
    assert(await page.getByText("0:01.50", { exact: true }).isVisible());
    assert(await page.evaluate((url) => window.revokedWavs.includes(url), second.url));
    assert((await media()).every((element) => element.paused && element.time === 0));
    await page.evaluate(() => {
      const longTake = document.querySelector("audio");
      window.maxLongTakePosition = 0;
      const measure = () => {
        window.maxLongTakePosition = Math.max(window.maxLongTakePosition, longTake.currentTime);
        if (!longTake.paused) requestAnimationFrame(measure);
      };
      longTake.addEventListener("playing", measure, { once: true });
    });
    if (width === 390) await play.tap();
    else await play.press("Enter");
    await page.waitForFunction(() => document.querySelector("audio").paused && document.querySelector("audio").currentTime >= 1.49);
    const { maxAudible, maxLongTakePosition } = await page.evaluate(() => ({
      maxAudible: window.maxAudible, maxLongTakePosition: window.maxLongTakePosition,
    }));
    assert.equal(maxAudible, 1);
    assert(maxLongTakePosition >= 1.4 && maxLongTakePosition <= 1.58, String(maxLongTakePosition));
    assert.deepEqual(httpMedia, []);
    assert.deepEqual(writes, []);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert((await switchA.boundingBox()).height >= 44);
    console.log(JSON.stringify({ width, first: first.time, second: second.time, maxAudible, maxLongTakePosition, httpMedia: httpMedia.length }));
    if (process.env.STUDIO_AUDIO_CAPTURE) {
      await page.screenshot({ path: `${process.env.STUDIO_AUDIO_CAPTURE}/audio-compare-${width}.png`, fullPage: true });
    }
    if (width === 390) await disclosure.tap();
    else await disclosure.press("Enter");
    await plots.first().waitFor({ state: "detached" });
    assert.equal(await slider.inputValue(), "1.5");
    await context.close();
  }
} finally {
  await browser.close();
}
