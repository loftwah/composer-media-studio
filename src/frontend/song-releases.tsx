import { useEffect, useRef, useState } from "react";
import type { MediaAssetV1 } from "./contracts";

type Plan = {
  id: string;
  revision: number;
  title: string;
  songAssetId: string;
  songSha256: string;
};
type Track = {
  workId: string;
  workRevision: number;
  planId: string;
  revision: number;
  title: string;
};
type Draft = {
  title: string;
  artist: string;
  edition: string;
  kind: string;
  coverId: string | null;
  tracks: Track[];
};
type Entry = {
  releaseId: string;
  revision: number;
  state: string;
  title: string;
};
type Snapshot = Entry & {
  schema: "studio.release/1";
  projectId: string;
  availability: string;
  ready: boolean;
  reason: string;
  spec: Omit<Draft, "tracks" | "coverId"> & {
    tracks: (Track & {
      assetId: string;
      sha256: string;
      durationMs: number | null;
    })[];
    cover: { id: string; sha256: string } | null;
  };
  history: Entry[];
};
const newDraft = (): Draft => ({
  title: "",
  artist: "",
  edition: "Original",
  kind: "single",
  coverId: null,
  tracks: [],
});
const edit = (r: Snapshot): Draft => ({
  ...newDraft(),
  title: r.spec.title,
  artist: r.spec.artist,
  edition: r.spec.edition,
  kind: r.spec.kind,
  coverId: r.spec.cover?.id ?? null,
  tracks: r.spec.tracks.map(
    ({ planId, revision, title, workId, workRevision }) => ({
      workId,
      workRevision,
      planId,
      revision,
      title,
    }),
  ),
});

function CatalogueReference() {
  const [reference, setReference] = useState("");
  async function inspect(file: File) {
    try {
      if (file.size > 32768) throw Error();
      const { title, album, artist, year } = JSON.parse(await file.text());
      if (
        ![title, album, artist].every(
          (v) => typeof v === "string" && v.trim() && v.length <= 160,
        )
      )
        throw Error();
      setReference(
        [title, artist, album, ...(Number.isInteger(year) ? [year] : [])].join(
          " · ",
        ),
      );
    } catch {
      setReference(
        "Choose a LoftwahFM .id3.json file up to 32 KiB with a title, artist and album.",
      );
    }
  }
  return (
    <details>
      <summary>Compare an existing LoftwahFM track</summary>
      <p>
        Open an ID3 sidecar to check the credits here. Nothing from it is
        uploaded or saved.
      </p>
      <label>
        Local .id3.json file
        <input
          type="file"
          accept=".json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void inspect(f);
          }}
        />
      </label>
      <p role="status">{reference}</p>
    </details>
  );
}

