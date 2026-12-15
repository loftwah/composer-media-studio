import { useEffect, useMemo, useRef, useState } from "react";
import { atlasLayout, atlasPlacement, phaserAtlas } from "./image-atlas";
import { createZip, ZIP_MIME } from "./image-zip";
import { effects, frameCount, initial, parseRecipe, pixelFrame, size, type PixelRecipe } from "./pixel-effect";

function drawAtlas(recipe: PixelRecipe) {
  const canvas = document.createElement("canvas");
  const dimensions = Array.from({length: frameCount}, () => ({width: size, height: size}));
  const layout = atlasLayout(dimensions, 4)!;
  canvas.width = layout.width;
  canvas.height = layout.height;
  const context = canvas.getContext("2d")!;
  const tiles = dimensions.map((_, index) => {
    const rect = atlasPlacement(layout, index, size, size);
    context.putImageData(new ImageData(pixelFrame(recipe, index), size), rect.x, rect.y);
    return { index, rect };
  });
  return { url: canvas.toDataURL("image/png"), layout, tiles };
}

async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// Only Studio's own, fixed-size canvas reaches this exporter.
async function pack(recipe: PixelRecipe, atlas: ReturnType<typeof drawAtlas>) {
  const data = atob(atlas.url.split(",")[1]);
  const png = Uint8Array.from(data, c => c.charCodeAt(0));
  const meta = phaserAtlas(atlas.layout, await digest(png.buffer), atlas.tiles, atlas.tiles.map(() => recipe.delay));
  const source = JSON.stringify(recipe, null, 2);
  const bundle = createZip([
    { name: meta.meta.image, data: png },
    { name: "phaser.json", data: JSON.stringify({ ...meta, studio: {
      recipe: "effect.json", sourceSha256: await digest(new TextEncoder().encode(source).buffer), loop: recipe.effect === "beacon",
    } }, null, 2) },
    { name: "effect.json", data: source },
  ]);
  if (!bundle.ok) throw Error(bundle.error);
  return new Blob([new Uint8Array(bundle.bytes)], { type: ZIP_MIME });
}

type ImagePalette = {
  name: string;
  colours: string[];
  status: string;
  disabled: boolean;
  extract: () => Promise<void>;
};

