import { bindings, defineConfig, exports, triggers } from "cf/config";
import { readFileSync } from "node:fs";

// The local browser fixture and existing installations also use this inventory.
const config = JSON.parse(
  readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8").replace(
    /^\s*\/\/.*$/gm,
    "",
  ),
);
const [database] = config.d1_databases;
const [operation] = config.durable_objects.bindings;
if (
  config.routes.length !== 1 ||
  !config.routes[0]?.custom_domain ||
  config.assets.directory !== "./public" ||
  !config.assets.run_worker_first ||
  config.assets.binding !== "ASSETS" ||
  config.d1_databases.length !== 1 ||
  database.binding !== "DB" ||
  database.migrations_dir !== "migrations" ||
  config.r2_buckets.map((b: { binding: string }) => b.binding).join() !==
    "MEDIA,APP_ARTIFACTS" ||
  config.r2_buckets[0].bucket_name !== config.r2_buckets[1].bucket_name ||
  config.durable_objects.bindings.length !== 1 ||
  config.ai.binding !== "AI" ||
  config.images.binding !== "IMAGES"
)
  throw Error(
    "Review Studio’s bindings and routing before changing its inventory.",
  );
if (
  operation.class_name !== "MediaOperationDO" ||
  operation.name !== "MEDIA_OPERATION" ||
  JSON.stringify(config.migrations) !==
    JSON.stringify([{ tag: "v1", new_sqlite_classes: ["MediaOperationDO"] }])
)
  throw Error(
    "Review MediaOperationDO storage history before changing the deployed namespace.",
  );

export default defineConfig(({ mode }) => {
  if (mode !== "local" && mode !== "production")
    throw Error("Choose local or production mode.");
  const production = mode === "production";
  const name = config.name;
  return {
    accountId: config.account_id,
    worker: {
      name,
      entrypoint: "../" + config.main,
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      workersDev: production && config.workers_dev,
      previewUrls: false,
      assets: { runWorkerFirst: true },
      observability: {
        enabled: config.observability.enabled,
        headSamplingRate: config.observability.head_sampling_rate,
      },
      ...(production
        ? {
            domains: config.routes.map((r: { pattern: string }) => r.pattern),
            triggers: config.triggers.crons.map((schedule: string) =>
              triggers.scheduled({ schedule }),
            ),
          }
        : {}),
      env: {
        ...Object.fromEntries(
          Object.entries(config.vars).map(([k, v]) => [
            k,
            bindings.text(String(v)),
          ]),
        ),
        ASSETS: bindings.assets(),
        DB: bindings.d1({
          name: database.database_name,
          id: database.database_id,
        }),
        MEDIA: bindings.r2({ name: config.r2_buckets[0].bucket_name }),
        APP_ARTIFACTS: bindings.r2({ name: config.r2_buckets[1].bucket_name }),

        IMAGES: bindings.images({}),
        ...(production ? { AI: bindings.ai({}) } : {}),
      },
      exports: {
        MediaOperationDO: exports.durableObject({ storage: "sqlite" }),
      },
    },
  };
});
