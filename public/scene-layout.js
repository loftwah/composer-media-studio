// Data only. Native geometry and rendering stay in the owner's local Blender workflow.
export function mountScene(slot, saved, canEdit, save) {
  slot.innerHTML = `
    <p>Save a layout in metres. Download it for your local Blender build. Changes here update the plan only. Render again to update the model and film.</p>
    <form><fieldset>
      <label>Scene file (.json)<input type="file" accept=".json" name="plan"></label>
      <section hidden>
        <h3></h3>
        <div class="scene-grid">
          <div><canvas width="680" height="390" aria-label="Object positions from above"></canvas>
          <p class="small">Top view · X to the right, Y upwards. Dots mark origins, not object sizes.</p></div>
          <div>
            <label>Scene object<span class="scene-picker"><select name="target"></select></span></label>
            <div class="scene-coordinates">${["X", "Y", "Z"].map((key) => `<label>${key} (m)<input required name="${key}" type="number" min="-1000" max="1000" step="any"></label>`).join("")}</div>
            <label>Hex colour<input required name="colour" maxlength="7" pattern="#[a-fA-F0-9]{6}"></label>
          </div>
        </div>
      </section>
      <button type="submit">Save scene layout</button>
      <button type="button" class="secondary" hidden>Undo object edits</button>
    </fieldset></form>
    <p role="status"></p>
    <div class="actions"></div>
    <details hidden>
      <summary>Match local Blender files</summary>
      <p>Choose the .blend source and its .glb export together. Keep both files locally. Only their SHA-256 fingerprints are saved. Matching bytes cannot prove the geometry is correct.</p>
      <label>Local files · up to 64 MB each<input type="file" accept=".blend,.glb" multiple></label>
      <button type="button"></button>
      <button type="button" class="secondary" hidden></button>
      <p role="status"></p>
    </details>`;
  const form = slot.querySelector("form");
  const group = slot.querySelector("fieldset");
  const status = slot.querySelector('[role="status"]');
  const files = slot.querySelector(".actions");
  const fields = form.elements;
  const select = fields.namedItem("target");
  const input = fields.namedItem("plan");
  const button = form.querySelector("button");
  const undo = form.querySelector("button.secondary");
  undo.onclick = () => {
    choose();
    status.textContent = "Restored the saved values.";
  };
  const coords = ["X", "Y", "Z"].map((key) => fields.namedItem(key));
  const colour = fields.namedItem("colour");
  const pair = slot.querySelector("details");
  const sources = pair.querySelector("input");
  sources.onchange = () => {
    feedback.textContent = "";
  };
  const match = pair.querySelector("button");
  const previous = pair.querySelector("button.secondary");
  const feedback = pair.querySelector('[role="status"]');
  const pending = () =>
    saved &&
    (colour.value !== current().color ||
      coords.some((field, i) => field.valueAsNumber !== current().position[i]));
  const current = () => saved.plan.objects[select.selectedIndex];
  function draw() {
    const canvas = slot.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    const points = saved.plan.objects.map((item) =>
      item === current()
        ? {
            position: coords.map((field) => Number(field.value)),
            color: colour.value,
          }
        : item,
    );
    const scale = Math.min(
      ...points.map(({ position: [x, y] }) =>
        Math.min(
          300 / Math.max(1, Math.abs(x)),
          155 / Math.max(1, Math.abs(y)),
        ),
      ),
    );
    ctx.fillStyle = "#13192b";
    ctx.fillRect(0, 0, 680, 390);
    ctx.strokeStyle = "#61728e";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(340, 0);
    ctx.lineTo(340, 390);
    ctx.moveTo(0, 195);
    ctx.lineTo(680, 195);
    ctx.stroke();
    for (const index of [...points.keys(), select.selectedIndex]) {
      const {
        position: [x, y],
        color,
      } = points[index];
      const active = index === select.selectedIndex;
      ctx.beginPath();
      ctx.arc(
        340 + x * scale,
        195 - y * scale,
        active ? 17 : 11,
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = /^#[\da-f]{6}$/i.test(color) ? color : "#808080";
      ctx.fill();
      ctx.strokeStyle = active ? "white" : "#aabbcc";
      ctx.lineWidth = active ? 5 : 2;
      ctx.stroke();
    }
  }
  function choose() {
    selected = select.value;
    coords.forEach((field, i) => (field.value = current().position[i]));
    colour.value = current().color;
    draw();
  }
  function download(label, plan) {
    const link = document.createElement("a");
    link.download = "scene-" + label + ".json";
    link.href =
      "data:application/json;charset=utf-8," +
      encodeURIComponent(JSON.stringify(plan, null, 2));
    link.textContent = "Download " + label + " layout";
    files.append(link);
  }
  function show() {
    group.disabled = false;
    button.hidden = !canEdit;
    const loaded = Boolean(saved);
    input.closest("label").hidden = loaded;
    form.querySelector("section").hidden = !loaded;
    coords.concat(colour).forEach((field) => (field.disabled = !loaded || !canEdit));
    input.required = !loaded;
    input.disabled = !canEdit;
    undo.hidden = !loaded || !canEdit;
    match.hidden = !canEdit && !saved?.fingerprints;
    previous.hidden = !saved?.previousPair;
    if (!previous.hidden)
      previous.textContent = "Check previous revision " + saved.previousPair.revision;
    pair.hidden = !loaded || (match.hidden && previous.hidden);
    match.textContent = saved?.fingerprints
      ? "Check files"
      : "Save fingerprints";
    feedback.textContent = "";
    if (!loaded) {
      download("example", {
        version: 1,
        title: "Station",
        units: "metres",
        objects: [
          {
            id: "bench",
            label: "Bench",
            position: [0, 0, 0],
            color: "#FF8500",
          },
          {
            id: "clock",
            label: "Clock",
            position: [-1, 2, 3],
            color: "#FFF7DD",
          },
        ],
      });
      if (!canEdit)
        status.textContent = "An editor can add a scene layout here.";
      return;
    }
    const key = select.value;
    select.replaceChildren(
      ...saved.plan.objects.map(
        (item) => new Option(item.label + " · " + item.id, item.id),
      ),
    );
    if (key) select.value = key;
    form.querySelector("h3").textContent =
      saved.plan.title + " · Revision " + saved.revision;
    button.textContent = "Save object";
    files.replaceChildren();
    download("saved", saved.plan);
    if (saved.previous) download("previous", saved.previous);
    choose();
  }
  let selected;
  select.onchange = () => {
    const next = select.value;
    select.value = selected;
    if (pending()) {
      status.textContent =
        "Save the object or undo your edits before changing objects.";
      return;
    }
    select.value = next;
    choose();
    status.textContent = "";
  };
  async function fingerprint(file) {
    if (!file || !file.size || file.size > 64 * 1024 * 1024)
      throw Error("Choose two nonempty files up to 64 MB each.");
    const hash = await crypto.subtle.digest(
      "SHA-256",
      await file.arrayBuffer(),
    );
    return Array.from(new Uint8Array(hash), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  }
  match.onclick = () => checkFiles(false);
  previous.onclick = () => checkFiles(true);
  async function checkFiles(usePrevious) {
    if (group.disabled || (usePrevious && !saved.previousPair)) return;
    if (pending()) {
      feedback.textContent = "Save your object edits before matching files.";
      return;
    }
    sources.disabled = true;
    previous.disabled = match.disabled = true;
    group.disabled = true;
    feedback.textContent = "Reading files on this device…";
    try {
      const local = [...pair.querySelector("input").files];
      if (local.length !== 2)
        throw Error("Choose one .blend and one .glb file together.");
      const fingerprints = {
        blend: await fingerprint(local.find((f) => /\.blend$/i.test(f.name))),
        glb: await fingerprint(local.find((f) => /\.glb$/i.test(f.name))),
      };
      const prior = saved.previousPair;
      const priorMatch = prior &&
        prior.fingerprints.blend === fingerprints.blend &&
        prior.fingerprints.glb === fingerprints.glb;
      if (usePrevious) {
        feedback.textContent = priorMatch
          ? "Both files match revision " + prior.revision + "."
          : "Files differ from revision " + prior.revision + ". Check the original files.";
      } else if (saved.fingerprints) {
        feedback.textContent =
          saved.fingerprints.blend === fingerprints.blend &&
          saved.fingerprints.glb === fingerprints.glb
            ? "Both files match the saved fingerprints."
            : "Files differ. Keep both originals and check the saved revision.";
      } else if (priorMatch) {
        feedback.textContent = "These files match revision " + prior.revision +
          ". Choose the updated files for the current layout.";
      } else if (prior && (prior.fingerprints.blend === fingerprints.blend ||
          prior.fingerprints.glb === fingerprints.glb)) {
        const type = prior.fingerprints.blend === fingerprints.blend ? ".blend" : ".glb";
        feedback.textContent = "The " + type + " file matches revision " +
          prior.revision + ". Choose the updated source and export.";
      } else if (canEdit) {
        saved = await save({ expectedRevision: saved.revision, fingerprints });
        show();
        feedback.textContent =
          "Fingerprints saved for revision " +
          saved.revision +
          ". Keep the original files.";
      }
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      group.disabled = false;
      sources.disabled = false;
      previous.disabled = match.disabled = false;
    }
  }
  for (const field of [...coords, colour])
    field.oninput = () => {
      draw();
      status.textContent = pending()
        ? "Unsaved object edits. Save before leaving this view."
        : "";
      feedback.textContent = "";
    };
  form.onsubmit = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!canEdit || group.disabled) return;
    if (saved && !pending()) {
      status.textContent = "No object changes to save.";
      return;
    }
    group.disabled = true;
    status.textContent = "Saving…";
    try {
      let change;
      if (saved) {
        change = {
          expectedRevision: saved.revision,
          objectId: current().id,
          position: coords.map((field) => field.valueAsNumber),
          color: colour.value,
        };
      } else {
        const file = input.files[0];
        if (!file || file.size > 32768)
          throw Error("Choose a layout JSON file up to 32 KB.");
        change = { expectedRevision: 0, plan: JSON.parse(await file.text()) };
      }
      saved = await save(change);
      pair.querySelector("input").value = "";
      show();
      status.textContent = "Saved revision " + saved.revision + ".";
      if (button.isConnected) button.focus();
    } catch (error) {
      status.textContent =
        error instanceof SyntaxError
          ? "Choose a valid layout JSON file."
          : error.message;
    } finally {
      group.disabled = false;
    }
  };
  show();
}
