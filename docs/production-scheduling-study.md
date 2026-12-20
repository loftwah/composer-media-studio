# When one creator submits eight jobs before the next submits two

[Studio #702](https://github.com/loftwah/composer-media-studio/issues/702) · [YUZU-01](https://github.com/loftwah/app-composer/issues/1394) · 20 December 2026

**Adapt the scheduling idea for future batch work. Keep individual Studio submissions as they are.** Alternating turns helped a second creator reach both endpoints sooner than a single line per endpoint. It did nothing to improve throughput over that line. This study gives us no reason to delay a single request or buy more capacity.

Run the optional [experiment](../scripts/production-scheduling-study.mjs) from the repository root with the installed test dependencies.

```sh
node --import ./tests/support/workers-runtime.mjs --test scripts/production-scheduling-study.mjs tests/{atomic-admission,dispatch-lifetime,darkroom,song-plans,song-storyboard}.test.mjs
```

## What changed

Two fictional creators share one test project. The first submits four pairs of still and music requests, the second submits one pair. Each policy starts from a fresh SQLite database with the Studio migrations and a fresh bucket stand-in. The real admission, reservation and dispatch functions run under the Worker test hook. The fake still endpoint accepts one call per turn and loses excess replies. The music endpoint returns 429 on the first request with a two-unit delay and admits at most one request per turn thereafter. An independent CPU slot hashes one fixture per turn for three turns. A turn measures order, with no relationship to real provider latency.

| Policy | Saved stills | Music submissions acknowledged | Failed | Uncertain | Second creator's still / music turn | Last start |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| Current immediate dispatch, simultaneous calls | 1 | 0 | 5 | 4 | 0 / 0, both unsuccessful | 0 |
| One per lane, arrival order | 5 | 4 | 1 | 0 | 4 / 5 | 5 |
| One per lane, alternating creators | 5 | 4 | 1 | 0 | 1 / 2 | 5 |

The capped paths wait before admission. When the first music request fails, its simulated Retry-After stops new music requests for the next turn while images and CPU preparation proceed. The transport fixture supplies that delay directly. Studio classifies the provider error but does not currently pass the header through. Neither variant retries that failed job. An accepted music request still needs polling and media verification. No finished song is claimed.

## What can survive a restart

The study drops transient production state and reconnects using the same database and bucket stand-ins. A changed song plan or changed digest pauses the projection. Missing selections identify the next take. A complete selection waits for an explicit resume. Only a matching storyboard origin, revision, song hash and ordered shot selection count as a completed storyboard. A missing take fails the check. The exercise preserves fixture bytes and the original selections. It tests reconstruction across Worker instances in the harness, without a deployed process restart.

A paused run stops dispatching new work. A submitting job drains until the reply is known. An unsent job can still be cancelled separately. A duplicate dispatch against a live lease and another after a simulated lost connection yielded one provider call. Advancing the stale lease after the 120-second window left the reservation held for reconciliation. The accompanying tests cover exhausted allowances, concurrent admissions, cancellation races, stale revisions and recovery of retained output without regenerating it. All 39 checks passed together.

## Transfer from YUZU

Reviewed [scheduler](https://github.com/animede/h3-creator-studio/blob/8acddfd221d60328f1ff8a7bc01846b7557c3d6a/studio/scheduler.py#L475), [jobs](https://github.com/animede/h3-creator-studio/blob/8acddfd221d60328f1ff8a7bc01846b7557c3d6a/studio/jobs.py#L227), [director](https://github.com/animede/h3-creator-studio/blob/8acddfd221d60328f1ff8a7bc01846b7557c3d6a/studio/mv.py#L233) and [ledger](https://github.com/animede/h3-creator-studio/blob/8acddfd221d60328f1ff8a7bc01846b7557c3d6a/studio/ledger.py). No upstream implementation, media or model was imported.

- Adapt capacity planning and wait reasons to account limits, then modality. This experiment uses one modality per provider. A shared account cap must cover all its modalities before a live pilot.
- Keep the independent CPU slot. Decline local engine residency, memory eviction, hardware probes and engine retries. A lost provider reply may represent billable work.
- Keep Studio's [job ledger](../src/lib/jobs.mjs), [song revision](../src/lib/song-plans.ts) and retained objects. Derive the next action from saved records. The study introduces no live queue, schema or alternate authority.
- Defer deployment until actual bursts warrant a durable shared limiter. The alternating policy is scoped to two creators. More participants would need a full rotation, authenticated ownership, durable backoff and a final revision check at dispatch.

## Limits and money

[Workers AI](https://developers.cloudflare.com/workers-ai/platform/limits/) lists 720 text-to-image requests per minute by default. [fal](https://fal.ai/docs/documentation/model-apis/faq) describes account concurrency starting at two with excess work queued. The test deliberately stresses stricter assumptions. It cannot establish this account's limits. The [Studio catalogue](../src/lib/provider-catalogue.ts) estimates 700 microdollars for Studio Quick and 15,000 per second for Studio Score. The ten requests represent an estimated 753,500 microdollars before failures. These are local estimates only.

No inference spend was authorised. Provider cost for this run was zero. Actual queue latency, cost per accepted second, rework, duplicate billing, creative acceptance and real throughput remain unmeasured. No model, Gateway, GPU or additional infrastructure was provisioned.
