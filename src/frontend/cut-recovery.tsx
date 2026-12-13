import { useRef, useState } from 'react';
import type { MediaAssetV1 } from './contracts';
import { replayCut, type CutPlan, type CutScene } from './cut-clock';

export function CutRecovery({
  plan,
  assets,
  disabled,
  apply,
}: {
  plan: CutPlan;
  assets: MediaAssetV1[];
  disabled: boolean;
  apply: (scenes: CutScene[]) => void;
}) {
  const [preview, setPreview] = useState<{ base: CutScene[]; after: CutScene[] } | null>(null);
  const [message, setMessage] = useState('');
  const request = useRef(0);
  async function read(file?: File) {
    const token = ++request.current;
    setPreview(null);
    setMessage('');
    if (!file) return;
    try {
      if (file.size > 32768) throw new Error('Choose a cut list up to 32 KiB.');
      const text = await file.text();
      if (token !== request.current) return;
      const after = replayCut(plan, assets, text);
      const differs = after.some((s, i) => {
        const current = plan.scenes[i];
        return (
          s.startMs !== current.startMs ||
          s.endMs !== current.endMs ||
          s.selectedTakeId !== current.selectedTakeId ||
          s.inPointMs !== (current.inPointMs ?? 0)
        );
      });
      if (!differs) setMessage('This cut matches the current draft.');
      else setPreview({ base: plan.scenes, after });
    } catch (e) {
      if (token === request.current) setMessage((e as Error).message);
    }
  }
  return (
    <details className="scene-media-review">
      <summary>Restore a cut from a release kit</summary>
      <p>
        Choose cut.json from an unzipped kit. Studio matches the original files in this project. Only the
        footage, trims and scene times change. Your captions, directions and notes stay in place.
      </p>
      <label>
        Cut list
        <input
          disabled={disabled}
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            void read(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </label>
      {message && <p role="status">{message}</p>}
      {preview &&
        (preview.base !== plan.scenes ? (
          <p role="status">The draft changed. Choose the cut list again to refresh the preview.</p>
        ) : (
          <>
            {preview.after.map((s, i) => (
              <p key={s.id}>
                Scene {i + 1} · {assets.find((a) => a.id === s.selectedTakeId)?.title} · {s.startMs / 1000}–
                {s.endMs / 1000}s · source starts at {(s.inPointMs ?? 0) / 1000}s
              </p>
            ))}
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                apply(preview.after);
                setPreview(null);
                setMessage('Restored to the draft. Check playback before saving.');
              }}
            >
              Restore to draft
            </button>
          </>
        ))}
    </details>
  );
}
