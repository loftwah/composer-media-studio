# Try a Prints storyboard against a song

Check where the picture changes before committing to a video take. The local
tool cuts between the stills in your [Prints Desktop](https://github.com/loftwah/prints-desktop)
board and plays your chosen WAV from the beginning. Each picture stays on
screen for the time you set. The full image fits inside the frame.

## Watch the cut

Save the edited board as HTML or JSON. From the Media Studio checkout, choose
a new output folder each time so you can compare revisions.

```sh
python3 scripts/prints-board.py prints-board.html --output output/first-cut
python3 scripts/prints-board.py prints-board.json --output output/second-cut \
  --song track.wav --aspect 9:16 --title "Night Shift"
```

Use Python 3.9+ with Pillow 9.1+, FFmpeg with libx264 and AAC, and ffprobe.
For song plans, use Node 22.23+ or 24.22+ to run Studio’s import check.
Choose `16:9` (default), `9:16` or `1:1`. Use a 16-bit mono or stereo PCM WAV
up to 32 MiB at 8–96 kHz that covers the whole cut. Omit `--song` for a
silent picture check.

Open `proof.mp4` in Rune Review or another player. If the second picture
arrives too early, extend the first shot in the board, save a copy and run
the command again. Directions stay in `shots.json` alongside timings and
SHA-256 hashes. The numbered JPEGs are the board’s review copies. Keep the
original artwork for finishing.

## Continue in Media Studio

With 2–6 shots spanning 2–60 seconds and a matching WAV, look for
`media-studio-song-plan.json`. Studio checks the title (up to 80 characters)
and directions (up to 1,200 each). Trim leading and trailing spaces. A board
outside the plan limits still produces a local movie and shot list.

1. Choose the private Studio project that holds the same WAV. If needed,
   upload it yourself after checking permission to use it.
2. In Assemble, open **Import a portable song plan**. Choose the plan JSON
   and the matching saved song. Studio checks the audio fingerprint and length.
3. Review the timing and directions, confirm rights and save a new private
   plan. Choose each scene’s image separately. The plan carries timing and
   text only. It leaves references, takes and previous versions untouched.

The tool reads embedded JPEGs from a `prints-board/1` file up to 36 MiB,
with 1–12 shots of 1–30 whole seconds each. It never runs the board’s scripts,
fetches links, uploads media or dispatches generation. Review the text,
images and audio before sharing the output folder.

Run `python3 tests/prints-board.py` to check the first cut frame, the song
fingerprint and refusal of invalid boards and short audio.
