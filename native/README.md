# Media Studio native desktop preview

This is the local Rune desktop preview. Its connection check reads only the public OAuth discovery document of an owner-supplied HTTPS Studio origin. It sends no credentials, follows no redirects, caps metadata at 16 KiB and times out after eight seconds. It checks that authorization, token and registration endpoints stay on the chosen origin and advertise the Studio read scope and public-client S256 flow. Metadata matching is not proof of server trust or a successful sign-in.

```sh
cd native
cargo test --locked
cargo run --locked
cargo run --locked -- --check-origin https://your-studio.example
```

Rune is pinned to `ea6ddf8f2c3cd476a3797caad7d77cbe04641d9c`, the revision used by Liferaft, with its required consumer patches. Rust is pinned in `rust-toolchain.toml`. The lockfile records the exact dependency graph. Rune is MIT licensed; dependency notices must be gathered before any package release.

### Test the review controls

Run `cargo test --locked ui_states` from `native`. To reproduce the reduced motion
check alone at the smallest window size, run
`cargo test --locked ui_states::minimum_window::audio`. It clicks Waveform while
motion is reduced and checks that Level is still selected when motion returns.

The [headless tests](src/ui_states.rs) drive the real view and poll loop at two
window sizes. They supply connection, file check and export replies through local
channels. The Mac workflow runs them before the remaining Rust tests. Keep the
[local WAV check](#inspect-a-local-wav) and [clip check](#save-a-local-clip-on-macos)
for playback, file dialogs and the actual output file.

### Build and open the local Mac preview

From a clean Studio checkout on Apple silicon, use the pinned Rust toolchain
and Python 3. Give the packager an existing folder for the ZIP.

```sh
mise exec rust@1.99.1 -- python3 native/package-macos.py /absolute/path/to/output
```

Extract the ZIP into a new folder and open **Rune Review.app**. The app contains
its exact Studio and Rune source revisions, Rust version, lockfile checksum and
dependency notices. The Mac icon uses the installation’s
[existing orange tile](../public/brand/composer-icon-tile.svg). The editable SVG
is the source for `MediaStudio.icns`, rasterised with a transparent margin at the
standard Mac icon sizes. The command prints the ZIP and signed executable SHA-256s.
Running it again in the same folder refuses the existing ZIP. Choose another
folder to keep a second build.

Use [Save a local clip](#save-a-local-clip-on-macos) or [Inspect a local WAV](#inspect-a-local-wav)
to check the extracted app. This package is ad-hoc signed for local development.
Developer ID and notarisation, Windows and Linux packages, and real Studio
project access remain under [Studio #3](https://github.com/loftwah/composer-media-studio/issues/3).

An explicit read-only Connect action registers a public client, opens the system browser for project-scoped consent and uses PKCE S256 with a bounded loopback callback. It reads the selected project name through MCP. The bearer is held only in process memory until disconnect, expiry, origin change or exit; it is not written to disk. Disconnect clears this device’s session; revoke a server-side grant from Studio’s connection management if needed. Read scope can include project records, prompts, assets and exports. No generation, editing, publishing or spending is requested. The fictional local OAuth/MCP fixture is not proof of real browser consent, installed-app behavior, or platform acceptance. Studio-connected media playback and editing, and signed distribution, remain pending. Studio offers short-lived access tokens and no refresh flow; this preview does not offer persistent sign-in. Upstream Rune's current native media backend supports macOS and Windows; Linux has an unsupported backend, so its audio/video path needs a real implementation and platform verification. See [Studio #3](https://github.com/loftwah/composer-media-studio/issues/3) for the remaining scope.

The current UI is hand-built with Rune primitives; adopting the requested rune-kit and Studio theme is still outstanding. Headless rendering and local tests are not installed-app, accessibility, audio or operating-system acceptance.

The development window can also review one explicitly dropped local MP4, MOV, M4V, MP3, M4A or WAV file (up to 256 MiB at selection), with playback, five-second seeks and close. The player shows elapsed time and, when Rune has loaded it, the source duration; an unknown duration is shown as `–:––`. Files are not uploaded or attached to a Studio project. Decode and audio support depend on the OS; unsupported or unreadable formats report a failure. This uses Rune's pinned native player on macOS/Windows; Linux explicitly reports that playback is not supported. No native package, audible playback, Finder drag/drop, Windows or Linux acceptance is implied by a headless test.


### Inspect a local WAV

Open a WAV in **Review a local file**. **Level** gives RMS and peak at the
playhead. **Waveform** shows the whole source with the played portion marked.
**Still** shows the source waveform without a moving playhead. The app uses
Still when macOS Reduce Motion is on. Playback and seek controls work in
all three views.

Audio analysis runs locally while the player loads. Other audio formats
retain the standard player. If analysis fails, reopen a readable WAV to
restore the visuals.

### Save a local clip on macOS

Open a local MP4, MOV or M4V in **Review a local file**. Move the playhead
and use **Mark start** and **Mark end**. If you leave a mark unset, the start
or end of the source is used. **Save clip** pauses playback and opens the
macOS save chooser. Choose a new .mov filename, then open that saved file
in the same reviewer to check it. The original stays in place.

The renderer uses the macOS video exporter. An existing file is refused.
Choose a different name, or use **Cancel export** while the clip is rendering.

In the headless unit runtime, an attempted missing-video playback remained in `Loading`; it did not demonstrate native failure reporting or elapsed-time updates. Those require a real application session. The local Rust toolchain also emitted a post-link `rust-objcopy`/`libLLVM.dylib` warning even though tests completed.

### Profile repeated local review

From this directory run the checks and retain the second command's output locally.

```sh
cargo test --locked
cargo test --locked review_replay -- --ignored --nocapture
```

The opt-in replay reuses one headless workspace per size. Each of 20 cycles
cancels a selection, rejects stale results, handles an error, changes audio
views, checks reduced motion and returns. It checks released state and prints
elapsed microseconds for each journey plus 60 individual idle frame calls in
nanoseconds. The first cycle includes first use. These calls explicitly drive
the view even at rest. Measure real wakeups and presented frames separately.
The media replies are fixtures. The normal tests also inspect a synthetic WAV
and, on macOS, the two [opening frames](test-fixtures/README.md).

#### Windows scope

The preview pins Rune ea6ddf8. [Parker's Windows investigation](https://lukeparker.dev/your-app-feels-awful-on-windows/)
suggests checks for [Studio #3](https://github.com/loftwah/composer-media-studio/issues/3).

- Rune already includes [DXGI selection](https://github.com/anomalyco/rune/pull/625),
  [CPU first paint](https://github.com/anomalyco/rune/pull/689) and
  [occlusion tracking](https://github.com/anomalyco/rune/pull/570). Measure
  first useful input, GPU handover and covered idle independently. The later
  [pipeline fix](https://github.com/anomalyco/rune/pull/2441) is absent.
  Verify DX12, shader cache and adapter before trying Cap's DXC approach.
  OpenCode's launcher and prewarm are separate work. Keep normal scanning
  and signing. Studio has no Windows installer or updater to qualify yet.
- File metadata and WAV analysis run on workers. Close drops the analysis,
  cancels pending selection and pauses the player. Track decoder threads
  and handles through repeated opens. Playback requests 200 ms wakes,
  or 80 ms for active WAV visuals. Check paused and covered behaviour
  before changing timers. Cap's camera polling and encoder readbacks
  have no equivalent here. The avconvert child and save panel are Mac only.
- Use an interactive x64 desktop with a reviewed build, record its digest,
  OS, GPU, driver, DPI, power and trust prompts. Capture CPU, memory, GPU
  and I/O with Windows Performance Recorder. Compare cold and warm starts.
  Drop each fixture into local review. Check first picture, seek, pause,
  keyboard and audio focus, close, reopen, resize across displays and
  minimise. Record frame tails and resources after close. Use matched
  alternating runs before assigning a gain. Keep browser timings separate.

Windows playback uses Rune's Media Foundation path. No Windows package
or interactive session was available for this check. Project import,
timeline edits and Windows export remain outside this preview.
