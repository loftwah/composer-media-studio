import { useEffect, useRef, useState } from "react";
import { makePhotoPdf, placePhoto, type PageImage, type PageSettings, type Paper, type PageOrientation } from "./image-pdf";

type Item = {
  id: string; file: Pick<File, "name">; url: string;
  source: { orientedWidth: number; orientedHeight: number };
  result?: PageImage;
};

type Props = { disabled: boolean } & ({ items: Item[] } | { covered: PageImage });

export function PhotoPages(props: Props) {
  const { disabled } = props;
  // A solid cover supplies only its flattened result, never the source list.
  const covered = "covered" in props;
  const items: Item[] = covered ? [{
    id: "covered", file: { name: "media-studio-redacted.png" }, url: props.covered.url,
    source: { orientedWidth: props.covered.width, orientedHeight: props.covered.height },
  }] : props.items;
  const [order, setOrder] = useState(() => items.map((_, i) => i));
  const [edited, setEdited] = useState(items.some(item => !!item.result));
  const [paper, setPaper] = useState<Paper>("A4");
  const [orientation, setOrientation] = useState<PageOrientation>("auto");
  const [margin, setMargin] = useState(12);
  const [download, setDownload] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => () => { if (download) URL.revokeObjectURL(download); }, [download]);
  const settings: PageSettings = { paper, orientation, margin };
  const pages = order.map(i => {
    const { url, source, result } = items[i];
    return edited ? result : { url, width: source.orientedWidth, height: source.orientedHeight };
  });
  const ready = pages.every(page => !!page);
  function reset() {
    request.current?.abort();
    setDownload("");
    setBusy(false);
    setStatus("");
  }
  function move(index: number, by: number) {
    reset();
    const next = [...order];
    next.splice(index + by, 0, next.splice(index, 1)[0]);
    setOrder(next);
    setStatus(`Page ${index + 1} moved to position ${index + by + 1}.`);
  }
  async function create() {
    if (!ready || disabled || busy) return;
    reset();
    const task = new AbortController();
    request.current = task;
    setBusy(true);
    setStatus("Preparing pages…");
    try {
      const pdf = await makePhotoPdf(pages, settings, task.signal, i => setStatus(`Making page ${i} of ${pages.length}…`));
      if (!task.signal.aborted) {
        setDownload(URL.createObjectURL(pdf));
        setStatus(`${pages.length} ${pages.length === 1 ? "page" : "pages"} · ${paper} · ${Math.ceil(pdf.size / 1024)} KB`);
      }
    } catch (error) {
      if (!task.signal.aborted) setStatus(error instanceof Error ? error.message : "Could not make the PDF.");
    } finally {
      if (!task.signal.aborted) setBusy(false);
    }
  }
  return <div className="pdf-controls">
    <p className="trim-note">One photo per page. Each page fits the whole picture on white paper. Studio makes a JPEG copy up to 2,400 pixels on its long edge. Text stays part of the picture.</p>
    <fieldset disabled={busy || disabled} onChange={reset}>
      <div className="image-control-actions">
        {!covered && <label>Page images<select value={edited ? "edited" : "original"} onChange={e => setEdited(e.target.value === "edited")}>
          <option value="original">Original images</option><option value="edited">Processed images</option>
        </select></label>}
        <label>Paper size<select value={paper} onChange={e => setPaper(e.target.value as Paper)}>
          <option>A4</option><option>A5</option><option value="Letter">US Letter</option>
        </select></label>
        <label>Orientation<select value={orientation} onChange={e => setOrientation(e.target.value as PageOrientation)}>
          <option value="auto">Match each image</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option>
        </select></label>
        <label>Minimum margins<select value={margin} onChange={e => setMargin(Number(e.target.value))}>
          {[0, 6, 12, 20].map(m => <option key={m} value={m}>{m} mm</option>)}
        </select></label>
      </div>
      {covered ? <p className="trim-note">Only the redacted PNG goes on this page. Check that the black areas cover everything you want to hide.</p>
        : <p className="trim-note">{edited ? "These are the last processed copies." : "Originals include everything in the source image."} For redactions, start a new batch with only the redacted PNGs. Check every page before sharing.</p>}
      {!ready && <p role="status">Finish processing every image in Batch first. Missing pages stay blank here.</p>}
      <ol className="pdf-pages" aria-label="PDF page order">
        {order.map((index, i) => {
          const image = pages[i];
          const layout = image && placePhoto(image, settings);
          return <li key={items[index].id}>
            {image && layout && <div className="pdf-sheet" style={{ aspectRatio: layout.width / layout.height }}>
              <img loading="lazy" src={image.url} alt="" style={{
                width: layout.photo.width / layout.width * 100 + "%",
                height: layout.photo.height / layout.height * 100 + "%",
              }}/>
            </div>}
            <strong>{i + 1}. {items[index].file.name}</strong>
            {order.length > 1 && <div className="image-control-actions">
              <button type="button" className="secondary" aria-label={`Move page ${i+1} earlier`} disabled={!i} onClick={() => move(i, -1)}>Earlier</button>
              <button type="button" className="secondary" aria-label={`Move page ${i+1} later`} disabled={i === order.length - 1} onClick={() => move(i, 1)}>Later</button>
            </div>}
          </li>;
        })}
      </ol>
      <button type="button" disabled={!ready} onClick={create}>{covered ? "Make redacted PDF" : "Make PDF"}</button>
    </fieldset>
    {busy && <button type="button" className="secondary" onClick={reset}>Cancel PDF</button>}
    {status && <p role="status" className="trim-note">{status}</p>}
    {download && <>
      <div className="image-control-actions">
        <a className="button" href={download} download={covered ? "studio-redacted.pdf" : "studio-pages.pdf"}>{covered ? "Download redacted PDF" : "Download PDF"}</a>
        <a className="button secondary" href="https://paperwork.loftwah.com/" target="_blank" rel="noopener noreferrer">Open Paperwork</a>
      </div>
      <p className="trim-note">To add text, ticks or a signature, download the PDF and choose it in Paperwork. Your file stays on this device.</p>
    </>}
  </div>;
}
