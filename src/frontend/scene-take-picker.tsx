import type { GenerationV1, MediaAssetV1 } from './contracts';

const takeDate = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

type Props = {
  sceneNumber: number;
  reference: MediaAssetV1 | undefined;
  videos: MediaAssetV1[];
  generations: GenerationV1[];
  selectedId: string | null;
  onChange: (assetId: string | null) => void;
};

export function SceneTakePicker({ sceneNumber, reference, videos, generations, selectedId, onChange }: Props) {
  const matchingIds = new Set<string>();
  if (reference?.sha256) {
    for (const job of generations) {
      if (job.kind === 'video' && job.status === 'saved' && job.assetId &&
          job.referenceAssetId === reference.id && job.referenceSha256 === reference.sha256) {
        matchingIds.add(job.assetId);
      }
    }
  }
  const matching = videos.filter(video => matchingIds.has(video.id));
  const other = videos.filter(video => !matchingIds.has(video.id));
  const option = (video: MediaAssetV1) => {
    const duration = video.durationMs ? ` · ${(video.durationMs / 1000).toFixed(1)}s` : '';
    const created = new Date(video.createdAt);
    const date = Number.isFinite(created.getTime()) ? ` · ${takeDate.format(created)}` : '';
    return <option key={video.id} value={video.id}>{video.title}{duration}{date}</option>;
  };
  return <label>Selected take
    <select aria-label={`Selected take for scene ${sceneNumber}`} value={selectedId ?? ''} onChange={event => onChange(event.currentTarget.value || null)}>
      <option value="">None</option>
      {selectedId && !videos.some(video => video.id === selectedId) && <option value={selectedId}>Saved take unavailable</option>}
      {matching.length > 0 && <optgroup label="From this reference still">{matching.map(option)}</optgroup>}
      {matching.length && other.length ? <optgroup label="Other saved clips">{other.map(option)}</optgroup> : other.map(option)}
    </select>
  </label>;
}
