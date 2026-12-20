# Which Studio checks earned their time?

[Studio #788](https://github.com/loftwah/composer-media-studio/issues/788) · [Portfolio audit](https://github.com/loftwah/app-composer/issues/2287) · 20 December 2026

A two-shot timing check took 300 ms at the median when we decoded every frame and used the Studio upload's own measurements. Adding a separate frame-count probe took it to 339 ms. Checking each intermediate still and reading the uploaded asset yet again took 420.5 ms. Each path produced the same file, rejected publication without a session and kept the review attached to the exact published bytes in an isolated Worker.

**Retune this local fixture workflow.** Use the combined check when full frame decoding and measured Studio metadata are both available. Keep independent probing where the editor cannot supply those measurements. There is no evidence here to change model budgets, drop a creative review, widen tools or adjust the production release.

## Replay

Frozen main [d6f3bed](https://github.com/loftwah/composer-media-studio/tree/d6f3bedf9f2b17f5cbe19bbdbad52078188ad1b0), Apple M4 Pro, Node 22.23.4, FFmpeg and ffprobe 9.1. Use the [optional replay](../scripts/creative-review-study.mjs) with Studio dependencies installed and libx264 available.

```sh
node --import ./tests/support/workers-runtime.mjs scripts/creative-review-study.mjs
node --import ./tests/support/workers-runtime.mjs --test tests/{review-rooms,publication-policy,local-render,local-render-receipts,atomic-admission,dispatch-lifetime}.test.mjs
```

The [synthetic timing source](evidence/2026-12-06-video-clip-timing/timing-fixture.mp4) is pinned by SHA-256. Each run extracted the frames labelled 00:00:00.250 and 00:00:02.250. The first stripe descends and the second rises. The run requested a deliberately unavailable encoder, checked the exact failure and recovered once using libx264. The silent 320 × 180 storyboard holds each still for 24 frames. The replay checked the order and decoded every frame against its source, requiring mean absolute RGB channel error below eight on a 0–255 scale. Studio measured two seconds at the requested dimensions.

The signed-in upload, private review, simulated reviewer decision, signed-out refusal, separate owner publish and public media read used the real Worker handlers on fresh test bindings. The test compared review media, approval provenance and public bytes against the local hash. No production account, model, external publication or actual owner approval was involved. All 18 files shared SHA-256 `fb435dfd00c42173bbf019e32b20d46342f7f55cc919411ab3f10d0179020470`. An independent local render matched that hash and both shots were visually checked. This is a timing and access fixture, with no general judgement of art quality.

## Six runs per treatment

Each ordering ran once. Times cover extraction through final readback including the failed encode. Fixture setup, teardown and the separate regression suite are outside the comparison. The focused control represents Studio's existing risk-based instruction. Stage review is a deliberately stricter alternative.

| Treatment | Milliseconds in execution order | Median | External processes per run | Worker requests per run |
| --- | --- | ---: | ---: | ---: |
| Stage | 458, 427, 391, 419, 402, 422 | 420.5 | 10 | 8 |
| Focused | 345, 326, 358, 332, 333, 353 | 339 | 8 | 7 |
| Combined | 311, 294, 292, 306, 301, 299 | 300 | 7 | 7 |

Median recovery and render time fell from 252.5 to 213 ms between focused and combined. Upload through readback stayed at 4 ms. The additional probes per run were three, one and zero respectively. Each path kept one simulated review and one deliberate publication action. 48 focused regression tests passed. No unexpected failures, abandoned runs, owner corrections, privacy or permission violations, interruptions or unplanned retries. An exploratory block of 18 runs preceded the final block. The final version pins the input, preserves individual frame timing on decode and records phase times. Small samples do not support a reliable tail estimate.

## Instruction and tool audit

- **Keep** [AGENTS.md](../AGENTS.md) and the inherited project routing, product ownership, writing and local production boundaries. Studio has one tracked agent instruction file. No project Claude or Gemini instruction file was present. Impeccable 4.9.1 covers interface work. No UI edits in this experiment. Local studio production and editorial guidance applied. The creative mission requested concurrent owners. The repository itself does not require delegation, visible reasoning, fixed reviewer counts or motivational prompts.
- **Keep** the limits visible. Two active implementation units, a 120-second routine release clock and the larger research exception are explicit. The [release script](../scripts/deploy.mjs) builds from clean pushed main. The Rune workflow is separate. No silent runner approval was needed. This replay limits each local process to ten seconds and each output buffer to 16 MiB. Missing binaries or an unexpected encoder failure stop the run. No unbounded retry.
- **Keep** [generation admission](../src/lib/jobs.mjs), [provider error handling](../src/lib/providers.mjs), [render receipts](../src/lib/local-render-receipts.ts) and [review decisions](../src/lib/review-rooms.ts). An ambiguous provider response cannot use the local encoder retry rule. Budget checks, idempotency, source revisions, project grants and review hashes have different jobs. Retain ordered authorisation and release checks.
- **Keep** scoped [MCP actions](../src/mcp/tools.mjs). Generation estimates and client approval, publication authority and bounded downloads serve different permissions. General local media tools were tested only against a pinned fixture inside a temporary directory. They confer no Studio grant.
- **Remove from the proposed replay** the duplicate intermediate probes and private file read. They caught no additional error in this sample. No mandatory stage reviewer was found in Studio to remove.
- **N/A** to Claude prompt audits. No Claude executable in PATH or standard local install locations and no Claude Platform runner in this path. Codex performed the manual review. The experiment used the same deterministic non-model Worker and media tools in each arm. Model version, context limits, effort, tokens, reasoning budgets and model reviewer calls do not apply to the replay. No model requests or billable provider units, AUD 0 incremental provider spend. Authoring-session usage is outside the timing and unavailable here. No extrapolation to model performance.
- **Rollback** by omitting the optional replay or retaining the focused check. There is no production, configuration or deployment change to undo.
