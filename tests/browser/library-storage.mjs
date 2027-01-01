// Run after pnpm build:frontend. Reuse the mounted Library across project switches.
import assert from "node:assert/strict";
import { resolve } from "node:path";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL,
});
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(4000);
    const requests = [];
    let retry = true;
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/")
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><link rel="stylesheet" href="/studio.css"><link rel="stylesheet" href="/creative/home.css"><main></main>',
        });
      if (
        path === "/studio.css" ||
        /^\/creative\/[\w.-]+\.(js|css)$/.test(path)
      )
        return route.fulfill({ path: resolve("public", path.slice(1)) });
      if (path.endsWith("/storage-report")) {
        requests.push(path);
        if (path.includes("/full/") && retry) {
          retry = false;
          return route.fulfill({ status: 503 });
        }
        return route.fulfill({
          json: {
            format: "media-studio.storage-report/v1",
            totals: {
              liveAssets: path.includes("/full/") ? 1 : 0,
              liveBytes: path.includes("/full/") ? 100 : 0,
              protectedAssets: 0,
              publishedAssets: 0,
              missingObjects: 0,
              duplicateGroups: 0,
              unknownLegacyRows: 0,
            },
            byKind: path.includes("/full/")
              ? {
                  image: {
                    assets: 1,
                    bytes: 100,
                    originals: 1,
                    derivatives: 0,
                  },
                }
              : {},
            duplicateContent: [],
            unknownLegacy: [],
            coverage: {
              note: path.includes("/full/")
                ? "One file checked."
                : "No files to check.",
            },
            cleanup: { note: "" },
          },
        });
      }
      return route.abort();
    });
    await page.goto("http://localhost/");
    const expected = [];
    for (const projectId of ["empty", "full", "empty"]) {
      await page.evaluate(async (projectId) => {
        const { renderLibrary } = await import("/creative/home.js");
        renderLibrary(document.querySelector("main"), {
          projectId,
          canViewStorage: true,
          canImportShare: true,
          assets:
            projectId === "empty"
              ? []
              : [
                  {
                    id: "one",
                    title: "Take one",
                    kind: "image",
                    mime: "image/png",
                    bytes: 100,
                    file: "/fixture.png",
                    createdAt: 1,
                    sha256: "a".repeat(64),
                  },
                ],
          query: "",
          filter: "all",
          comparisonKind: null,
          compareIds: [],
        });
      }, projectId);
      const panel = page
        .locator("details")
        .filter({
          has: page
            .locator("summary")
            .getByText("Storage health", { exact: true }),
        });
      assert.equal(
        await panel.count(),
        1,
        "Storage health panels in " + projectId,
      );
      assert.equal(
        await page
          .locator("summary")
          .getByText("Saved outcomes", { exact: true })
          .count(),
        1,
      );
      assert.equal(
        await page
          .locator("details.share-import")
          .getAttribute("data-project-id"),
        projectId,
      );
      const path = "/api/projects/" + projectId + "/storage-report";
      assert.equal(
        await panel.locator("a[download]").getAttribute("href"),
        path + "?download=1",
      );
      assert.equal(await panel.locator(".storage-figures").count(), 0);
      await panel.locator("summary").press("Enter");
      if (projectId === "full") {
        await panel.getByRole("alert").waitFor();
        expected.push(path);
        assert.deepEqual(requests, expected);
        await panel.getByRole("button", { name: "Try again" }).press("Enter");
      }
      await panel
        .getByText(
          projectId === "full" ? "One file checked." : "No files to check.",
          { exact: true },
        )
        .waitFor();
      assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth));
      if (process.env.STUDIO_BROWSER_OUT && projectId === "full")
        await panel.screenshot({
          path: resolve(
            process.env.STUDIO_BROWSER_OUT,
            "storage-" + width + ".png",
          ),
        });
      expected.push(path);
      assert.deepEqual(requests, expected);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
