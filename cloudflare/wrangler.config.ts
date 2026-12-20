import { defineWranglerConfig } from "wrangler/experimental-config";
import { execFileSync } from "node:child_process";
const sha = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
if (process.env.STUDIO_REVIEWED_SHA && process.env.STUDIO_REVIEWED_SHA !== sha)
  throw Error("Source changed before upload.");
export default defineWranglerConfig({
  assetsDirectory: "../public",
  define: {
    __BUILD_REVISION__: JSON.stringify(sha),
    __BUILD_TIME__: JSON.stringify(
      process.env.STUDIO_BUILD_TIME ?? new Date().toISOString(),
    ),
  },
});
