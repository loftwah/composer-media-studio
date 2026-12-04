import { useEffect, useState } from "react";
import type { ClipWaveformResult } from "./clip-waveform-peaks";

const PLOT_WIDTH = 120;
const PLOT_HEIGHT = 64;
const MIDDLE = PLOT_HEIGHT / 2;
const versions = ["A", "B"] as const;
type Version = typeof versions[number];
type Plot = { path: string; peak: number };
type Result = { plots: Record<Version, Plot> } | { error: string } | null;

function plotPeaks(waveform: ClipWaveformResult): Plot {
  const width = PLOT_WIDTH / waveform.buckets.length;
  const path = waveform.buckets.map(({ peak }, index) => {
    const x = (index + 0.5) * width;
    const height = peak * MIDDLE;
    return `M${x} ${(MIDDLE - height).toFixed(2)}V${(MIDDLE + height).toFixed(2)}`;
  }).join(" ");
  return { path, peak: waveform.peak };
}

export function AudioCompareWaveforms({ first, second, duration, durationLabel, position }: {
  first: File;
  second: File;
  duration: number;
  durationLabel: string;
  position: number;
}) {
  const [result, setResult] = useState<Result>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function analyse() {
      try {
        const { analyseClipWaveform } = await import("./clip-waveform-peaks");
        const options = { signal, bucketCount: PLOT_WIDTH, wavComparison: true };
        const firstResult = await analyseClipWaveform(first, 0, duration, options);
        if (signal.aborted) return;
        if (firstResult.kind !== "ready") {
          setResult({ error: "The waveform for WAV A is unavailable. You can still listen." });
          return;
        }
        const secondResult = await analyseClipWaveform(second, 0, duration, options);
        if (signal.aborted) return;
        setResult(secondResult.kind === "ready"
          ? { plots: { A: plotPeaks(firstResult.waveform), B: plotPeaks(secondResult.waveform) } }
          : { error: "The waveform for WAV B is unavailable. You can still listen." });
      } catch {
        if (!signal.aborted) setResult({ error: "Waveforms are unavailable. You can still listen." });
      }
    }
    void analyse();
    return () => controller.abort();
  }, [first, second, duration]);

  if (!result) return <p className="trim-note" role="status">Reading waveforms on this device…</p>;
  if ("error" in result) return <p className="trim-note" role="status">{result.error}</p>;
  const playhead = Math.min(position / duration, 1) * PLOT_WIDTH;
  return <div className="audio-compare-plots">
    {versions.map((version) => {
      const { path, peak } = result.plots[version];
      return <div key={version} className="audio-compare-plot-row">
        <strong aria-hidden="true">{version}</strong>
        <svg viewBox={`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`} preserveAspectRatio="none" role="img"
          aria-label={`WAV ${version} waveform. Peak ${(peak * 100).toFixed(1)}% of full scale.`}>
          <path className="audio-compare-baseline" d={`M0 ${MIDDLE}H${PLOT_WIDTH}`} />
          <path className="audio-compare-peaks" d={path} />
          <line className="audio-compare-marker" x1={playhead} x2={playhead} y1={0} y2={PLOT_HEIGHT} />
        </svg>
      </div>;
    })}
    <p className="audio-compare-axis"><span>0:00.00</span><span>{durationLabel}</span></p>
  </div>;
}
