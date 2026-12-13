# From a saved song plan to three playable cuts

Codex used project Impeccable 4.9.1 in `.agents/skills/impeccable` for
`src/frontend/song-plans.tsx`, continuing the same launcher session as the
take comparison. Product and design context, critique, audit, polish and the
craft floor informed the playback stage, timing controls and mobile layout.
Hook execution and upstream version parity remain unverified.

The previous edit required a separate storyboard and mix to hear the song
against the selected shots. The rough cut now follows the source song,
shows a reference when footage is missing and keeps trim choices on the plan.
The storyboard remains available for mixing. Source clips retain their
existing duration limits. Analysis measures rapid volume rises, which can
include speech and noise. Review the suggested boundaries by ear.

Headless Chrome used the built application, local Worker, test storage and
existing App Composer media at 390 and 1366 CSS pixels with reduced motion.
The checks exercised matching, audition across a boundary, waveform analysis,
keyboard trim, undo, redo, save, reload, cancellation, kit export and cut list
recovery. Inspection caught empty video thumbnails and duplicate aspect ratios.
A drawable frame check and separate output formats resolved them.

The Tidal Ledger example used the two existing motion assets and four seconds
of the tide loop soundtrack with edge fades. The editor suggested a cut at
2.2 seconds. The kit contained three four-second MP4s with audio, three opening
frames and a cut list. Reopening that list on a matching plan restored the
proposed timing and allowed undo. A separate eight-second test used captions
and a single-scene social excerpt. The browser wrote WebVTT relative to each
output. AAC padding extended the audio stream by less than 40 ms.

These are local production tests. No rights transfer, public campaign,
physical phone acceptance, hosted agent grant or model quality claim follows.
