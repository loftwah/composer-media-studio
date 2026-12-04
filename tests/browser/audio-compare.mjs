// Drive the signed-out tool against an existing local Worker or the live origin.
// Example: STUDIO_AUDIO_ORIGIN=http://localhost:8787 node tests/browser/audio-compare.mjs
import assert from "node:assert/strict";
import { encodeWav } from "../../public/wav.js";

const origin = process.env.STUDIO_AUDIO_ORIGIN ?? "http://localhost:8787";
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const engine = process.env.STUDIO_BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch({ channel: process.env.STUDIO_CHROME_CHANNEL });
const sampleRate = 8000;
async function tone(name, frequency, duration) {
  const length = sampleRate * duration;
  const samples = Float32Array.from({ length }, (_, i) => 0.1 * Math.sin(2 * Math.PI * frequency * i / sampleRate));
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
    const httpMedia = [];
    page.on("request", (request) => {
      if (request.resourceType() === "media" && /^https?:/.test(request.url())) httpMedia.push(request.url());
    });
    await page.goto(origin + "/tools/audio-trim");
    const compareLink = page.getByRole("link", { name: "Compare two WAVs" });
    if (width === 390) await compareLink.tap();
    else await compareLink.press("Enter");
    const play = page.getByRole("button", { name: "Play", exact: true });
    const switchA = page.getByRole("button", { name: "Listen to A" });
    const switchB = page.getByRole("button", { name: "Listen to B" });
    const slider = page.getByRole("slider", { name: "Playhead" });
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
    await pickFile("Choose WAV A", await tone("Original.wav", 330, 8));
    await pickFile("Choose WAV B", await tone("Treated.wav", 550, 6));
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
    await pickFile("Replace WAV B", await tone("Short.wav", 660, 1.5));
    await page.waitForFunction(() => Number(document.querySelector("input[type=range]").max) === 1.5);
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
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert((await switchA.boundingBox()).height >= 44);
    console.log(JSON.stringify({ width, first: first.time, second: second.time, maxAudible, maxLongTakePosition, httpMedia: httpMedia.length }));
    if (process.env.STUDIO_AUDIO_CAPTURE) {
      await page.screenshot({ path: `${process.env.STUDIO_AUDIO_CAPTURE}/audio-compare-${width}.png`, fullPage: true });
    }
    await context.close();
  }
} finally {
  await browser.close();
}
