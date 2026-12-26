// The owner selects a private Maestro export. Links and paths are never fetched.
type Use = {
  id: string;
  project: string;
  role: string;
  title: string;
  credit: string;
  description: string;
  hidden: boolean;
  version?: string;
  expected?: string;
};
type Row = {
  project: string;
  path: string;
  sha: string;
  state: string;
  uses: Use[];
};
type Export = { revision: string; rows: Row[] };
type RecordState = {
  key: string;
  state: string;
  sha256?: string;
  path?: string;
  title?: string;
  role?: string;
  credit?: string;
  description?: string;
  version?: string;
  sourceId?: string;
};
type Match = {
  sha256: string;
  storage: string;
  copies: number;
  id?: string;
  bytes?: number;
  updatedAt?: number;
};
const schema = "studio/release-check/v1";
const hash = /^[a-f0-9]{64}$/;
const revision = /^[a-f0-9]{40}$/;
const valid = (v: unknown, limit: number): v is string =>
  typeof v === "string" && v.length <= limit;
const stateSet = new Set([
  "listed",
  "changed",
  "missing",
  "remote",
  "unlisted",
  "withdrawn",
]);
function invalid(): never {
  throw Error("Choose an intact release export from Maestro Share.");
}

export function readRelease(value: unknown): Export {
  const data = value as Export;
  if (
    !data ||
    !valid(data.revision, 40) ||
    !revision.test(data.revision) ||
    !Array.isArray(data.rows) ||
    !data.rows.length ||
    data.rows.length > 20000
  )
    invalid();
  for (const row of data.rows) {
    if (
      !row ||
      !valid(row.project, 128) ||
      !/^[a-z0-9_-]+$/i.test(row.project) ||
      !valid(row.path, 2048) ||
      !row.path.startsWith("/") ||
      !stateSet.has(row.state) ||
      !Array.isArray(row.uses) ||
      !valid(row.sha, 64) ||
      (row.sha && !hash.test(row.sha)) ||
      (row.state === "listed" && !row.sha)
    )
      invalid();
    for (const u of row.uses) {
      if (
        !u ||
        u.project !== row.project ||
        typeof u.hidden !== "boolean" ||
        !valid(u.id, 1024) ||
        !u.id ||
        !valid(u.role, 200) ||
        !u.role ||
        !valid(u.title, 512) ||
        !valid(u.credit, 1024) ||
        !valid(u.description, 4096) ||
        (u.version !== undefined && !valid(u.version, 200))
      )
        invalid();
    }
  }
  return data;
}

async function identity(project: string, id: string, role: string) {
  const data = new TextEncoder().encode(JSON.stringify([project, id, role]));
  const bytes = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(bytes)]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
}

function priorRecords(value: unknown, project: string, source: string) {
  const old = value as {
    schema: string;
    project: string;
    source: string;
    revision: string;
    items: RecordState[];
  };
  const records = new Map<string, RecordState>();
  if (value === undefined) return records;
  const fail = () => {
    throw Error("Choose a previous check for this studio and source project.");
  };
  if (
    old?.schema !== schema ||
    old.project !== project ||
    old.source !== source ||
    !valid(old.revision, 40) ||
    !revision.test(old.revision) ||
    !Array.isArray(old.items) ||
    old.items.length > 2000
  )
    fail();
  for (const row of old.items) {
    if (
      !row ||
      !valid(row.key, 64) ||
      !hash.test(row.key) ||
      records.has(row.key) ||
      !(stateSet.has(row.state) || row.state === "absent")
    )
      fail();
    records.set(row.key, row);
  }
  return records;
}

export async function reconcileRelease(
  data: Export,
  source: string,
  project: string,
  prior: unknown,
  signal: AbortSignal,
) {
  const previous = priorRecords(prior, project, source);
  const rows = data.rows.filter((row) => row.project === source);
  if (!project || !rows.length)
    throw Error("Choose a source project and one studio.");
  const current = new Map<string, RecordState>();
  const limits = () => {
    if (current.size > 2000)
      throw Error("Check at most 2,000 source versions at a time.");
  };
  for (const row of rows) {
    for (const u of row.uses) {
      signal.throwIfAborted();
      const key = await identity(source, u.id, u.role);
      if (current.has(key))
        throw Error(
          "Two entries claim the same source and role. Check the release export.",
        );
      const state = u.hidden ? "withdrawn" : row.state;
      if (state === "listed" && u.expected && u.expected !== row.sha) invalid();
      current.set(
        key,
        state === "listed"
          ? {
              key,
              state,
              sha256: row.sha,
              path: row.path,
              title: u.title,
              role: u.role,
              sourceId: u.id,
              credit: u.credit,
              description: u.description,
              version: u.version,
            }
          : { key, state },
      );
      limits();
    }
  }
  for (const key of previous.keys())
    if (!current.has(key)) current.set(key, { key, state: "absent" });
  limits();
  const active = [...current.values()].filter((r) => r.state === "listed");
  const hashes = [...new Set(active.map((r) => r.sha256!))];
  const matches = new Map<string, Match>();
  for (let i = 0; i < hashes.length; i += 36) {
    const fingerprints = hashes.slice(i, i + 36);
    const response = await fetch("/api/library/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal,
      body: JSON.stringify({ project, fingerprints }),
    });
    if (!response.ok)
      throw Error(
        "Studio could not finish the check. Verify your access and try again.",
      );
    const reply = await response.json();
    if (
      reply.projectId !== project ||
      reply.readOnly !== true ||
      !Array.isArray(reply.items) ||
      reply.items.length !== fingerprints.length
    )
      invalid();
    for (const [index, item] of reply.items.entries()) {
      if (
        item?.sha256 !== fingerprints[index] ||
        ![
          "unknown",
          "unmatched",
          "size-matched",
          "size-mismatch",
          "missing",
        ].includes(item.storage)
      )
        invalid();
      matches.set(item.sha256, item);
    }
  }
  signal.throwIfAborted();
  const items = [...current.values()].map((row) => {
    const old = previous.get(row.key);
    const change =
      row.state !== "listed"
        ? row.state
        : !old
          ? "new"
          : old.state !== "listed"
            ? "restored"
            : old.sha256 !== row.sha256
              ? "replaced"
              : old.path !== row.path
                ? "renamed"
                : old.credit !== row.credit ||
                    old.description !== row.description ||
                    old.title !== row.title ||
                    old.version !== row.version
                  ? "updated"
                  : "unchanged";
    return {
      ...row,
      change,
      match: row.sha256 ? matches.get(row.sha256) : undefined,
    };
  });
  return {
    schema,
    revision: data.revision,
    previousRevision: (prior as { revision?: string } | undefined)?.revision,
    checkedAt: new Date().toISOString(),
    source,
    project,
    reuse: "unconfirmed",
    items,
    listed: active.length,
    unlistedPaths: rows.filter((r) => r.state === "unlisted").length,
    uniqueFiles: hashes.length,
    sizeMatched: active.filter(
      (r) => matches.get(r.sha256!)?.storage === "size-matched",
    ).length,
    missingDescriptions: active.filter((r) => !r.description?.trim()).length,
    duplicates: active.length - hashes.length,
  };
}
