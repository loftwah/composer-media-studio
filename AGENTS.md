# Agent instructions

## Portfolio design bar

Apply the [portfolio design direction](https://github.com/loftwah/app-composer/blob/main/docs/visual-direction.md#portfolio-design-bar) and [owner brief](https://github.com/loftwah/app-composer/issues/1422) to anything a user sees, reads or touches. Start from a sharp, modern, bright, playful direction. Use confident, vivid colour and make the first serious proposal bold enough to dial back. Compare several successful external products at the same task and inspect their real output. Treat current work as context, and keep the product’s own identity. The highest expressive option still has to meet readability, keyboard, privacy and task needs.

On the project and creation surfaces, give the actual work a strong focal point and keep the next action and editing tools easy to find. Verify the live creation and review paths with real media. [Local follow-through](https://github.com/loftwah/composer-media-studio/issues/183).

<!-- woodhouse-impeccable-required:start -->
## Required Impeccable design workflow

Meaningful UI/design work MUST use the actual current Impeccable skill without waiting for MP to name it. This includes web/admin/mobile interfaces, game menus/HUDs, typography, interaction, responsive layout, accessibility and visual assets. Backend-only work does not need a design campaign.

1. Resolve the skill actually loaded by this agent/harness, including project/global/plugin precedence. Read its SKILL.md and relevant playbook. A copied name, installed directory, detector pass or another project's receipt is not proof of use. Install/update missing or stale copies through the supported Impeccable installer/plugin route; do not fabricate a replacement skill. Preserve customisations and backups outside skill discovery. Inspect supported hooks and demonstrate they fire; record unsupported hooks or trust approval honestly.
2. Run the resolved skill launcher's context command once in this project's cwd, targeting the changed surface. Read PRODUCT.md, DESIGN.md, applicable surface briefs and this project's accepted visual references. Reconcile old context with current code and recorded MP intent; do not make MP repeat answers already recorded. Keep each product's identity. If the launcher fails, disclose it, read context directly and continue the upstream fallback without pretending the command ran.
3. Use the relevant playbook: shape/new-work for new surfaces; critique for design quality; audit for accessibility/responsiveness/implementation; then appropriate polish, adapt, harden, typeset, layout, clarify, optimise or other targeted refinement. Read the upstream craft floor before UI edits. Slash commands are agent workflows, not invented shell subcommands.
4. Inspect the rendered product and actual interactions at representative phone/desktop sizes. Include meaningful keyboard/focus, contrast, overflow, loading/empty/error and reduced-motion checks. Games additionally need gameplay/HUD/touch/state checks; a DOM detector cannot certify a canvas. Preserve explicit art/safety holds; do not redesign unrelated surfaces or manufacture edits for evidence.
5. Record the actual skill/version/path and harness, target/source, context and playbooks used, findings, resulting changes or justified no-change, rendered/interaction evidence and remaining limits in the existing project issue/PR/evidence. Reinspect the result. Fresh-session discovery must work without MP mentioning Impeccable.
6. Deliver code through this repository's authorised main and production path and verify changed live behaviour. Tooling-only integration, installation, discovery, design use, remediation and production verification are SEPARATE states. Never close portfolio coverage from one project's result or describe missing evidence as passed.

Installation/setup diagnostics and the portfolio coverage owner: https://github.com/loftwah/woodhouse-new/issues/160 . Current upstream: https://github.com/pbakaus/impeccable and https://impeccable.style/docs/ . Check published skill, CLI and engine versions separately; pin a supported combination, not whichever number looks highest.
<!-- woodhouse-impeccable-required:end -->

## UI SDK controls

For changes to an existing UI SDK control, start with the installed package’s `node_modules/@ui-sdk/react/docs/llms.txt` and component page. For custom behaviour, consult `core.md` and `rendering.md` beside it. Assemble’s shot trim is the first pilot. Keep the native time fields and Studio’s existing draft, validation and save handler. Measure the user benefit and bundle cost before adding the pinned beta to another surface. Runtime agent actions require their own reviewed Studio capability. [App Composer #617](https://github.com/loftwah/app-composer/issues/617)

## Task hygiene and quiet verification — reviewed 14 November 2026

- Make cleanup part of the task, including failure and cancellation. Track the exact resources this run creates and release them before finishing: browser tabs, contexts, automation sessions and test servers; scratch directories, test downloads, temporary logs and disposable build output. Close only resources owned by the run, not MP's or another agent's live work. Report any failed teardown with its exact path or session and next action.
- Run automated browser checks headlessly and without stealing desktop focus by default. Use a visible browser only when the actual inspection or MP's request requires it. Keep useful failure output and report failures; quiet testing does not mean hiding them.
- Once a task is delivered or intentionally abandoned, preserve any required source, unpushed changes, evidence and artwork under the project's existing rules, then remove its inactive task-owned worktree with Git and clean its disposable scratch sessions, traces and snapshots using the owning tool's supported cleanup. Do not purge shared conversation history, credentials, databases, other agents' work or an active session. Never leave a whole temporary checkout or dependency install as routine evidence.
- Routine work has one **120-second budget from the first relevant edit through verified production**, including focused checks, review, integration, build, upload, live verification and cleanup. Preserve the original clock across retries; record an overrun, its concrete bottleneck and next action, then continue safe resolution. Reuse valid evidence and preserve meaningful security, privacy, data integrity and release safeguards, explicit owner holds and applicable task-specific physical-acceptance requirements; do not invent a routine manual gate. Larger research or creative work is separately scoped; it does not add routine release prerequisites.

## Ambitious production outcomes

Apply the [shared ambition guidance](https://github.com/loftwah/app-composer/blob/main/docs/ambitious-outcomes.md) to the actual creator outcome. Use the original media, current saved plan, relevant owner decisions, real provider/job facts and delivered output. Supply the ordinary directing, visual, audio, editing and engineering work the production needs through actual tools. Keep the product's own identity and reuse its existing asset, job, budget and export owners.

For [#14](https://github.com/loftwah/composer-media-studio/issues/14), complete and inspect the authorised song-led film within the current product's supported scope. [#697](https://github.com/loftwah/composer-media-studio/issues/697) owns shot-specific context and real compiled inputs. Retain accepted takes, improve the weak part, reopen the same work and watch and listen to the complete exported result. Correct request construction or a valid MP4 does not establish artistic quality. Human feedback remains separate from model assessment.

Choose focused evidence for the actual changed behaviour and preserve existing publication/spending authority. Keep at most two implementation units; documentation-only changes finish on main with a diff/link/contract check. This guidance does not activate unrelated backlog, add a recurring process or require a new approval/benchmark gate. The local summary remains usable without fetching the shared reference.

## Preparing video assets

Follow [the video production guide](https://github.com/loftwah/app-composer/blob/main/docs/video-production.md#choose-the-tool-for-the-shot). Use local HyperFrames for timed graphics and Baku for Blender shots. Keep the HTML, assets and Blender source with the edit. Bring the rendered media into Studio through its existing import flow. Verify the cue timing, crop and audio in the exported cut.
