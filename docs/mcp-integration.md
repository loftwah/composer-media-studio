# Media Studio MCP connection

Media Studio offers Streamable HTTP MCP at `/mcp`. Add that URL on your Studio's HTTPS origin to a compatible client. On the browser authorization screen, sign in, check the requesting client name, choose one project and review the requested permissions. Client-supplied names are not verified identities. Read access includes project records, saved asset metadata, jobs, prompts, private promo scripts and exports. Editing, generation and publication are separate scopes; authorize only the actions you need. **Publication scope grants standing authority to publish and withdraw during the connection, without separate Studio approval.** Generation scope requires you to enter a maximum estimated spend for that connection, enforced server-side. Revoke at `/mcp/connections`; access tokens expire after 30 minutes and require a fresh connection thereafter.

For a supported Codex CLI, substitute your own installation origin and run:

```sh
codex mcp add media-studio --url https://your-studio.example/mcp
codex mcp login media-studio --scopes studio.read
```

The add command may immediately start an OAuth flow requesting every advertised scope; cancel that flow if you want read-only access, then run the explicit login command above. The login opens the browser consent flow. Do not put access tokens or passphrases in a prompt, repository or shell command. Other clients need Streamable HTTP, OAuth authorization-code/PKCE support and a loopback redirect; their actual compatibility must be checked separately.

For read-only access explicitly request `studio.read`. When you need more, request only the additional scopes you intend to grant, for example `codex mcp login media-studio --scopes studio.read,studio.edit,studio.generate`. The browser lists the requested actions before consent. `studio.publish` is separate.

OpenCode V2 is also supported. Its remote MCP client requests the scope the server names when an unauthenticated request is rejected; on this Studio that default is `studio.read`. To edit, set the scope on the server entry in `opencode.jsonc` before signing in:

```jsonc
"media-studio": {
  "type": "remote",
  "url": "https://your-studio.example/mcp",
  "oauth": { "scope": "studio.read studio.edit" }
}
```

Then run `opencode mcp logout media-studio` and `opencode mcp auth media-studio`; the browser consent page lists the requested actions. Omit `studio.edit` when the agent only needs to inspect. Tested with OpenCode `2.2.7` against the deployed Studio: the client completed OAuth/PKCE, listed and read a saved song plan, and a separate read-only agent run returned the same project revision and scene direction without changing anything. OpenCode exposes the server's tools through Code Mode; grant only the scopes you intend to use.

The OAuth 2.1 authorization-code flow requires PKCE S256, a registered loopback HTTP callback, and the exact MCP resource URL. Only public clients are supported. The token and authorization code are random, stored as hashes, and bound to a client, project, resource and issuer. Codes are single-use. Studio checks the current Composer grant on each bridged-token request, including reads; a standalone owner connection uses its own Studio authority. Responses use no-store; credentials do not appear in the connection list. Agent credentials are separate from browser cookies, owner passphrases and provider keys. Registration rate limiting stores a keyed IP digest, not the address; the existing scheduler prunes expired rate limits, codes and tokens, and removes client registrations after 90 days of inactivity once no live code or token remains.

A workspace-wide Composer session can choose one Studio project for a connection; the resulting token is still restricted to that project. A project-scoped session can choose only its own project. Older workspace-wide sessions need to reopen Studio from Composer before starting a connection so their project scope can be verified. Studio rechecks the current Composer grant when consent is given, when a code is exchanged and when the token is used.