export function SongReleases({
  projectId,
  plans,
  assets,
  canEdit,
  canPublish,
}: {
  projectId: string;
  plans: Plan[];
  assets: MediaAssetV1[];
  canEdit: boolean;
  canPublish?: boolean;
}) {
  const panel = useRef<HTMLDetailsElement>(null);
  const link = useRef<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const value = params.get("release");
    if (panel.current && value && /^rel_[0-9a-f]{32}$/.test(value)) {
      link.current = value;
      panel.current.open = true;
      panel.current.scrollIntoView({ block: "start" });
    }
  }, []);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [saved, setSaved] = useState<Snapshot>();
  const [draft, setDraft] = useState(newDraft);
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [problem, setProblem] = useState("");
  const [reason, setReason] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const [freshId, setFreshId] = useState(() =>
    crypto.randomUUID().replaceAll("-", ""),
  );
  const base =
    "/api/projects/" + encodeURIComponent(projectId) + "/song-releases";
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(saved ? edit(saved) : newDraft());
  const locked = !canEdit || busy || saved?.state === "proposed";
  const target = saved?.releaseId ?? "rel_" + freshId;
  const cover = assets.find(
    (a) =>
      a.kind === "image" &&
      a.id === draft.coverId &&
      (!saved?.spec.cover ||
        saved.spec.cover.id !== a.id ||
        a.sha256 === saved.spec.cover.sha256),
  );
  const available = plans.filter(
    (p) => !draft.tracks.some((t) => t.planId === p.id),
  );
  async function request(path = "", data?: object) {
    const res = await fetch(base + path, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      ...(data
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(data),
          }
        : {}),
    });
    const result = await res.json();
    if (!res.ok)
      throw Error(result.error?.message || "Could not open this release.");
    return result;
  }
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    setProblem("");
    try {
      await work();
    } catch (error) {
      setProblem(
        error instanceof Error && error.name === "Error"
          ? error.message
          : "Connection interrupted. Refresh the list and check the saved revision before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function list() {
    const result = await request();
    setEntries(result.releases);
    if (result.more) setNotice("Showing the latest 50 releases.");
  }
  function open(next?: Snapshot) {
    setSaved(next);
    setDraft(next ? edit(next) : newDraft());
    setReason("");
    setConfirmed(false);
    if (!next) setFreshId(crypto.randomUUID().replaceAll("-", ""));
    if (next)
      setEntries((prev) => [
        next,
        ...prev.filter((r) => r.releaseId !== next.releaseId),
      ]);
  }
  function choose(id: string) {
    if (
      dirty &&
      !window.confirm(
        "Discard unsaved changes to the track list and release details?",
      )
    )
      return;
    void run(async () => open(id ? await request("/" + id) : undefined));
  }
  function change(action: string, extra: object = {}) {
    void run(async () => {
      const r = await request("", {
        releaseId: target,
        expectedRevision: saved?.revision ?? 0,
        action,
        ...extra,
      });
      open(r);
      setNotice("Saved revision " + r.revision + ". No files were published.");
    });
  }
  function download() {
    if (!saved) return;
    void run(async () => {
      const latest: Snapshot = await request("/" + target);
      if (latest.revision !== saved.revision || latest.ready !== saved.ready)
        throw Error(
          "This release changed. Reopen the saved revision before exporting.",
        );
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify(latest, null, 2)], {
          type: "application/json",
        }),
      );
      a.download = target + "-r" + latest.revision + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      setNotice(
        "Private metadata only. Recheck approval in Studio before using a downloaded copy.",
      );
    });
  }
  function move(index: number, delta: number) {
    const tracks = draft.tracks.slice();
    const [t] = tracks.splice(index, 1);
    if (delta) tracks.splice(index + delta, 0, t);
    setDraft({ ...draft, tracks });
  }
  return (
    <details
      ref={panel}
      className="music-release"
      onToggle={(e) => {
        if (!e.currentTarget.open || busy) return;
        const requested = link.current;
        link.current = null;
        void run(async () => {
          await list();
          if (!requested) return;
          const current = await request("/" + requested);
          open(current);
          if (
            String(current.revision) !==
            new URLSearchParams(location.search).get("revision")
          )
            setNotice(
              "The saved revision differs from the link. Check the latest details.",
            );
        });
      }}
    >
      <summary>Music releases</summary>
      <p>
        Choose recordings from saved song plans. Each release keeps its own
        track order and cover. The original files stay in the library. For
        another take of the same song, choose the original plan as the song
        credit source.
      </p>
      <fieldset disabled={busy}>
        <label>
          Saved releases
          <select
            value={saved?.releaseId ?? ""}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">New release</option>
            {entries.map((r) => (
              <option key={r.releaseId} value={r.releaseId}>
                {r.title} · {r.state} · r{r.revision}
              </option>
            ))}
          </select>
        </label>
        <div className="row">
          <button
            className="secondary"
            type="button"
            onClick={() => void run(list)}
          >
            Refresh list
          </button>
          {saved && (
            <button
              className="secondary"
              type="button"
              onClick={() => choose(target)}
            >
              Reopen saved release
            </button>
          )}
        </div>
      </fieldset>
      {busy && <p role="status">Checking release…</p>}
      {problem && <p role="alert">{problem}</p>}
      {notice && <p role="status">{notice}</p>}
      {saved && (
        <div className="music-record">
          <strong>
            {saved.title} · {saved.state} · r{saved.revision}
          </strong>
          <p>{saved.reason}</p>
          <p>
            {saved.ready
              ? "Approved for private handoff."
              : saved.availability === "present"
                ? "Private. No export approval."
                : "Source check · " +
                  saved.availability +
                  ". Review the saved versions and files."}
          </p>
        </div>
      )}
      <CatalogueReference />
      <fieldset disabled={locked}>
        <div className="music-fields">
          <label>
            Release title
            <input
              maxLength={120}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <label>
            Artist credit
            <input
              maxLength={120}
              value={draft.artist}
              onChange={(e) => setDraft({ ...draft, artist: e.target.value })}
            />
          </label>
          <label>
            Edition
            <input
              maxLength={120}
              value={draft.edition}
              onChange={(e) => setDraft({ ...draft, edition: e.target.value })}
            />
          </label>
          <label>
            Release type
            <select
              value={draft.kind}
              onChange={(e) => setDraft({ ...draft, kind: e.target.value })}
            >
              <option value="single">Single</option>
              <option value="ep">EP</option>
              <option value="album">Album</option>
              <option value="compilation">Compilation</option>
            </select>
          </label>
        </div>
        <label>
          Cover
          <select
            value={draft.coverId ?? ""}
            onChange={(e) =>
              setDraft({ ...draft, coverId: e.target.value || null })
            }
          >
            <option value="">No cover yet</option>
            {draft.coverId && !cover && (
              <option value={draft.coverId}>Check the saved cover</option>
            )}
            {assets
              .filter((a) => a.kind === "image")
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
          </select>
        </label>
        {cover && (
          <img
            loading="lazy"
            className="music-cover"
            src={cover.file}
            alt={cover.title}
          />
        )}
        <label>
          Add a saved song
          <select
            value=""
            disabled={!available.length || draft.tracks.length >= 16}
            onChange={(e) => {
              const p = plans.find((p) => p.id === e.target.value);
              if (p)
                setDraft({
                  ...draft,
                  tracks: [
                    ...draft.tracks,
                    {
                      workId: p.id,
                      workRevision: p.revision,
                      planId: p.id,
                      revision: p.revision,
                      title: p.title,
                    },
                  ],
                });
            }}
          >
            <option value="">
              {!plans.length
                ? "Save a song plan below first"
                : "Choose a recording"}
            </option>
            {available.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} · r{p.revision}
              </option>
            ))}
          </select>
        </label>
      </fieldset>
      <ol>
        {draft.tracks.map((track, i) => {
          const p = plans.find(
            (p) => p.id === track.planId && p.revision === track.revision,
          );
          const audio =
            p &&
            assets.find(
              (a) =>
                a.kind === "audio" &&
                a.id === p.songAssetId &&
                a.sha256 === p.songSha256,
            );
          return (
            <li key={track.planId}>
              <label>
                Track {i + 1} title
                <input
                  disabled={locked}
                  value={track.title}
                  maxLength={120}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      tracks: draft.tracks.map((t) =>
                        t === track ? { ...t, title: e.target.value } : t,
                      ),
                    })
                  }
                />
              </label>
              <label>
                Song credit source
                <select
                  value={track.workId}
                  disabled={locked}
                  onChange={(e) => {
                    const work = plans.find((p) => p.id === e.target.value);
                    if (work)
                      setDraft({
                        ...draft,
                        tracks: draft.tracks.map((t) =>
                          t === track
                            ? {
                                ...t,
                                workId: work.id,
                                workRevision: work.revision,
                              }
                            : t,
                        ),
                      });
                  }}
                >
                  {plans.map((song) => (
                    <option key={song.id} value={song.id}>
                      {song.title} · r{song.revision}
                    </option>
                  ))}
                </select>
              </label>
              {audio ? (
                <>
                  <p>
                    {audio.title} · r{track.revision} ·{" "}
                    {audio.sha256.slice(0, 12)}
                  </p>
                  <audio
                    preload="none"
                    controls
                    src={audio.file}
                    aria-label={"Listen to " + track.title}
                  />
                </>
              ) : (
                <p>
                  Saved source unavailable or changed. Remove this track and
                  choose the current plan.
                </p>
              )}
              {!locked && (
                <div className="row">
                  <button
                    type="button"
                    className="secondary"
                    disabled={!i}
                    onClick={() => move(i, -1)}
                  >
                    Move up
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={i === draft.tracks.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    Move down
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => move(i, 0)}
                  >
                    Remove track
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {!locked && (
        <button
          type="button"
          disabled={
            !dirty ||
            !draft.tracks.length ||
            ![
              draft.artist,
              draft.title,
              draft.edition,
              ...draft.tracks.map((t) => t.title),
            ].every((s) => s.trim())
          }
          onClick={() => change("save", { spec: draft })}
        >
          Save private draft
        </button>
      )}
      {saved && !dirty && (
        <fieldset disabled={busy}>
          {canEdit && saved.state === "proposed" && (
            <>
              <label>
                Reason for declining
                <input
                  maxLength={120}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button
                className="secondary"
                type="button"
                disabled={!reason.trim()}
                onClick={() => change("decline", { reason })}
              >
                Decline proposal
              </button>
            </>
          )}
          {canPublish &&
            canEdit &&
            saved.availability === "present" &&
            ["draft", "proposed"].includes(saved.state) && (
              <>
                <label className="song-check">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />{" "}
                  I have permission to hand off these recordings and artwork.
                </label>
                <button
                  type="button"
                  disabled={!confirmed}
                  onClick={() => change("approve", { rightsConfirmed: true })}
                >
                  Approve private handoff
                </button>
              </>
            )}
          {canPublish && canEdit && saved.state !== "withdrawn" && (
            <button
              className="secondary"
              type="button"
              onClick={() => change("withdraw")}
            >
              Withdraw handoff permission
            </button>
          )}
          <button type="button" className="secondary" onClick={download}>
            Download private release record
          </button>
          <p>
            Open the record in Images &amp; video in EmDash. Check its recording
            hashes before preparing files for LoftwahFM or Share. This record
            contains no media and grants no rights.
          </p>
          {canEdit &&
            saved.state !== "proposed" &&
            saved.history.length > 1 && (
              <details>
                <summary>Previous revisions</summary>
                {saved.history.slice(1).map((r) => (
                  <p key={r.revision}>
                    {r.title} · r{r.revision} · {r.state}{" "}
                    <button
                      className="secondary"
                      type="button"
                      onClick={() =>
                        change("restore", { fromRevision: r.revision })
                      }
                    >
                      Restore as draft
                    </button>
                  </p>
                ))}
              </details>
            )}
        </fieldset>
      )}
    </details>
  );
}
