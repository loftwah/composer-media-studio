import { useState } from "react";
import {
  directions,
  shotRoles,
  shotPrompt,
  usesImage,
  type DirectionKey,
  type DirectedScene,
  type Shot,
} from "../lib/shot-direction";
import type { MediaAssetV1 } from "./contracts";

type Props = {
  scene: DirectedScene;
  scenes: DirectedScene[];
  images: MediaAssetV1[];
  look?: string;
  edit: (shot: Shot) => void;
  locked: boolean;
  dirty: boolean;
  inspect: () => Promise<{
    model: string;
    body: { duration: string | number };
    revision: number;
    inputSha256: string;
  }>;
};

export function ShotSheet({
  scene,
  scenes,
  images,
  look,
  edit,
  locked,
  dirty,
  inspect,
}: Props) {
  const shot = scene.shot ?? {};
  const planning = shot.planning ?? [];
  const [receipt, setReceipt] = useState<Awaited<
    ReturnType<Props["inspect"]>
  > | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [role, setRole] = useState<(typeof shotRoles)[number]>("location");
  const reference = images.find((a) => a.id === scene.referenceAssetId);
  const prompt = shotPrompt(scene, look);
  function picture(a: MediaAssetV1) {
    return (
      <figure>
        <a href={a.file} target="_blank" rel="noreferrer">
          <img alt={a.title} src={a.file} loading="lazy" />
        </a>
        <figcaption>
          {a.title} ·{" "}
          {a.width && a.height ? a.width + " × " + a.height : "Open original"} ·
          Scenes {usesImage(scenes, a.id).join(", ")}
        </figcaption>
      </figure>
    );
  }
  async function check() {
    setChecking(true);
    setReceipt(null);
    setError("");
    try {
      setReceipt(await inspect());
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setChecking(false);
    }
  }
  return (
    <details className="shot-sheet">
      <summary>Stage this shot and check the request</summary>
      <p>
        Only the reference still goes to the video model. Check both sides of the room,
        faces and props before you prepare a take.
      </p>
      {reference ? (
        picture(reference)
      ) : (
        <p>Select a reference still below to see the opening frame.</p>
      )}
      <fieldset disabled={locked}>
        <label>
          Starting frame
          <select
            value={shot.frame ?? ""}
            onChange={(e) =>
              edit({
                ...shot,
                frame: (e.target.value || undefined) as Shot["frame"],
              })
            }
          >
            <option value="">Unspecified</option>
            <option value="plate">Empty location plate</option>
            <option value="staged">Staged frame</option>
          </select>
        </label>
        <label>
          Frame problem · private
          <input
            maxLength={240}
            placeholder="The window belongs on the left"
            value={shot.defect ?? ""}
            onChange={(e) => edit({ ...shot, defect: e.target.value })}
          />
        </label>
        <div className="shot-fields">
          {Object.entries(directions).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                maxLength={240}
                value={shot[key as DirectionKey] ?? ""}
                onChange={(e) => edit({ ...shot, [key]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <strong>Planning images · excluded from the request</strong>
        <div className="shot-fields">
          <label>
            Use image for
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as typeof role)}
            >
              {shotRoles.map((r) => (
                <option value={r} key={r}>
                  {r.replace("_", " ")}
                </option>
              ))}
            </select>
          </label>
          <label>
            Add planning image
            <select
              disabled={planning.length >= 13}
              value=""
              onChange={(e) => {
                const image = images.find((a) => a.id === e.target.value);
                if (image)
                  edit({
                    ...shot,
                    planning: [
                      ...planning,
                      { role, assetId: image.id, sha256: image.sha256 },
                    ],
                  });
              }}
            >
              <option value="">Choose from this project</option>
              {images
                .filter(
                  (a) =>
                    !planning.some(
                      (r) => r.assetId === a.id && r.role === role,
                    ),
                )
                .map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.title}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <div className="shot-fields">
          {planning.map((r, i) => {
            const image = images.find(
              (a) => a.id === r.assetId && a.sha256 === r.sha256,
            );
            return (
              <div key={i}>
                {image ? picture(image) : <p>Image changed or unavailable.</p>}
                <button
                  type="button"
                  className="quiet"
                  onClick={() =>
                    edit({
                      ...shot,
                      planning: planning.filter((_, n) => i !== n),
                    })
                  }
                >
                  Remove {r.role.replace("_", " ")} image {i + 1}
                </button>
              </div>
            );
          })}
        </div>
      </fieldset>
      <h4>Video prompt</h4>
      <p className="shot-prompt">{prompt || "Write a direction to start."}</p>
      {prompt.length > 1800 ? (
        <p role="alert">Shorten the prompt to 1,800 characters.</p>
      ) : (
        !shot.end && (
          <p className="small">
            For a cleaner cut, describe the last visible action.
          </p>
        )
      )}
      <button
        type="button"
        className="secondary"
        disabled={
          dirty ||
          !reference ||
          !scene.direction.trim() ||
          prompt.length > 1800 ||
          checking
        }
        onClick={() => void check()}
      >
        {checking ? "Checking frame…" : "Check saved request"}
      </button>
      <p className="small">
        This checks the starting file and selected model without contacting the
        provider. The image ID and checksum stand in for the file. Changing
        settings in Create changes the request.
      </p>
      {dirty ? (
        <p>Save scene changes before checking.</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        receipt && (
          <>
            <p role="status">
              Revision {receipt.revision} · {receipt.model} ·{" "}
              {receipt.body.duration}s · one image
            </p>
            <details>
              <summary>Inspect exact request and source checksums</summary>
              <pre>{JSON.stringify(receipt, null, 2)}</pre>
            </details>
          </>
        )
      )}
    </details>
  );
}
