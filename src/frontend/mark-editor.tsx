import { useEffect, useRef, useState } from "react";
import { createZip, ZIP_MIME } from "./image-zip";
import { markDimensions, markSvg, readMarkSettings, traceMark, type MarkOptions } from "./image-mark";

type Finished = { blob: Blob; width: number; height: number; sha256: string };

async function makeMark(source: Finished, options: MarkOptions) {
  const {width, height} = markDimensions(source.width, source.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw Error("This browser cannot draw the mark.");
  const input = await createImageBitmap(source.blob);
  try {
    context.drawImage(input, 0, 0, width, height);
    const path = traceMark(context.getImageData(0, 0, width, height), options);
    const outline = new Path2D(path);
    const render = (ink: string) => {
      context.clearRect(0, 0, width, height);
      context.fillStyle = ink;
      context.fill(outline, "evenodd");
      const png = canvas.toDataURL("image/png");
      if (!png.startsWith("data:image/png;")) throw Error("Could not encode this mark.");
      return { png, svg: markSvg(path, ink, width, height) };
    }
    const variants = { colour: render(options.colour), black: render("#000000"), white: render("#ffffff") };
    const settings = JSON.stringify({ version: 1, source: source.sha256, ...options }, null, 2);
    return {
      variants,
      settings,
      svg: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(variants.colour.svg),
      png: variants.colour.png,
      settingsUrl: "data:application/json;charset=utf-8," + encodeURIComponent(settings),
    };
  } finally {
    input.close();
    canvas.width = canvas.height = 0;
  }
}

type Output = Awaited<ReturnType<typeof makeMark>>;

function bundle(output: Output) {
  const entries = Object.entries(output.variants).flatMap(([name, mark]) => [
    { name: name + ".svg", data: mark.svg },
    { name: name + ".png", data: Uint8Array.from(atob(mark.png.split(",")[1]), c => c.charCodeAt(0)) },
  ]);
  entries.push({ name: "settings.json", data: output.settings });
  const zip = createZip(entries);
  if (!zip.ok) throw Error(zip.error);
  return URL.createObjectURL(new Blob([new Uint8Array(zip.bytes)], { type: ZIP_MIME }));
}

export default function MarkEditor({source}: {source: Finished}) {
  const [options, setOptions] = useState<MarkOptions>({mode: "alpha", threshold: 128, colour: "#22223b"});
  const [output, setOutput] = useState<Output>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<keyof Output["variants"]>("colour");
  const [archive, setArchive] = useState("");
  const {width, height} = markDimensions(source.width, source.height);
  useEffect(() => () => { if (archive) URL.revokeObjectURL(archive); }, [archive]);

  function reset() {
    setArchive("");
    setPreview("colour");
  }

  function prepare(output: Output) {
    try { setArchive(bundle(output)); }
    catch { setError("Could not prepare the ZIP. Download the colour files separately."); }
  }

  function change(update: Partial<MarkOptions>) {
    reset();
    setOutput(undefined);
    setError("");
    setStatus("");
    setOptions({ ...options, ...update });
  }

  async function load(file: File) {
    setBusy(true);
    try {
      if (file.size > 2048) throw Error("Choose a small mark settings file.");
      change(readMarkSettings(await file.text(), source.sha256));
      setStatus("Settings loaded. Make the mark to review it.");
    } catch (e) {
      setError(e instanceof SyntaxError ? "Choose a Studio mark settings file." : (e as Error).message);
    } finally { setBusy(false); }
  }

  async function create() {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      reset();
      setOutput(await makeMark(source, options));
      setStatus("Mark ready. Check the small previews before downloading.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not make the mark.");
    } finally { setBusy(false); }
  }

  const stem = `mark-${source.sha256.slice(0, 8)}-${options.mode}-${options.threshold}-${options.colour.slice(1)}`;
  return <div className="mark-body">
    <p className="trim-note">Turn a simple shape into one editable SVG path and a transparent PNG. Outlines follow pixel edges. Fine lines and soft shadows can disappear.</p>
    {width !== source.width || height !== source.height ? <p className="trim-note">
      The mark will use a {width} × {height} px copy. Your finished image stays at {source.width} × {source.height} px.
    </p> : null}
    <fieldset disabled={busy}>
      <legend>Mark settings</legend>
      <label>Ink source<select value={options.mode} onChange={e => change({ mode: e.target.value as MarkOptions["mode"] })}>
        <option value="alpha">Shape on transparency</option>
        <option value="dark">Dark ink on light</option>
        <option value="light">Light ink on dark</option>
      </select></label>
      <label>Ink colour<input type="color" value={options.colour} onChange={e => change({ colour: e.target.value })}/></label>
      <label>Threshold · {options.threshold}<input type="range" min="1" max="255" value={options.threshold}
        onChange={e => change({ threshold: +e.target.value })}/></label>
      <div className="image-control-actions">
        <button type="button" onClick={create}>Make mark</button>
        <button type="button" className="secondary" onClick={() => picker.current?.click()}>Open mark settings</button>
        <input type="file" aria-label="Mark settings file" accept=".json,application/json" hidden ref={picker}
          onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void load(file); }}/>
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <p className="trim-note" role="status">{busy ? "Checking the mark…" : status}</p>
    {output && <>
      <div className="image-control-actions" role="group" aria-label="Preview ink">
        {(["colour", "black", "white"] as const).map(ink => <button key={ink} type="button"
          className="secondary" aria-pressed={preview === ink} onClick={() => setPreview(ink)}>
          {ink === "colour" ? "Chosen colour" : ink === "black" ? "Black" : "White"}
        </button>)}
      </div>
      <div className="mark-sizes">
        {["Light","Dark"].map(theme => <div key={theme} aria-label={theme + " background"} role="group">
          {[16,32,64].map(size => <img key={size} width={size} height={size} alt={size + " px mark"} src={output.variants[preview].png}/>)}
        </div>)}
      </div>
      <p className="trim-note">16, 32 and 64 px · mark size {width} × {height} px. Individual files use your chosen colour. The ZIP also includes black, white and your settings.</p>
      <div className="image-control-actions">
        <a className="button secondary" href={output.svg} download={stem + ".svg"}>Editable SVG</a>
        <a className="button" href={output.png} download={stem + ".png"}>Download mark PNG</a>
        <a className="button secondary" href={output.settingsUrl} download={stem + ".json"}>Save mark settings</a>
        {archive
          ? <a className="button" href={archive} download={stem + ".zip"}>Download mark ZIP</a>
          : <button type="button" className="secondary" onClick={() => prepare(output)}>Prepare mark ZIP</button>}
        <a className="button secondary" href="https://composer-launch-kit.loftwah.workers.dev/?operation=icons" target="_blank" rel="noopener noreferrer">Open Launch Kit</a>
      </div>
      <p className="trim-note">Choose the PNG in Launch Kit. Keep the finished image with the settings file. Reopen settings on that exact image to revise the mark. Edit the SVG in a vector editor.</p>
    </>}
  </div>;
}
