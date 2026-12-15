import { useState, type RefObject } from "react";
import { clipTimeStamp } from "./clip-captions";
import { clipPosterError } from "./clip-poster-eligibility";

export function OriginalFrame({
  video,
}: {
  video: RefObject<HTMLVideoElement | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function save() {
    const player = video.current;
    player?.pause();
    const problem = clipPosterError(player, "source");
    if (!player || problem) {
      setMessage(problem);
      return;
    }
    const src = player.src;
    const ms = Math.round(player.currentTime * 1000);
    setBusy(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = player.videoWidth;
      canvas.height = player.videoHeight;
      canvas
        .getContext("2d")!
        .drawImage(player, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) throw Error();
      if (player !== video.current || player.src !== src) return;
      const link = document.createElement("a");
      link.download = "frame-" + ms + "ms.png";
      const url = URL.createObjectURL(blob);
      link.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      link.click();
      setMessage(
        clipTimeStamp(ms) +
          " · " +
          canvas.width +
          " × " +
          canvas.height +
          " PNG",
      );
    } catch {
      setMessage(
        "Couldn’t capture this frame. Try a different moment or a smaller video.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="video-tool-actions">
      <button
        className="secondary"
        type="button"
        onClick={() => void save()}
        disabled={busy}
      >
        Save original frame PNG
      </button>
      <span className="trim-note" role="status">
        {busy
          ? "Preparing PNG…"
          : message ||
            "Pauses the video. Excludes added captions and cropping."}
      </span>
    </div>
  );
}
