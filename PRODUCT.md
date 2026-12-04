# Media Studio product context

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Creators working on Woodhouse projects and other owners of an independent
Studio need to collect existing artwork, create and edit media, assemble clips,
review results, and deliberately publish or reuse finished work. An agent may
assist within a project-scoped grant chosen by the owner.

## Product Purpose

Make useful, product-ready image, video and sound work from an owner's source
material, and make the creative process and evidence understandable. The owner
explicitly wants the Studio used on Woodhouse projects, with real work and
recordings suitable for the sites and sharing. A mockup or passing build alone
is not evidence of those outcomes.

## Positioning

Studio owns its project metadata and media independently of App Composer and
uses explicit provider integrations. Saved assets retain source and lineage;
generation, editing, assembly and publication are distinct operations.

## Operating Context

A creator can enter from App Composer or operate the independent Studio. Work is
organised by project; originals and generation results remain in the library.
Provider jobs can be asynchronous or fail, and the interface must make the
actual state, available recovery and estimated cost clear. Work must be usable
at phone and desktop sizes and through keyboard navigation.

## Capabilities and Constraints

Preserve existing projects, originals, jobs, published URLs, attribution and
useful features. No publication should happen accidentally. Do not present a
provider estimate as an invoice, a mocked test as a paid generation, or a
partial integration as complete. Follow the project's current README and the
scoped MCP guide for implemented behaviour and access boundaries.

## Brand Commitments

The product is Media Studio, an independent application in the App Composer
family. Keep first-party artwork and source provenance. The owner has explicitly
rejected the earlier janky navigation, colour contrast and general Studio UI;
current pixels are implementation evidence, not blanket design approval.

## Evidence on Hand

The README describes the current architecture and capabilities. Existing public
Studio portfolio items and project-owned assets are real examples; their
individual publication and provenance records are the source of truth. Do not
invent usage, performance, customer or provider-success claims.

## Product Principles

- Preserve and build on the owner's existing work.
- Make the next creative action, cost and outcome clear.
- Support deliberate ownership, sharing and access boundaries.
- Show real work and its evidence in the places it is useful.
- Fix the functioning experience, not just its presentation.

## From source media to one finished production

A creator should be able to reopen a saved cut, see what needs work, change the right shot or cue, and return to the new render and its review. Studio owns asset lineage, the editable source, timebase, room and job state. Composer owns discovery and distribution handoff. The same saved objects and permissions serve the Studio UI and scoped MCP. [Studio #2](https://github.com/loftwah/composer-media-studio/issues/2) · [Composer #457](https://github.com/loftwah/app-composer/issues/457) · [Production epic #499](https://github.com/loftwah/app-composer/issues/499)

| Workflow | Where UI SDK fits |
| --- | --- |
| Plan and direct shots | Use existing fields and saved shot context. Consider a searchable selection control when choosing among many approved assets or takes becomes a real obstacle. Studio keeps the selected source IDs and provider request. [Shot direction #697](https://github.com/loftwah/composer-media-studio/issues/697) |
| Assemble and time a cut | The shipped two-handle trim is the reference. Try the next advanced control on one saved sequence, such as a keyboard- and touch-operable cut boundary or cue selection with preview before applying the change. Compare it with the existing timing fields and audition on the same cut. Keep frame or beat calculations in the current editor. [Trim #735](https://github.com/loftwah/composer-media-studio/pull/735) · [Editorial timing #730](https://github.com/loftwah/composer-media-studio/issues/730) · [Motion Lab #150](https://github.com/loftwah/composer-media-studio/issues/150) |
| Review and fix a specific moment | Keep native playback, time fields and feedback on the private review page. In the signed-in editor, consider SDK focus and selection for a list or canvas overlay of real editable targets. Link a note to the exact output and, when known, the source scene or layer. Approval stays with the pinned output. [Precise feedback #482](https://github.com/loftwah/composer-media-studio/issues/482) · [Scoped review #487](https://github.com/loftwah/composer-media-studio/issues/487) |
| Package and hand off | Keep the existing project desk, title/thumbnail comparison, links and forms. Derive readiness from the saved cut, review and chosen package. Keep generation, approval and publication in their existing handlers. [Production desk #489](https://github.com/loftwah/composer-media-studio/issues/489) · [Packaging #488](https://github.com/loftwah/composer-media-studio/issues/488) · [Creator outcomes #445](https://github.com/loftwah/composer-media-studio/issues/445) |

The next SDK comparison should use one actual cut boundary under #730. Keep exact entry, check that preview and commit are distinct, and reopen the saved revision with the same cut. Compare keyboard and touch completion and the lazy bundle cost. Keep the UI's selection local until the existing edit handler accepts it. Runtime agent control is a separate capability using app-owned permissions. [SDK behaviour and reuse #617](https://github.com/loftwah/app-composer/issues/617) · [Benchmark #601](https://github.com/loftwah/app-composer/issues/601)
