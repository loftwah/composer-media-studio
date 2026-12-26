import { useState, useRef, useEffect } from "react";
import { composerShare } from "../lib/composer-share.ts";
import { readRelease, reconcileRelease } from "./release-files.ts";

async function read(file: File) {
  if (file.size > 8 * 1024 * 1024)
    throw Error("Choose a JSON file up to 8 MiB.");
  try {
    return JSON.parse(await file.text());
  } catch {
    throw Error("Choose a valid JSON file.");
  }
}

const names: Record<string, string> = {
  "size-matched": "Saved size matches",
  "size-mismatch": "Size differs",
  missing: "Original missing",
  unknown: "Storage unavailable",
  unmatched: "No saved record",
};

export function ReleaseCheck({
  project,
  find,
}: {
  project: string;
  find: (query: string) => void;
}) {
  const [data, setData] = useState<ReturnType<typeof readRelease>>();
  const [prior, setPrior] = useState<File>();
  const [source, setSource] = useState("");
  const [report, setReport] =
    useState<Awaited<ReturnType<typeof reconcileRelease>>>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [url, setUrl] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!report) {
      setUrl("");
      return;
    }
    const link = URL.createObjectURL(
      new Blob([JSON.stringify(report)], { type: "application/json" }),
    );
    setUrl(link);
    return () => URL.revokeObjectURL(link);
  }, [report]);
  function reset() {
    active.current?.abort();
    setReport(undefined);
    setMessage("");
    setFilter("");
    setBusy(false);
    return (active.current = new AbortController());
  }
  async function load(file?: File) {
    const { signal } = reset();
    setData(undefined);
    setSource("");
    if (!file) return;
    try {
      const value = readRelease(await read(file));
      if (!signal.aborted) setData(value);
    } catch (error) {
      if (!signal.aborted)
        setMessage(
          error instanceof Error ? error.message : "Check the release file.",
        );
    }
  }
  async function run() {
    if (!data || !source) return;
    const { signal } = reset();
    setBusy(true);
    try {
      const result = await reconcileRelease(
        data,
        source,
        project,
        prior ? await read(prior) : undefined,
        signal,
      );
      if (!signal.aborted) setReport(result);
    } catch (error) {
      if (!signal.aborted)
        setMessage(
          error instanceof TypeError
            ? "Check your connection and try again."
            : error instanceof Error
              ? error.message
              : "Try again.",
        );
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  const choices = [...new Set(data?.rows.map((row) => row.project))].sort();
  const results =
    report?.items.filter(
      (r) => !filter || filter === (r.match?.storage ?? r.state),
    ) ?? [];
  return (
    <details className="release-check">
      <summary>Check a Maestro release</summary>
      {!project ? (
        <p>
          Choose a studio above to compare a release with its saved originals.
        </p>
      ) : (
        <>
          <p>
            Choose a{" "}
            <a href={composerShare + "/library/coverage?download=1"}>
              private release export
            </a>{" "}
            from Maestro Share. Only listed file fingerprints go to the selected
            studio. The export and previous check stay on this device.
          </p>
          <div className="release-fields">
            <label>
              Release JSON
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => void load(e.target.files?.[0])}
              />
            </label>
            <label>
              Source project
              <select
                value={source}
                disabled={!data}
                onChange={(e) => {
                  reset();
                  setSource(e.target.value);
                }}
              >
                <option value="">Choose a project</option>
                {choices.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label>
              Previous check (optional)
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  reset();
                  setPrior(e.target.files?.[0]);
                }}
              />
            </label>
          </div>
          {data && (
            <p>
              Release <code>{data.revision.slice(0, 12)}</code>. Use the latest
              export to check what is still listed.
            </p>
          )}
          <button disabled={!source || busy} onClick={() => void run()}>
            Check saved files
          </button>
          {busy && (
            <button className="secondary" onClick={() => reset()}>
              Cancel check
            </button>
          )}
          <p role="status">
            {busy
              ? "Checking the newest saved copy of each file…"
              : message ||
                (report
                  ? `${report.sizeMatched} of ${report.listed} listed uses match a saved fingerprint and size.`
                  : "")}
          </p>
          {report && (
            <>
              <p>
                {report.uniqueFiles} distinct fingerprints · {report.duplicates}{" "}
                repeated uses · {report.missingDescriptions} missing
                descriptions · {report.unlistedPaths} unlisted paths excluded.
              </p>
              <p>
                Only the newest copy’s storage size was checked. Verify the
                original and confirm reuse rights separately. Keep this report
                private.
              </p>
              {url && (
                <a
                  className="button secondary"
                  href={url}
                  download={
                    "studio-release-" + report.revision.slice(0, 12) + ".json"
                  }
                >
                  Download private check
                </a>
              )}
              <label>
                Show results
                <select
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="">All ({report.items.length})</option>
                  {[
                    ...new Set(
                      report.items.map((r) => r.match?.storage ?? r.state),
                    ),
                  ].map((k) => (
                    <option key={k} value={k}>
                      {names[k] ?? k} (
                      {
                        report.items.filter(
                          (r) => (r.match?.storage ?? r.state) === k,
                        ).length
                      }
                      )
                    </option>
                  ))}
                </select>
              </label>
              <ul>
                {results.slice(0, 36).map((r) => (
                  <li key={r.key}>
                    {r.match ? (
                      <>
                        <strong>
                          {r.title} · {r.role}
                        </strong>
                        <br />
                        {r.path} · {r.change} · {names[r.match.storage]}
                        <br />
                        {r.credit || "No credit supplied"}
                        {r.match.copies > 0 && (
                          <button
                            className="secondary"
                            onClick={() => find("sha256:" + r.sha256)}
                          >
                            Find saved copies ({r.match.copies})
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        Source {r.key.slice(0, 12)} · {r.state}
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {results.length > 36 && (
                <p>Showing the first 36. Download the check for all results.</p>
              )}
            </>
          )}
        </>
      )}
    </details>
  );
}
