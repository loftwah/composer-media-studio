import { useEffect, useRef, useState, type RefObject } from "react";
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from "mediabunny";
import { adjacentFrame } from "./frame-times";

type Props = {
  file: File;
  duration: number;
  video: RefObject<HTMLVideoElement | null>;
  seek: (time: number) => void;
  disabled: boolean;
};

export function FrameStep({ file, video, seek, duration, disabled }: Props) {
  const times = useRef<number[]>([]);
  const reading = useRef<Input | null>(null);
  const selected = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const player = video.current;
    if (!player) return;
    const clear = () => {
      if (player.paused && selected.current !== null && Math.abs(player.currentTime - selected.current) < 0.002) return;
      selected.current = null;
      setMessage("");
    };
    player.addEventListener("play", clear);
    player.addEventListener("seeking", clear);
    return () => {
      player.removeEventListener("play", clear);
      player.removeEventListener("seeking", clear);
      reading.current?.dispose();
      reading.current = null;
    };
  }, [video]);

  async function step(direction: -1 | 1) {
    const player = video.current;
    if (!player || reading.current || disabled) return;
    player.pause();
    const position = player.currentTime;
    if (!times.current.length) {
      const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
      reading.current = input;
      setBusy(true);
      setMessage("Reading frame times…");
      try {
        const track = await input.getPrimaryVideoTrack();
        if (!track) throw new Error();
        const sink = new EncodedPacketSink(track);
        const stamps: number[] = [];
        for await (const packet of sink.packets(undefined, undefined, { metadataOnly: true })) {
          if (reading.current !== input) return;
          if (stamps.length >= 43200 || !Number.isFinite(packet.timestamp)) throw new Error();
          stamps.push(packet.timestamp);
        }
        // Packets arrive in decode order. A variable-rate edit can skip
        // several intervals between neighbouring displayed frames.
        times.current = [...new Set(stamps.filter(t => t >= 0 && t < duration))].sort((a,b) => a-b);
        if (!times.current.length) throw new Error();
      } catch {
        if (reading.current === input) setMessage("Frame times unavailable. Use the video controls instead.");
        return;
      } finally {
        if (reading.current === input) {
          input.dispose();
          reading.current = null;
          setBusy(false);
        }
      }
      if (video.current !== player || !player.paused || player.currentTime !== position) {
        setMessage("");
        return;
      }
    }
    const step = adjacentFrame(times.current, position, direction);
    if (!step) {
      setMessage(direction < 0 ? "At the first frame." : "At the last frame.");
      return;
    }
    selected.current = step.time;
    seek(step.time);
    setMessage(`Frame ${step.index + 1} of ${times.current.length} · ${step.time.toFixed(3)} s`);
  }

  return <div className="video-tool-actions">
    <button type="button" className="secondary" disabled={disabled} aria-disabled={busy} onClick={() => void step(-1)}>Previous frame</button>
    <button type="button" className="secondary" disabled={disabled} aria-disabled={busy} onClick={() => void step(1)}>Next frame</button>
    <span className="trim-note" role="status">{message}</span>
  </div>;
}
