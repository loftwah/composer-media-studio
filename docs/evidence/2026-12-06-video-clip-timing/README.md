# Video clip timing with a real export

[Open Clip and frame a video](https://media.loftwah.com/tools/video-clip). The baseline was `319a11f7f44417288b49648b2f8048696c66ce50`. [#769](https://github.com/loftwah/composer-media-studio/pull/769) added the timing preflight and [#770](https://github.com/loftwah/composer-media-studio/pull/770) finished the opaque reading palette. The final source is `794f5f9deadff289e5c8dee2bea909163614e446`, Worker `2556f3c3-53d9-4f60-9649-a0a5bf78eae1`. The guarded release passed 1,138 tests and took 32.7 seconds. First edit to live identity was 51.8 seconds for the palette follow-up. The first timing release took 140.3 seconds from first edit, including 105.2 seconds before the guard.

[390 px comparison](clip-timing-390.webp) · [1440 px comparison](clip-timing-1440.webp) · [Invalid range at 390 px](invalid-390.webp) · [Recorded phone interaction](phone-clip-replay.webm). Each comparison has the baseline on the left and the released treatment on the right, using the same input and edit.

1. Choose the [four-second synthetic timing fixture](timing-fixture.mp4). Enter end 1 and start 2. Read the recovery message inside the same group.
2. Enter start 0.50 and end 2.50, choose the landscape frame and select **Make MP4**. The [actual 640 × 360 result](timing-fixture-clip.mp4) has 2 seconds of H.264 video and an AAC track of 2.025 seconds. Decoded video frame hashes matched across the palette-only change.
3. Select **Prepare receipt** and save the [receipt](timing-fixture-receipt.json). Open the original fixture in a fresh browser context and open that JSON. The retained clip opens again with both times and the selected frame. The receipt’s source and output hashes match the exact downloaded files.

The number inputs and frame selects measure 44 px and use 16 px text. The four viewport checks at 320 × 720, 390 × 844, 844 × 390 and 1440 × 900 had no horizontal overflow. The panel is opaque with reduced motion and under Chromium system colours. Keyboard focus remained visible in Chromium and WebKit at 320 px. Light and Dark timing text measured 10.06:1 and 10.74:1. Error text measured 6.93:1 and 7.46:1.

The measured live validation response was 7 ms and export-to-download availability was 348 ms for this small fixture. The baseline phone and desktop geometry are in the same [measurements](measurements.json). The baseline export probe failed to identify the Frame control by its label and yielded no matched export timing. These are local browser observations against the released site.
