// Run after pnpm build:frontend. Real bundled components, fictional search data.
import assert from "node:assert/strict";
import { resolve } from "node:path";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL,
});
try {
  const page = await browser.newPage({
    viewport: { width: 320, height: 640 },
    reducedMotion: "reduce",
  });
  const items = ["image", "video", "audio"].map((kind, id) => ({
    kind,
    id: String(id),
    title: "Take " + id,
    name: "Demo",
    project_id: "test",
    bytes: 500,
    mime: kind + "/test",
  }));
  let searches = 0;
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/")
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html data-theme="dark"><link rel="stylesheet" href="/studio.css">
        <link rel="stylesheet" href="/creative/home.css"><main></main>
        <script type="module">import {renderHome} from "/creative/home.js";
        renderHome(document.querySelector("main"),{projects:[]})</script></html>`,
      });
    if (path === "/api/library/search") {
      searches++;
      const { kind } = route.request().postDataJSON();
      const matches = items.filter((item) => !kind || item.kind === kind);
      return route.fulfill({ json: { items: matches, total: matches.length } });
    }
    if (path === "/api/assets/1/file") return route.fulfill({path:resolve("public/image-workbench-demo.mp4"),contentType:"video/mp4"});
    if (path.startsWith("/api/assets/")) return route.fulfill({ status: 404 });
    if (/^\/(creative|brand)\//.test(path) || path === "/studio.css")
      return route.fulfill({ path: resolve("public", path.slice(1)) });
    return route.abort();
  });
  await page.goto("http://localhost/?media=all");
  const key = page.getByRole("button", { name: "Preview Take 0" });
  await page.waitForFunction(()=>{
    const frame=document.querySelector(".take-frame canvas");
    return frame && frame.width!==300 && frame.getContext("2d").getImageData(0,0,frame.width,frame.height).data.some((x,i)=>i%4!==3 && x>30);
  });
  await key.press("Enter");
  await page.getByRole("alert").waitFor();
  await page.keyboard.press("ArrowRight");
  const link = page.getByRole("link", { name: "Open file" });
  assert.equal(await link.getAttribute("href"), "#/a/test/1");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  assert.equal(await link.getAttribute("href"), "#/a/test/2");
  await page.keyboard.press("Escape");
  assert(await key.evaluate((el) => el === document.activeElement));
  assert.equal(searches, 1);
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await page.getByRole("button", { name: "Preview Take 2" }).waitFor();
  assert.equal(await page.locator(".file-match").count(), 1);
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
} finally {
  await browser.close();
}
