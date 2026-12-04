import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from "@ui-sdk/react/slider";

type TrimRangeProps = {
  start: HTMLInputElement;
  end: HTMLInputElement;
  preview: HTMLVideoElement;
};

function readRange(start: HTMLInputElement, end: HTMLInputElement) {
  const first = start.valueAsNumber;
  const last = end.valueAsNumber;
  return start.validity.valid && end.validity.valid && first < last ? [first, last] : null;
}

function ShotTrimRange({ start, end, preview }: TrimRangeProps) {
  const duration = Number(end.max);
  const [range, setRange] = useState(() => readRange(start, end));

  useEffect(() => {
    const sync = () => setRange(readRange(start, end));
    start.addEventListener("input", sync);
    end.addEventListener("input", sync);
    sync();
    return () => {
      start.removeEventListener("input", sync);
      end.removeEventListener("input", sync);
    };
  }, [start, end]);

  return (
    <Slider
      className="shot-trim-range"
      aria-label="Trim range in seconds"
      value={range ?? [0, duration]}
      disabled={range === null}
      max={duration}
      step={0.001}
      largeStep={0.1}
      minStepsBetweenThumbs={1}
      format={{ maximumFractionDigits: 3 }}
      onValueChange={(value) => {
        start.value = String(value[0]);
        end.value = String(value[1]);
        setRange(value);
      }}
      onValueCommit={(value, details) => {
        if (preview.readyState < HTMLMediaElement.HAVE_METADATA) return;
        preview.pause();
        preview.currentTime = value[details.thumb ?? 0];
      }}
    >
      <SliderControl className="shot-trim-range__control">
        <SliderTrack className="shot-trim-range__track">
          <SliderIndicator className="shot-trim-range__selection" />
          <SliderThumb index={0} aria-label="Trim in point" className="shot-trim-range__handle" />
          <SliderThumb index={1} aria-label="Trim out point" className="shot-trim-range__handle" />
        </SliderTrack>
      </SliderControl>
    </Slider>
  );
}

export function mountShotTrimRange(form: HTMLFormElement, signal: AbortSignal) {
  const target = form.querySelector<HTMLElement>("[data-shot-trim-range]");
  const start = form.querySelector<HTMLInputElement>('input[name="start"]');
  const end = form.querySelector<HTMLInputElement>('input[name="end"]');
  const preview = form.querySelector<HTMLVideoElement>("video.trim-preview");
  if (signal.aborted || !target || !start || !end || !preview) return;

  const root = createRoot(target);
  root.render(<ShotTrimRange start={start} end={end} preview={preview} />);
  signal.addEventListener("abort", () => root.unmount(), { once: true });
}
