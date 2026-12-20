# Deployment and ownership

## Production identity

| Item | Value |
| --- | --- |
| Worker | `composer-media-studio` |
| Account | Loftwah `1003dc1d93af0ebea56b2f1252f89627` |
| Public origin | https://media.loftwah.com |
| D1 | `media-studio` (`c3451e4b-48b7-44cd-bf0e-7d953f763df2`) |
| R2 | `media-studio` bound as `MEDIA` |
| Workers AI | binding `AI` |
| Images | binding `IMAGES`, fits reference images for Darkroom |
| Darkroom | Durable Object `ctx.exports.MediaOperationDO` (original SQLite migration `v1`) and R2 binding `APP_ARTIFACTS`, the same `media-studio` bucket |
| Cron | `* * * * *` for job reconciliation |
| Runtime secrets | `OWNER_PASSPHRASE`, `SESSION_SECRET`, `FAL_KEY` |
| Optional public destinations | `PUBLIC_BUILD_URL`, `PUBLIC_STORY_URL`, `LAUNCH_KIT_URL` |
| Source | https://github.com/loftwah/composer-media-studio |

Secrets live only on the Worker and in the owner's ignored local file. The
repository contains no credential, session cookie or provider key.

## First provision

Only create resources for a new installation. Set the installation's own account, Worker, domain, bucket and database names in `wrangler.jsonc` first. Check the active account with `pnpm --dir cloudflare exec cf auth whoami`. Supply the new installation's names below.

```sh
pnpm --dir cloudflare exec cf d1 create --name "$DATABASE" --mode production
pnpm --dir cloudflare exec cf r2 buckets create --name "$BUCKET" --mode production
```

Record the returned D1 ID in the inventory. Both R2 bindings use the same bucket. Install the Worker secrets from the table above in the installation's Cloudflare dashboard before enabling sign-in. Omit `FAL_KEY` if you don't need video generation. Use `pnpm run deploy --migrate` for the initial schema.

## Release and recovery

`cloudflare/cloudflare.config.ts` reads the same inventory as the isolated browser fixtures. The latter still need Wrangler's custom local fixture config. Vite writes the browser assets to `public/creative`. The separate Worker package pins cf 1.2.0 and the compatible Wrangler bundler to prevent frontend framework detection from replacing the Worker build. Run `pnpm check:cloudflare` to check both configs. Use `pnpm build` and then `pnpm --dir cloudflare exec cf deploy --mode production --prebuilt --no-provision --dry-run` for a rehearsal.

Only `pnpm migrate:local` selects local D1. It shares `.wrangler/state` with `pnpm dev`. Both migration commands specify the database ID and the root `migrations` folder. The remote command applies changes immediately. Use it only via the reviewed release with `--migrate`.

Before upload, record the live revision and active version from `/build.json` and `pnpm --dir cloudflare exec cf workers deployments list --worker composer-media-studio --mode production --per-page 1`. For a previous single-version deployment, first check schema compatibility and rehearse recovery with the recorded **version** ID.

```sh
pnpm --dir cloudflare exec cf workers deployments create --mode production \
  --worker composer-media-studio --strategy percentage \
  --versions "[{\"version_id\":\"$PREVIOUS_VERSION\",\"percentage\":100}]" --dry-run
```

Only remove `--dry-run` for an authorised rollback. Verify the previous revision at both endpoints and compare the Durable Object namespace ID with the pre-release record. Traffic rollback leaves D1, R2 and SQLite state in place. Never recreate the class to recover a deployment.

`pnpm run deploy` refuses a dirty tree or unpushed `main`, runs the focused checks
once, deploys with the commit baked in, then reads `/healthz` and `/build.json`
and fails if the live revision is not the released commit.

After upload, both endpoints can briefly serve the previous revision. The
guard makes up to 12 read attempts five seconds apart, with a three-second
timeout per request. It returns on the first exact match from both endpoints
and exits nonzero if the window expires.

