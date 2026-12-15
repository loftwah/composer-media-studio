import { useState } from "react";
import { cardWindows, profileDraft, profileFile, profileProblem, type CardLayout, type CardSource } from "./image-profile";

export default function ProfileEditor({ source }: { source: CardSource }) {
  const [layout, setLayout] = useState<CardLayout>("portrait");
  const [x, setX] = useState(50);
  const [y, setY] = useState(50);
  const [name, setName] = useState("");
  const [intro, setIntro] = useState("");
  const [dark, setDark] = useState(false);
  const frame = cardWindows[layout];
  const wide = source.width * frame.height > source.height * frame.width;
  const fits = source.width * frame.height === source.height * frame.width;
  const problem = profileProblem(source, name, intro);
  const recipe = problem ? null : profileDraft(source, name, intro, layout, x, y, dark);

  return <div className="profile-editor">
    <p className="trim-note">Compare the artwork crops for a 1200 × 630 profile card. Launch Kit adds your words and shows the finished card. This draft stays on your device.</p>
    <div className="profile-crops" role="group" aria-label="Profile artwork crop">
      {(Object.keys(cardWindows) as CardLayout[]).map(key => {
        const slot = cardWindows[key];
        return <button type="button" className="secondary" key={key} onClick={() => setLayout(key)} aria-pressed={layout === key}>
          <img alt="" src={source.url} style={{ aspectRatio: slot.width + " / " + slot.height,
            objectPosition: x + "% " + y + "%", backgroundColor: dark ? "#171231" : "#ffffff" }}/>
          {slot.name}
        </button>;
      })}
    </div>
    <div>
      <strong>{frame.name} · {frame.width} × {frame.height} px</strong>
      {!fits && <label>{wide ? "Horizontal position" : "Vertical position"} · {wide ? x : y}%
        <input type="range" min="0" max="100" value={wide ? x : y} onChange={event => (wide ? setX : setY)(+event.target.value)}/>
      </label>}
    </div>
    <label className="image-check"><input type="checkbox" checked={dark} onChange={e => setDark(e.target.checked)}/> Dark card background</label>
    <label>Name on the card<input type="text" autoComplete="off" maxLength={100} value={name} onChange={e => setName(e.target.value)}/></label>
    <label>Short introduction (optional)<input type="text" autoComplete="off" maxLength={240} value={intro} onChange={e => setIntro(e.target.value)}/></label>
    <p role="status" className="trim-note">{problem || "Save both files. In Launch Kit, choose Open saved card and select them together. Check the text fit and add an image description before sharing."}</p>
    <div className="image-control-actions">
      <a className="button secondary" href={source.url} download={profileFile(source)}>Save artwork</a>
      {recipe && <a className="button" download={"profile-" + layout + "-" + source.sha256.slice(0, 12) + ".json"}
        href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(recipe, null, 2))}>Save card recipe</a>}
      <a className="button secondary" href="https://composer-launch-kit.loftwah.workers.dev/profile.html" target="_blank" rel="noopener noreferrer">Open Launch Kit profiles</a>
    </div>
  </div>;
}
