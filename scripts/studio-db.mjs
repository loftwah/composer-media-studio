import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const mode = process.argv[2];
if (!["local", "remote"].includes(mode) || process.argv.length !== 3)
  throw Error("Choose local or remote.");
const config = JSON.parse(
  readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8").replace(
    /^\s*\/\/.*$/gm,
    "",
  ),
);
const [db] = config.d1_databases;
if (!db.database_id || db.migrations_dir !== "migrations")
  throw Error("Review the D1 database and migrations folder.");
execFileSync(
  "pnpm",
  [
    "--dir",
    "cloudflare",
    "exec",
    "cf",
    "d1",
    "migrations",
    "apply",
    db.database_id,
    "--dir",
    "../migrations",
    ...(mode === "local"
      ? ["--mode", "local", "--local", "--persist-to", "../.wrangler/state"]
      : ["--mode", "production"]),
  ],
  { stdio: "inherit" },
);