The routine budget is **120 seconds from the first relevant edit through the
affected live workflow and its cleanup**. Carry that first-edit time across retries and handoffs.
While implementing, run the focused checks needed for the change. Review the
diff while those checks run when possible. The guard already runs `pnpm check`
and builds the approved source once, so leave those steps to it.

The guard measures from before `pnpm check` to exact live revision identity. It
writes a redacted `release-timing/v1` receipt under ignored `.release/timing/`.
**Exactly 120,000 ms is a timing breach.** Keep the safe upload and live
check running. The timer creates or updates one open GitHub issue labelled
`delivery-sla`, fingerprinted by repository, release path and slowest stage.
Matching breaches comment on the same issue; a different bottleneck opens a
separate one. A failed GitHub write leaves a redacted event in
`.release/timing/pending/` for the next run. Run the operational checks with:

```sh
pnpm release:watchdog --check-stuck
pnpm release:watchdog --retry-pending
```

A passing release adds recovery evidence but never closes the breach issue
automatically. Receipts contain no credentials, signed URLs or private media.

An alert that still cannot be filed keeps `pnpm release:watchdog --retry-pending`
failing with exit 2 and the number of queued events; it is never reported as a
clean retry. An alert that arrived through the queue keeps its breach identity, so
a later compliant release adds recovery evidence to the same issue.

### Record the first edit and the affected live workflow

Record the UTC instant of the first relevant edit. The guard accepts whole
seconds or three fractional digits and stores JavaScript `toISOString()` format.

```sh
STUDIO_FIRST_EDIT_AT=2026-11-17T01:23:45.000Z pnpm deploy
```

Once the exact live source matches, the private receipt keeps the timestamp,
`firstEditToGuardMs`, and `firstEditToLiveIdentityMs`. The latter combines the
UTC gap before the guard with the monotonic guard interval. The CLI reports
the two measurements separately. Missing, invalid or future timestamps leave
the first-edit timing unmeasured. GitHub receives the derived durations, while
the raw first-edit timestamp stays in the private receipt.

If the first-edit to exact-live span reaches 120 seconds with a fast guard,
the existing deduplicated alert records it. Only a measured span under 120
seconds can produce automated timing recovery for that alert. Then run the
affected live workflow, finish its cleanup, and record those times and the
actual source in the existing PR or incident. At an overrun, record the
slow stage and next action there while continuing the safe release. Timing
alerts never abort uploads or substitute for the affected live check.

## Darkroom

Studio Print, Film, Quick and Detail use the exact npm release
`@fungi.computer/darkroom@0.10.0`. Run `pnpm run deploy --migrate` for the first
deployment to apply the additive D1 erasure queue and the Worker’s `v1`
SQLite Durable Object migration. Do not reset either store. Keep `MEDIA` and
`APP_ARTIFACTS` bound to the **same private bucket**. Darkroom writes one
immutable provider original under `media-output/`; Studio indexes that same
file. The decorated destination payload with the private prompt is discarded.
Signed or otherwise unverified originals remain downloadable only in Studio.

Studio keeps the authorization, budget, publication and deletion records.
Reconcile and Retry saving only read or finish the existing operation; they
never call Workers AI. If paid execution cannot be established and no original
was retained, the reservation remains for reconciliation. Deletion blocks
access first and retries storage erasure from the existing cron.

