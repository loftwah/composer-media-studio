// Keep already-open ac2d2b7 tabs working across the image entry split.
// Remove after 2026-12-29. Never serve the old home entry, styles or HTML.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const previous = "ac2d2b773ea98bcbc6bfa37bcb2f7df728a318dd";
const pinned =
  "681d9e6d41d61a5613112d4821cac68d0eb8850e2257ba5bbc499a2ab01a6376";
const cutoff = Date.parse("2026-12-29T01:20:00Z");

export function retainedChunks(output, now = Date.now()) {
  if (now >= cutoff) return [];
  const files = new Map();
  for (const item of output) {
    if (
      item.type === "chunk" &&
      !item.isEntry &&
      /^[\w-]+-[\w-]{8}\.js$/.test(item.fileName)
    )
      files.set(item.fileName, Buffer.from(item.code));
  }
  const digest = createHash("sha256");
  for (const name of [...files.keys()].sort()) {
    digest.update(name + "\0");
    digest.update(createHash("sha256").update(files.get(name)).digest());
  }
  if (digest.digest("hex") !== pinned)
    throw new Error("Previous chunk graph differs");
  return [...files];
}

export async function bridgeImageSplit() {
  if (Date.now() >= cutoff) return;
  let chunks;
  try {
    // The only source module changed by the split in the previous graph.
    // Read that file as text. No prior config, executable, client or plugin runs.
    const source = execFileSync(
      "git",
      ["show", previous + ":src/frontend/images.tsx"],
      {
        encoding: "utf8",
        env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
      },
    );
    const { build } = await import("vite");
    const images = resolve("src/frontend/images.tsx");
    const result = await build({
      configFile: false,
      envFile: false,
      publicDir: false,
      logLevel: "error",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      plugins: [
        (await import("@tailwindcss/vite")).default(),
        {
          name: "image-entry-bridge",
          enforce: "pre",
          load: (id) => (id === images ? source : undefined),
        },
      ],
      build: {
        write: false,
        minify: true,
        lib: {
          entry: "src/frontend/home.tsx",
          formats: ["es"],
          fileName: () => "home.js",
          cssFileName: "home",
        },
      },
    });
    chunks = retainedChunks(
      (Array.isArray(result) ? result[0] : result).output,
    );
  } catch {
    console.warn(
      "Skipped old image chunks. The pinned frontend could not be reproduced.",
    );
    return;
  }
  return addMissing(chunks, "public/creative");
}

export function addMissing(chunks, directory) {
  const additions = [];
  for (const [name, bytes] of chunks) {
    if (!/^[\w-]+-[\w-]{8}\.js$/.test(name))
      throw new Error("Only hashed JavaScript is eligible");
    const path = join(directory, name);
    if (!existsSync(path)) additions.push([path, bytes]);
    else if (!readFileSync(path).equals(bytes)) {
      console.warn(
        "Skipped old image chunks. A current chunk takes precedence.",
      );
      return;
    }
  }
  for (const [path, bytes] of additions)
    writeFileSync(path, bytes, { flag: "wx" });
  console.log(
    "Kept " +
      additions.length +
      " previous chunks for tabs open during the image split.",
  );
}
