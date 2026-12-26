# Prepare a private music release

Open **Assemble → Music releases** in a Studio project. Save a song plan first. Choose the tracks in running order, enter the artist and edition, and check the selected masters by listening to each one. When two recordings represent the same work, use the original plan as their song credit source. Use a new release for another edition. Neither choice copies the audio.

**Compare an existing LoftwahFM track** reads a local ID3 JSON sidecar. It shows the title, artist, album and year for reference. The file stays in the tab. It cannot supply rights or replace the saved master.

## What travels

A private `studio.release/1` record links four existing concepts.

| Value | Authority |
| --- | --- |
| Song | The project’s `song_plans` row at `workId` and `workRevision` supplies the identity of the work. Its captions and treatment stay in Studio. |
| Recording | The selected `planId` and revision bind the original audio asset, SHA-256, MIME type, source category and measured duration when available. The same file can appear on another release. |
| Release | Project, release ID, monotonically increasing revision, edition, artist credit, title, type and optional cover ID and hash. |
| Release track | The position within that release revision, display title, chosen recording and song credit source. Plans can come from different sources. An origin label says nothing about ownership. |

Studio keeps up to 16 tracks per release and shows the 50 latest releases and 20 latest revisions. A link from EmDash opens the latest saved release and warns if its revision changed. The private file is a snapshot. Recheck the live record before handing it to anyone.

An agent with edit access can propose a running order with a reason. Read connections can inspect the selection. A project editor can decline it. Approval for a private handoff requires edit and publish access and an explicit confirmation of rights. An edit or restoration becomes a new draft. Withdrawal removes handoff permission in Studio. It cannot recall a downloaded file. Existing public works and their withdrawal controls are independent. No release action posts to LoftwahFM or Share.

Before handoff Studio checks the pinned song plan revisions, asset hashes and object sizes. A missing recording, changed source or unavailable store prevents readiness. A size check alone cannot establish that the audio plays. Review the actual recordings and cover. If a request is interrupted, refresh the list and check the saved revision before resuming.

The current FM album files use a slug, title, artist, cover, release date and ordered tracks with a display title and filename. Keep the recording hash alongside each selected file during review. Check the final filenames, credits, release date, visibility and licences in the existing FM release process. Share has its own permission and publication steps.

Migration 0034 adds an empty revision table. Earlier projects, assets, plans and published files remain in place. Rolling back the Worker leaves the table for a later upgrade. A portable project import has different project and asset IDs. This version requires a new selection in that project and carries no approval across the boundary.