export default function PixelMaker({ open, image }: { open: boolean; image?: ImagePalette }) {
  const [recipe, setRecipe] = useState(initial);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [light, setLight] = useState(false);
  const [download, setDownload] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const task = useRef(0);
  const atlas = useMemo(() => drawAtlas(recipe), [recipe]);
  const loop = recipe.effect === "beacon";
  useEffect(() => () => { task.current++; }, []);
  useEffect(() => () => { if (download) URL.revokeObjectURL(download); }, [download]);
  useEffect(() => {
    if (!open) setPlaying(false);
    if (!open || !playing) return;
    const timer = setTimeout(() => {
      if (!loop && frame === frameCount - 1) setPlaying(false);
      else setFrame((frame + 1) % frameCount);
    }, recipe.delay);
    return () => clearTimeout(timer);
  }, [open, playing, frame, recipe.delay, loop]);

  function change(update: Partial<PixelRecipe>) {
    task.current++;
    setRecipe({ ...recipe, ...update });
    setDownload("");
    setBusy(false);
    setMessage("");
    if (!loop && frame === frameCount - 1) setFrame(2);
    if (update.effect) {
      setPlaying(false);
      setFrame(update.effect === "beacon" ? 0 : 2);
    }
  }

  async function prepare() {
    const current = ++task.current;
    setBusy(true);
    setMessage("");
    try {
      const blob = await pack(recipe, atlas);
      if (current === task.current) setDownload(URL.createObjectURL(blob));
    } catch {
      if (current === task.current) setMessage("Could not prepare the sprite sheet. Try again.");
    } finally {
      if (current === task.current) setBusy(false);
    }
  }

  async function load(file: File) {
    const current = ++task.current;
    setBusy(true);
    try {
      if (file.size > 2048) throw Error();
      const next = parseRecipe(await file.text());
      if (current !== task.current) return;
      change(next);
      setMessage("Recipe loaded. The controls and frames now show the saved version.");
    } catch {
      if (current === task.current) setMessage("Choose effect.json from a Studio pixel effect ZIP. Your current settings are unchanged.");
    } finally {
      if (current === task.current) setBusy(false);
    }
  }

  function sprite(index: number) {
    return <span aria-hidden="true" className="pixel-sprite" style={{
      backgroundImage: `url("${atlas.url}")`,
      backgroundSize: "400% 200%",
      backgroundPosition: `${index % 4 * 100 / 3}% ${index >= 4 ? 100 : 0}%`,
    }} />;
  }

  return <div className="pixel-editor">
    <div className="pixel-stage" data-light={light}>
      {sprite(frame)}
      <div role="group" aria-label="Preview a frame" className="pixel-frames">
        {atlas.tiles.map(({index}) => <button key={index} type="button"
          aria-label={`Preview frame ${index + 1}`} aria-pressed={frame === index}
          onClick={() => { setPlaying(false); setFrame(index); }}>{sprite(index)}</button>)}
      </div>
    </div>
    <div className="pixel-params">
      <label>Effect<select value={recipe.effect} onChange={e => change({effect: e.target.value as PixelRecipe["effect"]})}>
        {Object.entries(effects).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Colour<input type="color" value={recipe.colour} onChange={e => change({colour: e.target.value})} /></label>
      {image && <div className="pixel-swatches">
        {image.colours.length ? <>
          <p className="trim-note">Pick a colour from {image.name}</p>
          <div className="image-control-actions">
            {image.colours.map(hex => <button type="button" key={hex}
              aria-label={`Use ${hex}`} aria-pressed={hex === recipe.colour}
              title={hex} onClick={() => change({colour: hex})}>
              <span style={{ backgroundColor: hex }}/>
            </button>)}
          </div>
        </> : <>
          <button type="button" className="secondary" disabled={image.disabled} onClick={() => void image.extract()}>
            Get colours from this image
          </button>
          <p role="status" className="trim-note">{image.status || image.name}</p>
        </>}
      </div>}
      <label>Seed · {recipe.seed}<input type="range" min="1" max="999" value={recipe.seed} onChange={e => change({seed: +e.target.value})}/></label>
      <label>Frame time · {recipe.delay} ms<input type="range" min="50" max="250" step="10" value={recipe.delay} onChange={e => change({delay: +e.target.value})}/></label>
      <div className="image-control-actions">
        <button type="button" onClick={() => {
          if (!playing && (!loop || frame === frameCount - 1)) setFrame(0);
          setPlaying(!playing);
        }}>{playing ? "Pause" : "Play effect"}</button>
        <button type="button" className="secondary" onClick={() => setLight(!light)}>
          {light ? "Dark preview" : "Light preview"}
        </button>
      </div>
      <p className="trim-note">Frame {frame + 1} of 8 · 32 × 32 px · {loop ? "Repeats" : "Plays once and ends on a clear frame"}. Change the seed to move the sparks.</p>
      <div className="image-control-actions">
        {download
          ? <a className="button" download={`studio-${recipe.effect}-${recipe.seed}.zip`} href={download}>Download effect ZIP</a>
          : <button type="button" disabled={busy} onClick={prepare}>Prepare effect ZIP</button>}
      </div>
      <p className="trim-note">The ZIP includes a transparent PNG sheet, Phaser JSON and your recipe. Unzip it and open effect.json here to keep editing.</p>
      <label>Open recipe<input type="file" accept=".json,application/json" disabled={busy} onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void load(file);
      }}/></label>
      <p className="trim-note" role="status">{busy ? "Working on this device…" : message}</p>
    </div>
  </div>;
}