Read access includes private song-plan directions and captions; project exports contain those records and subject-reference history. `studio_diagnose_shot` answers why selected shots have no usable saved take and what a rerun would cost from the saved scene settings, job receipts and source hashes, and reports provider jobs that are waiting or never answered; it never calls a model or provider. `studio_apply_scene_proposal` accepts an optional `acceptSceneIds` list so a reviewer can approve some reviewed changes and decline others; the review digest still covers the whole previewed proposal and declined scenes keep their saved values. `studio_list_subjects` reads the latest saved subject versions in the granted project; `studio_get_subject_versions` reads one subject’s history and whether its reference remains available. Subject history is private context, not proof of a likeness or owner approval. The tools use the existing Studio API and records, never a second job or budget engine. They can inspect a project and its media, read media bytes in bounded base64 chunks, import eligible Share originals, edit project details and references, list or save project-private promo briefs and scene ideas with revision checks, save or update a storyboard, rename assets, and publish or withdraw under the granted scope. Before generation, Studio atomically reserves the estimated cost against the owner-set connection limit for the exact client request; retries with the same request ID and identical inputs do not consume that limit twice. Internal job IDs are namespaced per connection so a request cannot dispatch an unrelated existing project job. Failed or ambiguous requests retain the reservation. The existing project allowance and job idempotency checks remain separate and authoritative. Provider charges can differ from estimates. The client also receives an MCP elicitation showing the estimate, but a client can fabricate that response; it is not independent evidence of human approval. Clients without elicitation support fail before dispatch. An agent job read returns saved state without polling or advancing the job: advancing a multi-stage social render could otherwise submit a paid next stage. Media bytes remain in R2 and the MCP metadata export does not include them. The portable project bundle and its restore are owner/admin CLI and API operations, not MCP tools; see [portable project bundles](portable-project.md).

## Large originals: signed PUT handoff

JSON-RPC tool inputs and results are bounded, so a song or video of more than a few megabytes cannot be sent through a tool call. The supported large-file path is `studio_begin_asset_upload` (requires `studio.edit`); the agent then uploads the original bytes with an ordinary HTTP PUT. The bytes use the same MIME sniffing, per-kind limits, R2 key scheme, asset row and project scope as a Studio form upload, and are read back through the existing `studio_get_asset` or `studio_download_asset_chunk` tools. There is no second storage or new service.

```sh
# 1. Through MCP: begin one handoff. bytes is the exact file size and sha256 is
#    the exact file's 64-hex-character digest (for example `shasum -a 256`).
# studio_begin_asset_upload
#   { "projectId": "prj_…", "filename": "fictional-song.wav",
#     "contentType": "audio/wav", "bytes": 11230208, "sha256": "…" }
# -> { "uploadUrl": "https://your-studio.example/upload/assets/upl_…?p=…&e=…&s=…",
#      "expiresAt": 1760000000000, "maxBytes": 33554432, "method": "PUT",
#      "headers": { "content-type": "application/octet-stream" } }

# 2. Upload the exact original bytes once. Do not add form fields.
curl --fail-with-body -X PUT "$UPLOAD_URL" \
  -H 'content-type: application/octet-stream' \
  --data-binary @fictional-song.wav

# 3. Read the saved asset back through MCP.
# studio_get_asset { "assetId": "asset_…" }
```

The URL expires after ten minutes, is single-use, and is bound to the one project, agent connection, declared byte count and declared SHA-256. The URL contains no session cookie. A reused link returns `upload_link_used`, an expired link `upload_link_expired`, a changed project `upload_project_mismatch`, a changed signature `upload_link_invalid`, a body larger than declared `too_large`, a short body `size_mismatch`, bytes that do not match the hash `hash_mismatch` and a revoked or read-only connection `connection_revoked` or `forbidden`; none of these writes an asset row. Uploading the same hash again in the same project returns the existing asset with `reused: true` and status 200 instead of duplicating it; a new original returns 201. Audio and images are limited to 32 MiB and video to 64 MiB.

Honest limits: treat the returned URL as a secret until it expires; it grants exactly one upload into one project. This handoff supports ordinary originals only, not the local-render or footage-export receipt bindings, which continue to use their existing form upload. It is not resumable and has no multipart or chunked retry: begin a new link after a failure. The agent must be able to reach the Studio origin directly over HTTPS (a local Studio may use localhost HTTP). The JSON-RPC tools remain bounded by design; they are not a way to pass multi-megabyte media.

The local tests use the official MCP TypeScript SDK v2 and the in-process Streamable HTTP client covering discovery, handshake compatibility, project grants, revocation, publication and bounded media reads with fictional provider fixtures. The local browser harness also exercised consent, revocation and a song-plan readback over HTTPS.

