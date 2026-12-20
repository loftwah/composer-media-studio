# One model for a gear lesson and its film

[Studio #492](https://github.com/loftwah/composer-media-studio/issues/492) · 20 December 2026 · **Pattern only**

A shared time parameter and a count of teeth were enough to keep the geometry, turn counters, numerical explanation and recorded film together. The main improvement was visible in the edit. Changing 40 teeth to 30 made the wheel smaller and faster, moved the shafts closer and changed the label and final count. No manual retiming or second drawing. The engine and capture code stay outside the Studio runtime. This short lesson gives no evidence that loading 573,151 bytes of JavaScript on unrelated pages would be worthwhile.

## Independent check

For beginners, count teeth passing through the contact point. The 20-tooth input turns clockwise at 12 rpm, so 240 teeth pass every minute. An external wheel must pass four teeth per second in the opposite direction. The [gear ratio exercise](https://technologystudent.com/pdfs/gear3.pdf#page=2) and [KHK spur gear technical information](https://khkgears.net/pdf/2025/spur-gears.pdf#page=3) informed the check. Both gears use module 1 mm and a 20° pressure angle. Pitch radii are 10 and 20 mm in the first cut and 10 and 15 mm in the revision. Shaft distances are 30 and 25 mm respectively. The simplified tooth profiles omit root fillets. This is a constant-speed kinematic illustration without load, slip or wear.

| Seconds | Input turns | 40 teeth, 6 rpm | 30 teeth, 8 rpm |
| ---: | ---: | ---: | ---: |
| 0 | 0 | 0 | 0 |
| 2.5 | 0.5 | 0.25 | 1/3 |
| 7.5 | 1.5 | 0.75 | 1 |
| 15 | 3 | 1.5 | 2 |

Checked both directions, shaft distances, angular phase and two-decimal readouts at these times. The final sample at 15 seconds is the slider endpoint. The last encoded frame starts at 359/24 seconds. Each film contains 360 frames at 960 × 540 and 24 fps. Both are intentionally silent with a separate transcript.

## Render and interaction evidence

- Three.js r187, WebGL 2 via ANGLE Metal, Apple M4 Pro, Chrome 159.0.8154.108, FFmpeg 9.1 H.264. Each tour uses five independently encoded three-second chunks. Stopped after the first chunk, reopened the same input and resumed at chunk two. Frame generation and encoding summed to 3.12 and 3.36 seconds, excluding browser startup, restart and final remux. A second render of each version gave the same hashes. No inference or provider charges.
- Compared the canvas with the decoded films at frames 0, 90, 180, 270 and 359. Mean absolute channel error on 0–255 RGB stayed between 1.595 and 1.695 across the ten pairs. The [optional check](../scripts/check-gear-study.mjs) decodes the saved Studio bundle, checks both asset hashes and tests those frames. Use node scripts/check-gear-study.mjs with the private evidence folder as its final argument. The original lesson, editable modules, source hashes, transcript and films are retained privately with the bundle.
- Changed the output selector, reloaded the saved fragment, isolated the output, interrupted the tour, tilted the camera, reset and stepped the clock. Tested Chrome at 1024 and touch WebKit at 360 with reduced motion. Enlarged the native selectors to 46 px. The small graph benefits from the separate full-size text readouts. The 86th of 90 sorted render-and-readback samples took at most 3.2 ms here. This measures synchronous work in these browser contexts, with no claim about physical phone performance.
- Missing script, denied WebGL 2 and forced context loss each left the text lesson and a recovery message. Navigation releases geometry, materials and renderer. The saved outputs survived all cases. The private Worker harness reopened both linked assets. The released [Video Clip](https://media.loftwah.com/tools/video-clip) re-exported the revision locally in Chrome and WebKit as 640 × 360 H.264 with 360 frames and a 15-second duration.
- Used the repo Impeccable 4.9.1 skill in Codex, Studio PRODUCT and DESIGN, new work, adapt, audit and craft floor. Checked keyboard focus, touch, fallback text and the revised narrow layout. No general Studio UI or public media changed.

## Sources

The [Teardown reference](https://github.com/elvarofficial/teardown/blob/a91262ac1109051e014662d42ecb0b7bc1f113b1/SKILL.md) informed the single-clock method. Its [sample notices](https://github.com/elvarofficial/teardown/blob/a91262ac1109051e014662d42ecb0b7bc1f113b1/sfx/samples/SOURCES.md) are separate. No sample, scene or implementation was copied. The private browser bundle retains the [Three.js MIT licence](https://github.com/mrdoob/three.js/blob/r187/LICENSE). The camera, gear geometry and timeline are original. No media publication is implied.
