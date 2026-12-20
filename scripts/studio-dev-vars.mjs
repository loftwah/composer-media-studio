// cf runs Wrangler from cloudflare/. Keep existing local sign-in settings
// available without copying secret values or changing a developer's override.
import { existsSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function linkLocalVars(root) {
  if (!existsSync(resolve(root, ".dev.vars"))) return;
  try {
    symlinkSync("../.dev.vars", resolve(root, "cloudflare/.dev.vars"), "file");
  } catch (error) {
    if (error.code !== "EEXIST") {
      throw Error("Cannot link local settings. Configure cloudflare/.dev.vars before running pnpm dev.", { cause: error });
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) linkLocalVars(process.cwd());