`IMAGES` fits Detail references. Cloudflare bills transformations separately
from model calls and [documents a Free plan allowance](https://developers.cloudflare.com/images/pricing/).
Durable Object requests/storage and R2 count against their respective service
limits. Check the target account before enabling more usage. Draft uses the
Darkroom multipart adapter for FLUX.2 Klein 9B; edits, video and audio remain on
fal.ai.

The lockfile pins the three newly published packages. Remove the exact
temporary release-age exceptions after the date in `pnpm-workspace.yaml`.

## Optional public destinations

A published page can offer an owner-configured next step. All three variables
are optional and independent installations may omit every one; the page still
shows its media, download and a secondary **Owner sign-in** link.

| Variable | Destination |
| --- | --- |
| `PUBLIC_BUILD_URL` | **Build your own Media Studio** |
| `PUBLIC_STORY_URL` | **See how this was made** |
| `LAUNCH_KIT_URL` | **Open Launch Kit** in the owner's media detail view |

Set them as ordinary Worker variables, not secrets. Only plain HTTPS URLs
without credentials are accepted; an invalid value is ignored rather than
rendered. No destination is fetched at runtime and no link creates a Composer,
Launch Kit or provider dependency.

## Agent handoff from Composer

Init exports the pinned source, the studio defaults and the creative direction.
The agent creates an owner-controlled repository from that pin, replaces the
operator's account, Worker name, route and storage identifiers with the owner's,
creates the D1/R2 resources and AI/Images bindings, applies the complete D1 migration set, sets
the owner passphrase and session secret, and deploys through the guarded command.
The owner is asked only for the passphrase/session values (and, if they choose
video, a funded fal key). Composer never receives those values.

## Update path

1. Change and review the studio source.
2. Push the reviewed `main`.
3. Run `pnpm run deploy` in the studio repository.
4. Promote the new commit and manifest digest in Composer's
   `config/media-studio-standalone.json` and re-export affected specifications.
5. Keep the previous commit recorded for code rollback. Media and metadata
   restore remain separate operations.

## Data and recovery

- Deleting media is a tombstone plus R2 byte deletion. Publications using it are
  withdrawn. A late provider result cannot recreate the asset.
- A failed save keeps the exact provider bytes under the generation record and
  offers "Retry saving". Retrying does not call the model again.
- The monthly allowance is one atomic D1 update per project and month. Unknown
  outcomes keep their reservation until reconciled.
- The metadata project export contains metadata, prompts, lineage, costs and
  publications; media downloads are separate. It is not an R2 backup or a
  restore. The portable project bundle and owner CLI add live media bytes and a
  fresh-installation restore; see [portable project bundles](portable-project.md).
  The hosted restore used fresh D1 and R2 resources in the same Cloudflare account.
  The target API and Wrangler read back matching bytes. A separate owner's account
  and the hosted browser restore remain open. [Hosted restore receipt](https://github.com/loftwah/composer-media-studio/issues/157#issuecomment-6908133526), [independent owner acceptance](https://github.com/loftwah/composer-media-studio/issues/2).

## Studio migration record

[Studio #789](https://github.com/loftwah/composer-media-studio/issues/789) is part of the [portfolio rollout](https://github.com/loftwah/app-composer/issues/2288). The authorised main release moved from [7709d6e](https://github.com/loftwah/composer-media-studio/commit/7709d6ecb0afefe6e36cc77013bbfc1a7e324735) to [1a6aa15](https://github.com/loftwah/composer-media-studio/commit/1a6aa15fe101487ea17380219e0a6dcfaa7fad60). Both live endpoints returned the latter revision. Cloudflare reported deployment `a775353d-6fc3-467b-be00-084447212571` with version `7ffab4dd-f276-4179-865f-1504b6ed91a9` at 100%. The recovery dry run targeted the prior 100% version `c4e2ff37-8ea5-45ea-b374-42e8be2d3622`. Production traffic stayed on the new release.

The cf 1.1.0 dry run proposed changing the config, package and lockfile. The branch migration also updated ignored paths. Both exited with the required manual D1 folder follow-up and an advisory to use the local class export. Vite alone emitted only the frontend. The separate Worker build resolved this and preserved Worker-first static routing.

All 33 SQL migrations ran locally. Across a restart from Wrangler to cf, the same fictional SQLite operation retained its ID and admission while a second operation remained over budget. A retained original recovered without a second dispatch. All 1,218 tests passed. Production kept its namespace ID, v1 migration tag, D1 ID, both R2 aliases, four secret bindings, compatibility flags, custom domain and minute schedule. Signed-out gallery, audio trim and script requests returned 200. Private projects returned 401. These checks required no paid job or production data migration.

The release guard took 38.2 seconds. First edit to verification took 479.6 seconds including migration and storage rehearsal. Preserve the rehearsal evidence and measure the next routine release separately under [#802](https://github.com/loftwah/composer-media-studio/issues/802).
