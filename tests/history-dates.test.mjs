import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

test("History shares date and time formatters for one render and refreshes standalone cards", () => {
  const source = readFileSync(new URL("../public/studio.js", import.meta.url), "utf8");
  const functions = ["money", "dateLabel", "timeLabel", "statusChip", "modelById", "isPending", "historyView", "jobCard"];
  const code = functions.map(name => source.match(new RegExp("function " + name + "\\([\\s\\S]*?\\n}"))[0]).join("\n");
  const project = { assets: [], generations: [] };
  let calls = 0;
  let locale = "en-AU";
  let timeZone = "Australia/Melbourne";
  const { historyView, jobCard } = vm.runInNewContext(code + "\n({ historyView, jobCard })", {
    state: { models: [], project }, esc: String,
    Intl: { DateTimeFormat: class extends Intl.DateTimeFormat {
      constructor(_, options) {
        super(locale, { ...options, timeZone });
        calls++;
      }
    } },
  });
  historyView();
  assert.equal(calls, 0);
  const job = { id: "j", kind: "video", model: "demo", status: "failed", createdAt: Date.UTC(2026, 0, 1, 2) };
  project.generations = Array.from({ length: 40 }, (_, index) => ({ ...job, id: String(index) }));
  const first = historyView();
  assert.equal(calls, 2);
  locale = "en-US";
  timeZone = "America/New_York";
  const standalone = jobCard(job);
  assert.equal(calls, 4);
  assert.ok(standalone.includes("Dec 31, 2025"));
  const refreshed = historyView();
  assert.equal(calls, 6);
  assert.ok(refreshed.includes("Dec 31, 2025"));
  assert.ok(!first.includes("Dec 31, 2025"));
});
