import { useEffect, useRef, useState } from "react";
import {
  copySlice,
  cutPlan,
  readCutList,
  type Cut,
  type Slice,
} from "./audio-cuts";
import { encodeWav } from "../../public/wav.js";
import { sha256Hex } from "../lib/util.mjs";
import { createZip, ZIP_MIME, type ZipEntryInput } from "./image-zip";

type Save = {
  peaks: number[];
  wav: string;
  zip: string;
  list: string;
  cuts: Cut[];
};
export function AudioCutList({
  file,
  source,
  selection,
  load,
  locked,
  stop,
}: {
  file: File;
  source: AudioBuffer;
  selection: Slice;
  load: (cut: Cut) => void;
  locked: boolean;
  stop: () => void;
}) {
  const [cuts, setCuts] = useState<Cut[]>([]);
  const [history, setHistory] = useState<Cut[][]>([]);
  const [edit, setEdit] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Save | null>(null);
  const [position, setPosition] = useState(0);
  const wave = useRef<HTMLCanvasElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const alive = useRef(true);
  const pending = busy || locked;
  const plan = cuts.length ? cutPlan(cuts, source) : null;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (saved)
        for (const url of [saved.wav, saved.zip, saved.list])
          URL.revokeObjectURL(url);
    },
    [saved],
  );
  useEffect(() => {
    const canvas = wave.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !saved || saved.cuts !== cuts) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#fff";
    saved.peaks.forEach((peak, x) =>
      context.fillRect(
        x,
        ((1 - peak) * canvas.height) / 2,
        1,
        Math.max(1, peak * canvas.height),
      ),
    );
  }, [saved, cuts]);
  const fingerprint = async () =>
    sha256Hex(new Uint8Array(await file.arrayBuffer()));
  function reset() {
    setEdit(null);
    setName("");
  }
  function replace(next: Cut[], message: string) {
    player.current?.pause();
    setHistory([...history.slice(-19), cuts]);
    setCuts(next);
    reset();
    setNote(message);
  }
  function commit() {
    const cut = {
      ...selection,
      name: name.trim() || `Cut ${(edit ?? cuts.length) + 1}`,
    };
    const next = [...cuts];
    next[edit ?? next.length] = cut;
    try {
      replace(
        cutPlan(next, source).rows.map((r) => r.cut),
        edit === null ? "Selection added." : "Cut updated.",
      );
    } catch (e) {
      setNote((e as Error).message);
    }
  }
  async function open(input: File | undefined) {
    if (!input || pending) return;
    setBusy(true);
    try {
      if (input.size > 16384) throw Error("Choose an edit list under 16 KB.");
      const next = readCutList(await input.text(), await fingerprint(), source);
      if (alive.current)
        replace(
          next,
          "Edit list restored. Undo change returns to the previous list.",
        );
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function make() {
    if (!plan || pending || edit !== null) return;
    setBusy(true);
    stop();
    player.current?.pause();
    setNote("Preparing the sequence on this device…");
    try {
      const sha256 = await fingerprint();
      if (!alive.current) return;
      const { sampleRate, numberOfChannels } = source;
      const joined = new AudioBuffer({
        length: plan.frames,
        numberOfChannels,
        sampleRate,
      });
      const entries: ZipEntryInput[] = [];
      for (const [i, { first, count, offset, cut }] of plan.rows.entries()) {
        copySlice(source, joined, first, count, offset, cut);
        const single = new AudioBuffer({
          length: count,
          numberOfChannels,
          sampleRate,
        });
        for (let c = 0; c < numberOfChannels; c++)
          single.copyToChannel(
            joined.getChannelData(c).subarray(offset, offset + count),
            c,
          );
        const stem =
          cut.name.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "") ||
          "cut";
        entries.push({
          name: String(i + 1).padStart(2, "0") + "-" + stem + ".wav",
          data: await encodeWav(single).arrayBuffer(),
        });
      }
      const list = JSON.stringify(
        {
          schema: "media-studio/audio-cuts",
          version: 1,
          sha256,
          sampleRate,
          cuts,
        },
        null,
        2,
      );
      const wav = encodeWav(joined);
      entries.push(
        { name: "sequence.wav", data: await wav.arrayBuffer() },
        { name: "edits.json", data: list },
      );
      if (!alive.current) return;
      const bundle = createZip(entries);
      if (!bundle.ok) throw Error(bundle.error);
      setPosition(0);
      const peaks = new Array<number>(1024).fill(0);
      for (let c = 0; c < numberOfChannels; c++) {
        const data = joined.getChannelData(c);
        for (let i = 0; i < data.length; i++) {
          const x = Math.floor((i * peaks.length) / data.length);
          peaks[x] = Math.max(peaks[x], Math.abs(data[i]));
        }
      }
      setSaved({
        peaks,
        cuts,
        wav: URL.createObjectURL(wav),
        list: URL.createObjectURL(
          new Blob([list], { type: "application/json" }),
        ),
        zip: URL.createObjectURL(
          new Blob([bundle.bytes.buffer as ArrayBuffer], { type: ZIP_MIME }),
        ),
      });
      setNote(
        "Ready. Save the edit list to reopen these cuts with the same recording.",
      );
    } catch {
      setNote(
        "Could not assemble these cuts. Try fewer or shorter selections.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="audio-cuts" id="audio-cuts">
      <summary>Join selections and save separate WAVs</summary>
      <div className="cut-body">
        <p className="trim-note">
          Set a range and fades above, then add it here. Arrange up to 12 cuts
          in 60 seconds. Save before changing recordings.
        </p>
        <div className="cut-add">
          <label>
            Cut name
            <input
              maxLength={48}
              value={name}
              disabled={pending}
              placeholder={`Cut ${(edit ?? cuts.length) + 1}`}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <button type="button" disabled={pending} onClick={commit}>
            {edit === null ? "Add selection" : "Update cut"}
          </button>
          {edit !== null && (
            <button type="button" className="secondary" onClick={reset}>
              Cancel edit
            </button>
          )}
        </div>
        {plan && (
          <>
            <strong>
              {cuts.length} of 12 cuts ·{" "}
              {(plan.frames / source.sampleRate).toFixed(2)} s
            </strong>
            <div className="audio-sequence-strip" aria-hidden="true">
              {plan.rows.map(({ count }, i) => (
                <span key={i} style={{ flex: count }}>
                  {i + 1}
                </span>
              ))}
              {saved?.cuts === cuts && (
                <canvas ref={wave} width={1024} height={78} />
              )}
              {saved?.cuts === cuts && (
                <b
                  style={{
                    left:
                      Math.min(
                        100,
                        ((position * source.sampleRate) / plan.frames) * 100,
                      ) + "%",
                  }}
                />
              )}
            </div>
            <ol>
              {plan.rows.map(({ cut, count, offset }, i) => (
                <li key={i} aria-current={edit === i ? "true" : undefined}>
                  <div>
                    <strong>
                      {i + 1}. {cut.name}
                    </strong>
                    <p>
                      Source {cut.start.toFixed(2)}–{cut.end.toFixed(2)} s ·{" "}
                      {(count / source.sampleRate).toFixed(2)} s
                    </p>
                    {(cut.fadeIn > 0 || cut.fadeOut > 0 || cut.lowCut) && (
                      <p>
                        Fade in {cut.fadeIn} s · Out {cut.fadeOut} s
                        {cut.lowCut ? " · Low cut" : ""}
                      </p>
                    )}
                  </div>
                  <div className="cut-actions">
                    {saved?.cuts === cuts && (
                      <button
                        type="button"
                        className="secondary"
                        aria-label={"Seek to " + cut.name}
                        onClick={() => {
                          if (player.current) {
                            player.current.currentTime =
                              offset / source.sampleRate;
                            player.current.focus();
                          }
                        }}
                      >
                        {(offset / source.sampleRate).toFixed(2)} s
                      </button>
                    )}
                    <button
                      type="button"
                      className="secondary"
                      aria-label={"Edit " + cut.name}
                      disabled={pending || edit !== null}
                      onClick={() => {
                        player.current?.pause();
                        load(cut);
                        setName(cut.name);
                        setEdit(i);
                        setNote(
                          "Adjust the selection above, then choose Update cut.",
                        );
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      aria-label={"Move " + cut.name + " earlier"}
                      disabled={pending || i === 0 || edit !== null}
                      onClick={() => {
                        const next = [...cuts];
                        [next[i - 1], next[i]] = [next[i], next[i - 1]];
                        replace(next, cut.name + " moved earlier.");
                      }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      aria-label={"Move " + cut.name + " later"}
                      disabled={
                        pending || i === cuts.length - 1 || edit !== null
                      }
                      onClick={() => {
                        const next = [...cuts];
                        [next[i + 1], next[i]] = [next[i], next[i + 1]];
                        replace(next, cut.name + " moved later.");
                      }}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      aria-label={"Remove " + cut.name}
                      disabled={pending || edit !== null}
                      onClick={() =>
                        replace(
                          cuts.filter((_, j) => j !== i),
                          cut.name + " removed.",
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </>
        )}
        <div className="cut-actions">
          {plan && (
            <button
              type="button"
              disabled={pending || edit !== null}
              onClick={() => void make()}
            >
              Make sequence
            </button>
          )}
          {!!history.length && (
            <button
              type="button"
              disabled={pending || edit !== null}
              className="secondary"
              onClick={() => {
                player.current?.pause();
                setCuts(history.at(-1)!);
                setHistory(history.slice(0, -1));
                setNote("Change undone.");
              }}
            >
              Undo change
            </button>
          )}
        </div>
        <p role="status">{note}</p>
        {saved && (
          <>
            {saved.cuts !== cuts && (
              <strong>
                Previous sequence. Make the sequence again to include your
                changes.
              </strong>
            )}
            <audio
              ref={player}
              src={saved.wav}
              aria-label="Joined audio"
              controls
              onPlay={stop}
              onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
            />
            <div className="cut-actions">
              <a href={saved.wav} download="sequence.wav">
                Save sequence WAV
              </a>
              <a href={saved.zip} download="cuts.zip">
                Save all cuts (ZIP)
              </a>
              <a href={saved.list} download="edits.json">
                Save edit list
              </a>
            </div>
          </>
        )}
        <label className="trim-file">
          Open edit list
          <input
            type="file"
            accept=".json,application/json"
            disabled={pending || edit !== null}
            onChange={(e) => {
              void open(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      </div>
    </details>
  );
}
