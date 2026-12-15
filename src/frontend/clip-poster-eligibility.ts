// MIT. Which frames may be saved, and why not.

/** An empty string means the visible frame can be captured. */
export function clipPosterError(
  player: Pick<
    HTMLVideoElement,
    "paused" | "seeking" | "readyState" | "videoWidth" | "videoHeight"
  > | null,
  mode: "poster" | "source" = "poster",
): string {
  if (
    !player ||
    !player.paused ||
    player.seeking ||
    player.readyState < 2 ||
    !player.videoWidth ||
    !player.videoHeight
  )
    return mode === "source"
      ? "Wait for the video to finish seeking and try again."
      : "Pause the finished clip and wait for its frame to load, then capture it.";
  const side = mode === "poster" ? 1280 : 4096;
  const pixels = mode === "poster" ? 1280 * 720 : 3840 * 2160;
  if (
    player.videoWidth > side ||
    player.videoHeight > side ||
    player.videoWidth * player.videoHeight > pixels
  )
    return "This frame is too large to capture here.";
  return "";
}