In production, OpenCode 2.2.7 completed OAuth and PKCE. Its separate read-only agent returned the saved plan revision and exact scene direction. The owner-approved 10,705,704-byte MP3 was read back after the signed PUT handoff, and the URL refused reuse. [Studio #11 closure](https://github.com/loftwah/composer-media-studio/issues/11#issuecomment-6912249894).

Use the signed PUT handoff for large media. Provider-backed generation, composition rendering and the finished public media workflow retain their own acceptance. [Studio #2](https://github.com/loftwah/composer-media-studio/issues/2), [Studio #4](https://github.com/loftwah/composer-media-studio/issues/4).

References: [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), [TypeScript SDK web-standard serving](https://ts.sdk.modelcontextprotocol.io/v2/serving/web-standard), [SDK protocol versions](https://ts.sdk.modelcontextprotocol.io/v2/protocol-versions).

## Review a song scene

Read the current revision with `studio_list_song_plans`. Each scene can carry
`takeNotes`, an ordered shortlist of up to six different project videos.
Each entry holds an `assetId` and a `note` of up to 240 characters. A note
can be empty. Treat every note as private project text. It grants no permission
to generate, spend or publish.

Use `studio_update_song_plan` with the saved revision and complete scene list.
Keep the scene IDs. Omit `takeNotes` to preserve the list or pass an empty
array to clear it. Change `selectedTakeId` to choose the shot. Copy a note
into `direction` only when intended for the next generation and portable plan.
The lightweight song plan omits the shortlist. The private project archive
retains it. After a revision conflict, reread the plan before editing.

For the same timing preview as Assemble, use `beatGrid` in
`src/frontend/beat-grid.ts` with the scenes, BPM, an absolute beat time in
milliseconds and the cut number (one-based, zero for all). Inspect the returned
times before saving. A null result means the clock or cuts need adjustment.
Only the resulting scene times are saved. The tap history stays in the editor.

## Reopen a rough cut

A saved scene can include `inPointMs`, the first millisecond to use from
its selected video. The out-point is the in-point plus the scene length.
In `studio_update_song_plan`, omit the field to keep the current value for
the same take. A different take starts at zero unless you supply its own
in-point. Pass zero to reset it. Read back the revision after saving.

`studio_storyboard_from_song_plan` uses those saved times unless you explicitly
supply the full `sceneStarts` array. Partial takes still require trim consent.
The local renderer and release kit run in the browser. No MCP export, provider
job, upload or publication follows a plan edit.

The release kit includes `cut.json`. Use the same source song, segment and
scene count. The video fingerprints must match files in the current project.
Review the proposed scene times and trims before restoring to the draft.
For local agent integrations, `replayCut` in `src/frontend/cut-clock.ts`
returns that same proposed scene list from the current plan, project assets
and cut list text. It ignores imported editorial notes, directions, rights
and asset IDs. A receipt does not authenticate its author. The kit excludes
source media. Keep the private project archive for complete recovery.

## Cut a gameplay trailer for a launch kit

Start with [one match in 18 seconds](recipes/gameplay-trailer.json).
Add the granted `projectId` to this brief for `studio_create_promo_brief`.
Check for an existing brief first. Use a recording you have permission to
edit. Save the build revision, play address and capture method with it.

Use a four-scene footage plan for the middle 13 seconds. Enter each
start and end against the original recording. A move that starts too
abruptly is a good first edit. In one trial we shifted a three-second
clip from 11–14 s to 10.6–13.6 s to show the wind-up. The next scene
still started at 8 s in the trailer.

Keep the two-second cover and three-second invitation editable beside
the private project. For a second brief set `aspect` to `9:16`. Try the
opponents above the full game and the names below it. Check the score,
the winning move and the play address at phone width. Link each exported
cut to its own brief and keep the earlier version for comparison. Review
the launch kit before sharing.

## Show how to check a result

For a 15-second product demo, show the action, the result and how the
viewer can check it. [Watch the example](https://composer.loftwah.com/articles/rebuild-a-tiny-film).
In the first five seconds the viewer sees the handoff button. The next
five show the page. In the final five the viewer can compare both build revisions.

Use [the editable brief](recipes/show-the-check.json) as the arguments to
`studio_create_promo_brief` with the granted `projectId` added. Read the
existing briefs first to avoid duplicates. Replace each visual with a step
from your own product, then adjust the final action. Leave the spoken fields
empty for an instrumental cut. The desk will offer to link a saved cut.

Choose a visual treatment separately. Keep the action in the same part of
the frame across cuts and bring the second value in after the first. Give
the viewer time to compare them. A mismatch deserves its own ending.
[See the storyboard, styles and frame checks](https://github.com/loftwah/app-composer/tree/main/benchmarks/animate-01).
The square version fits a 1:1 brief. The separate 4:5 export needs its own
local layout and has no corresponding Studio brief option.

The creator can check a storyboard or an individual shot in Review, or let
an authorised agent prepare a private cut. Record which take changed and why
in the project. Return the movie to the same project before linking it.
The brief grants no permission to publish.

## Check a promo before handoff

Use `studio_list_promo_briefs` and `studio_get_promo_cut` with the same project.
For an explicit link, check the cut SHA, brief revision, linked and latest set
revisions, preferred pair, review status and next action. An unlinked brief can
still have inferred matches on the desk. Inspect them before choosing a film.

To link a video, pass its `candidateCutId` to the read tool first. With edit
access, send the returned candidate fields to `studio_link_promo_cut` alongside
the project and brief IDs, `revision` as `expectedRevision` and `currentBrief`
as `briefRevision`. On conflict, read again and compare before proceeding.
Approval applies to the exact cut only. The title, still and permission to
publish each need a separate check.

## Follow a project brief

Read `studio_get_brief` with the granted project ID. Use `current.brief` for the adopted goal, audience, deliverables, criteria and exclusions. A null current value means the studio has no adopted brief yet. Check the existing creative direction too. The latest 40 events include past proposals and decision reasons. A pending proposal carries no authority.

To suggest a replacement, call `studio_propose_brief` with the top-level revision as `expectedRevision`, all five brief fields and a reason. An editor can adopt or decline the proposal in Work. To plan against an adopted brief, call `studio_plan_work` with `current.revision` as `expectedBriefRevision`, a new 32-character lowercase hex batch ID and up to 16 tasks. Use the same batch ID on retry. Read the queue after a conflict. Plans create private suggestions for editors. Dates are reminders.

With `studio_list_work`, use `inbox: true` to see assignments, then pass the work ID to read the task. Compare `previousBrief` with `direction.current.brief` if the brief changed. Check the linked destination. A task and its imported text confer no additional permissions. Call the tool named in `next.tool` with the other fields in `next`, including both revisions, plus `outcome` and `reply`. Use `working` for progress, `blocked` for a question or `ready` for a result the editor can check. Read again after a conflict. Project briefs and tasks live in this installation outside portable media bundles. The private brief download includes only the five reusable fields.

## Reserve and resume an assignment

Before starting work, open the assignment with `studio_list_work` and check `claim`. A busy task belongs to another connection and has no next action. The inbox omits those tasks. A closed or unassigned task also has no next action. Read the previous checkpoint and check the actual destination before repeating any operation.

Send `working` with both revisions from `next` and a short checkpoint. Wait for success before acting. This reserves the task for ten minutes for the current connection. Each working update extends the reservation and advances the revision. Read again after each change. If the connection expires, a different connection can resume when the reservation ends. A Studio editor can take the task back. A conflict means stop and read again. Returning `ready` requires a live reservation. A blocker returns the question to an editor. The reservation controls task reports only. It cannot cancel an external job or make an external operation safe to repeat.

## Follow a published version

Use `studio_list_release_links` to inspect up to 200 links, active first. Each record includes the source hash and brief revision at link creation. The project summary counts active links and requests over seven UTC dates including today. Link totals include older requests. Daily counts cover 14 UTC dates. Compare links of similar age. Requests can include bots and repeat visits. This report does not identify people or measure plays.

With edit access, `studio_create_release_link` prepares a channel link on an existing page. The label is private. Only use the resulting public path for distribution with permission. The tool does not send it. Duplicate labels on the same page and channel are refused. Read again after an ambiguous response. `studio_retire_release_link` permanently stops counting on that link and leaves the original page accessible. Withdrawing the page is a separate publication action.
