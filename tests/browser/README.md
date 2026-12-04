# Browser evidence harnesses

These scripts drive a real Chromium/Firefox/WebKit browser against a **local**
wrangler fixture. They are evidence tooling, not part of `pnpm check`, and they
never deploy, publish or spend on a media provider.

## Prerequisites

- `pnpm build:frontend` so `public/creative/` exists.
- A Playwright install with Chromium, Firefox and WebKit. Set
  `PLAYWRIGHT_MODULE` to the module entry when Playwright is not a local
  dependency, for example:

  ```sh
  npm --prefix /tmp/pw install playwright
  PLAYWRIGHT_MODULE=/tmp/pw/node_modules/playwright/index.mjs \
    STUDIO_BROWSER_DIR=/tmp/studio-fixture \
    node tests/browser/workbench.mjs
  ```

- `STUDIO_BROWSER_DIR` is the owned temporary root for the SQLite/R2 fixture.
  Delete it after the run; it is not evidence.
- `STUDIO_BROWSER_OUT` (optional) keeps screenshots and JSON receipts under an
  ignored `output/` directory.
- `images.mjs` needs no wrangler fixture or session: it serves the built
  `public/` directory from a local HTTP server and drives the signed-out image
  page directly.

## Fixture

```sh
STUDIO_BROWSER_DIR=/tmp/studio-fixture node tests/browser/fixture.mjs
```

Creates one fictional project with three reference stills, seven short clips, a
40 s bed, a six-scene promo brief with long direction text and a six-scene song
plan with captions. All media is synthesised locally with `ffmpeg`; no owner
data is used.

The fixture uses `https://localhost:8791` because the Studio session cookie is
`Secure`; WebKit refuses it over plain `http`. Wrangler's self-signed local
certificate is accepted only inside these scripts.

## Runs

| Script | Proves |
| --- | --- |
| `workbench.mjs` | Six long scenes across 1728→320 widths, 200%/400% reflow, add/remove and focus, draft retention, save/reopen, a real 409 conflict, an emulated mobile keyboard, reduced motion, sibling routes and the Firefox/WebKit core. |
| `promo-desk.mjs` | The read-only promo desk for one saved brief: missing-input, missing narration and blocked downstream states stay distinct, narration and cut matches are labelled as inferred rather than saved links, the next action names the first unfinished stage, switching the saved brief updates the desk, a no-op read leaves jobs and briefs unchanged, desk links are in-studio hash routes, and phone, desktop and dark themes show no overflow. Chromium only; job outcome states, ambiguity, stale cuts, revoked rooms and loading rooms are covered by the pure predicates in `tests/promo-desk.test.mjs` because the fixture has no provider key. |
| `launcher.mjs` | The Apps trigger and its dialog ship together, open by keyboard/mouse, list Studio-local destinations only, close on Escape/Close and return focus; an orphan trigger is removed. |
| `director.mjs` | One real Workers AI reply becomes a typed proposal; nothing is saved until review, apply and save; reload and the project API show the same revision. Needs a logged-in wrangler account for the remote `AI` binding, and makes one bounded text call per run. |
| `shot-doctor.mjs` | Saved-evidence shot diagnosis, a typed proposal with one change declined and one approved, the same revision identity in the workbench and a real scoped MCP client over the local HTTPS endpoint, a stale-revision message, a no-take state, and a locally assembled two-shot MP4 that plays. No model or paid provider. |
| `viewer.mjs` | The project tabs (tablist, roving tabindex, Arrow/Home/End), the in-project asset viewer as a labelled modal with an inert background: focus enters the viewer and Tab stays inside, Escape and Close return focus to the exact card and restore library scroll, a History result returns to History, Back and browser Back/Forward keep working, unknown tabs land on a usable Library, and both the React and no-bundle fallback viewers (including a missing asset) expose Close. |
| `local-render-recovery.mjs` | One real Studio-native local media operation end to end: a saved two-shot storyboard renders locally, the MP4 plays and downloads, the save carries a private render receipt, a Save that commits server-side while its response is dropped is stated honestly and retried with the same receipt to the same asset (200) with exactly one library copy, and cancelling mid-render is honest and a fresh render still runs. |
| `audio-compare.mjs` | From Audio Trim, load generated WAVs and switch during active playback at the same time. Check keyboard seek, one active source, the shorter-file boundary, object URL revocation and zero HTTP media requests. Point `STUDIO_AUDIO_ORIGIN` at an existing Worker. |
| `images.mjs` | The signed-out image workbench from a plain static server in Chromium, Firefox and WebKit (`STUDIO_BROWSER`): a real sample decodes at 1400 × 900, a 320-px resize is a measured 320 × 206 PNG, the Mono preset is a real greyscale export with unchanged alpha and a stated pixel count, the data URI decodes back to exactly the downloaded bytes, the top and bottom crop positions keep the red or transparent half, 390 px has no overflow, and no request leaves the local origin. No wrangler fixture, session or provider. |
| `film.mjs` (see `output/` receipts) | A 30–60 s local film from saved takes, a mixed source track and captions, plus a one-take replacement and decoded output checks. It reads the owner's existing production R2 objects read-only before uploading them into the isolated fixture; it does not write to production. |

The film harness is intentionally not committed with production project IDs.
Reconstruct it from the receipts in the issue evidence when a production read is
authorised again.
