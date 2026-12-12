# Native opening-frame test media

Both clips contain generated blue frames. The delayed copy adds silent audio at zero and starts video at 21.354 ms. This puts its first picture after the pinned Rune player’s 16.667 ms opening still request.

```sh
ffmpeg -f lavfi -i 'color=c=blue:s=160x90:r=30:d=0.60' -c:v libx264 -pix_fmt yuv420p -an zero-frame-control.mp4
ffmpeg -itsoffset 0.021354 -i zero-frame-control.mp4 -f lavfi -i 'anullsrc=r=48000:cl=mono:d=0.62' -map 0:v -map 1:a -c:v copy -c:a aac -movflags +faststart opening-gap-fixture.mp4
```
