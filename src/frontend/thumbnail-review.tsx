import { useState } from "react";
import type { OwnerReviewRoomView, ReviewRegion } from "../lib/review-rooms";
import { CROP_ANCHOR_LABELS, type CropAnchorKey } from "./image-ops";
import { coverCropRect } from "./image-title-compare-plan";
import type { MediaAssetV1 } from "./contracts";

type Candidate = { image: MediaAssetV1; anchor: CropAnchorKey; label: string; change: (anchor: CropAnchorKey) => void };

function MarkedCrop({ candidate, region }: { candidate: Candidate; region: ReviewRegion }) {
  const [failed, setFailed] = useState(false);
  const [last, setLast] = useState<{ from: CropAnchorKey; to: CropAnchorKey }>();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { width, height } = size;
  const { x, y, w = 0, h = 0 } = region;
  const crop = (anchor: CropAnchorKey) => coverCropRect(width, height, 1280, 720, anchor);
  const bounds = crop(candidate.anchor);
  const fits = (anchor: CropAnchorKey) => {
    const box = crop(anchor);
    return box && x * width >= box.left && y * height >= box.top &&
      (x + w) * width <= box.left + box.width && (y + h) * height <= box.top + box.height;
  };
  const inside = fits(candidate.anchor);
  const alternative = !inside && (Object.keys(CROP_ANCHOR_LABELS) as CropAnchorKey[]).find(fits);
  const undo = last && candidate.anchor === last.to ? last.from : undefined;
  const next = undo || alternative;
  return <>
    <div className="thumbnail-mark">
      <img src={candidate.image.file} alt={candidate.image.title} onError={() => setFailed(true)} onLoad={event => {
        setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight });
      }} />
      {bounds && <>
        <span className="thumbnail-bounds" style={{ left: bounds.left/width*100+"%", top: bounds.top/height*100+"%",
          width: bounds.width/width*100+"%", height: bounds.height/height*100+"%" }}/>
        <span className="thumbnail-target" style={{ left: x*100+"%", top: y*100+"%",
          ...(w && h ? { width: w*100+"%", height: h*100+"%" } : { transform: "translate(-50%, -50%)" }) }}/>
      </>}
    </div>
    {bounds ? <p aria-live="polite">{CROP_ANCHOR_LABELS[candidate.anchor]} · {inside
      ? "The mark is inside the crop." : "Some or all of the mark falls outside the crop."}</p>
      : <p>{failed ? "Reopen the project to check this image." : "Waiting for the original image."}</p>}
    {next && <button type="button" className="secondary" onClick={() => {
      setLast(undo ? undefined : { from: candidate.anchor, to: next });
      candidate.change(next);
    }}>
      {undo ? "Restore" : "Try"} {CROP_ANCHOR_LABELS[next]}
    </button>}
  </>;
}

export function ThumbnailReview({ candidates, load }: {
  candidates: Candidate[]; load: () => Promise<{ rooms: OwnerReviewRoomView[] }>;
}) {
  const [rooms, setRooms] = useState<OwnerReviewRoomView[]>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [choice, setChoice] = useState("");
  const notes = candidates.flatMap(candidate => (rooms ?? []).filter(room =>
    room.status !== "revoked" && room.assetId === candidate.image.id && room.sha256 === candidate.image.sha256
  ).flatMap(room => room.feedback.filter(item => !item.resolvedAt).map(item => ({
    candidate, item, version: room.versionLabel, key: candidate.label + item.id,
  }))));
  const selected = notes.find(note => note.key === choice) ?? notes[0];
  async function check() {
    setBusy(true);
    setFailed(false);
    try { setRooms((await load()).rooms); }
    catch { setRooms(undefined); setFailed(true); }
    finally { setBusy(false); }
  }
  if (!candidates.length) return null;
  return <div className="thumbnail-notes">
    <button type="button" className="secondary" disabled={busy} onClick={() => void check()}>
      {busy ? "Checking…" : rooms ? "Refresh image notes" : "Check image notes"}
    </button>
    {failed && <p role="alert">Could not load image notes. Try again.</p>}
    {rooms && !selected && <p role="status">No open notes found for these project stills in recent review rooms.</p>}
    {selected && <>
      <label>Open image notes<select value={selected.key} onChange={event => setChoice(event.target.value)}>
        {notes.map(({ candidate, key, item, version }) =>
          <option key={key} value={key}>Pair {candidate.label} · {version} · {item.body.slice(0,48)}</option>)}
      </select></label>
      <p>{selected.item.author} · {selected.item.body}</p>
      {selected.item.region && <>
        <p className="small">The outline marks the reviewer’s detail. Shading shows what the 16:9 crop removes. Changing a crop clears that pair’s preference.</p>
        <MarkedCrop key={selected.key} candidate={selected.candidate} region={selected.item.region}/>
      </>}
    </>}
  </div>;
}
