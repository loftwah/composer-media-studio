import {JobCheck} from './job-check';
import {useState} from 'react';
import {ReleaseLinks} from './release-links';
import type {
  GenerationV1,
  HistoryProps,
  MediaAssetV1,
  ModelV1,
  PublishProps,
} from "./contracts";
import "./history-publish.css";

const pendingStatuses = new Set([
  "admitted",
  "submitting",
  "submitted",
  "running",
  "provider_complete",
  "saving",
  "cancel_requested",
]);
const cancellableStatuses = new Set([
  "admitted",
  "submitting",
  "submitted",
  "running",
]);
const statusLabels: Record<string, [string, string]> = {
  saved: ["ok", "Saved"],
  admitted: ["", "Prepared"],
  submitting: ["run", "Submitting"],
  submitted: ["run", "Submitted"],
  running: ["run", "Generating"],
  provider_complete: ["run", "Copying result"],
  saving: ["run", "Saving"],
  failed: ["bad", "Failed"],
  cancel_requested: ["unknown", "Cancel requested"],
  cancelled: ["", "Cancelled"],
  unknown: ["unknown", "Outcome unknown"],
  discarded_after_delete: ["bad", "Discarded after delete"],
};
const money = (micro: number) => {
  const value = Number(micro ?? 0) / 1_000_000;
  return value === 0
    ? "$0.00"
    : value < 0.01
      ? `$${value.toFixed(3)}`
      : `$${value.toFixed(2)}`;
};
type Formats = { date?: Intl.DateTimeFormat; time?: Intl.DateTimeFormat };
const date = (timestamp: string | number, formats: Formats = {}) =>
  timestamp
    ? (formats.date ??= new Intl.DateTimeFormat(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })).format(new Date(timestamp))
    : "";
const time = (timestamp: string | number, formats: Formats) =>
  timestamp
    ? (formats.time ??= new Intl.DateTimeFormat(undefined, {
        hour: "numeric",
        minute: "2-digit",
      })).format(new Date(timestamp))
    : "";

function JobCard({
  job,
  when,
  asset,
  model,
}: {
  job: GenerationV1;
  when: string;
  asset?: MediaAssetV1;
  model?: ModelV1;
}) {
  const [tone, label] = statusLabels[job.status] ?? ["", job.status];
  const [broken,setBroken] = useState<string>();
  const pending = pendingStatuses.has(job.status);
  return (
    <article className="job" data-job={job.id}>
      <header>
        <div className="row">
          <span className={`status ${tone}`}>{label}</span>
          <strong>{model?.label ?? (job.model === "kling-o1-restyle" ? "Kling O1 footage edit" : job.model)}</strong>
          <span className="small">
            {job.kind} · {when}
          </span>
        </div>
        <span className="small">
          Estimated allocation: {job.costAllocatedMicro == null && job.costEstimateMicro == null ? "Unknown" : money(job.costAllocatedMicro ?? job.costEstimateMicro)}
        </span>
      </header>
      <p className="prompt">{job.prompt}</p>
      <p className="small">
        {job.aspect ?? ""}{" "}
        {job.durationSeconds ? `· ${job.durationSeconds}s` : ""}{" "}
        {job.error ? `· ${job.error.message}` : ""}
      </p>
      {asset && (
        <div className="result" onErrorCapture={()=>setBroken(asset.file)} onLoadCapture={()=>setBroken(undefined)} onLoadedDataCapture={()=>setBroken(undefined)}>
          {(asset.kind === "video" || asset.kind === "audio") && asset.durationMs != null && <p className="small">Saved file: {(asset.durationMs / 1000).toFixed(2)}s</p>}
          {asset.kind === "video" ? (
            <video src={asset.file} controls playsInline preload="none" aria-label={`Play ${asset.title}`} />
          ) : asset.kind === "audio" ? (
            <audio
              src={asset.file}
              controls
              preload="none"
              aria-label={`Play ${asset.title}`}
              className="history-audio"
            />
          ) : (
            <img src={asset.file} alt={asset.title} loading="lazy" />
          )}
        </div>
      )}
      <JobCheck key={job.updatedAt} job={job} playbackFailed={!!asset && broken===asset.file}/>
      <div className="row">
        {asset && (
          <>
            <button
              type="button"
              className="secondary"
              data-action="open-asset-link"
              data-id={asset.id}
            >
              Open result
            </button>
            {job.model !== "kling-o1-restyle" && <button
              type="button"
              className="secondary"
              data-action="reuse-job"
              data-id={job.id}
            >
              Reuse settings
            </button>}
          </>
        )}
        {pending && job.kind === "video" && (
          <button
            type="button"
            className="secondary"
            data-action="refresh-job"
            data-id={job.id}
          >
            Refresh
          </button>
        )}
        {cancellableStatuses.has(job.status) && (
          <button
            type="button"
            className="secondary"
            data-action="cancel-job" data-job-version={job.updatedAt == null ? undefined : job.status + ":" + job.updatedAt}
            data-id={job.id}
          >
            Cancel
          </button>
        )}
        {["provider_complete", "saving"].includes(job.status) && (
          <button type="button" data-action="save-retry" data-job-version={job.updatedAt == null ? undefined : job.status + ":" + job.updatedAt} data-id={job.id}>
            Retry saving
          </button>
        )}
        {job.status === "unknown" && (
          <button
            type="button"
            className="secondary"
            data-action="reconcile-job" data-job-version={job.updatedAt == null ? undefined : job.status + ":" + job.updatedAt}
            data-id={job.id}
          >
            Reconcile
          </button>
        )}
        {!pending && !asset && (
          <button
            type="button"
            className="quiet"
            data-action="delete-job"
            data-id={job.id}
          >
            Remove from history
          </button>
        )}
      </div>
    </article>
  );
}

export function History({ generations, assets, models }: HistoryProps) {
  const formats: Formats = {};
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const modelsById = new Map(models.map((model) => [model.id, model]));
  return (
    <section className="history-workspace">
      <div className="spread">
        <h2>Generation history</h2>
        <button
          type="button"
          className="button secondary"
          data-action="tab"
          data-tab="create"
        >
          New request
        </button>
      </div>
      <p className="small">
        Saved results live in the library. Failed and unknown outcomes keep
        their exact request, cost state and recovery options.
      </p>
      <div className="stack history-list">
        {generations.length === 0 && (
          <div className="card">
            <p>No requests yet.</p>
          </div>
        )}
        {generations.map((job) => (
          <JobCard
            key={job.id}
            job={job}
            when={`${date(job.createdAt, formats)} ${time(job.createdAt, formats)}`}
            asset={job.assetId ? assetsById.get(job.assetId) : undefined}
            model={modelsById.get(job.model)}
          />
        ))}
      </div>
    </section>
  );
}

export function Publish(props: PublishProps) {
  const {publications,origin}=props;
  return (
    <section className="publish-workspace">
      <div className="spread">
        <h2>Published pages</h2>
        <button type="button" className="button" data-action="choose-publish">
          Publish a piece
        </button>
      </div>
      <p className="small">
        A published page includes its title, description, media, download link and
        any eligible public source credits and links. Prompts, other projects and
        private filenames stay private.
        Withdrawal stops new visits; downloads already taken cannot be recalled.
      </p>
      <div className="row">
        <button type="button" className="secondary" data-action="publication-policy">First-party publishing settings</button>
        <button type="button" className="secondary" data-action="publication-inventory">Review publication inventory</button>
      </div>
      {props.projectId&&<ReleaseLinks key={props.projectId} {...props}/>}
      {publications.length > 0 && (
        <div className="stack" data-bulk-publications>
          <p className="small">
            Select published pages, then change their visibility in one action. Every
            change is recorded with who made it, when, and the state before and after.
            A failure names the exact items that changed and the ones that did not.
          </p>
          <div className="row">
            <button type="button" className="secondary" data-action="bulk-publish">Add selected to gallery</button>
            <button type="button" className="secondary" data-action="bulk-unlist">Unlist selected</button>
            <button type="button" className="quiet" data-action="bulk-withdraw">Withdraw selected</button>
          </div>
        </div>
      )}
      {publications.length > 0 && (
        <div className="stack publish-previews">
          <button type="button" className="secondary" data-action="backfill-thumbs">
            Make public previews faster
          </button>
          <p className="small">
            Adds a small gallery preview and a page-size poster preview where one
            is missing. Originals and published pages stay unchanged; running it
            again only fills gaps.
          </p>
          <p className="small" data-thumb-progress role="status" aria-live="polite" />
        </div>
      )}
      <div className="stack history-list">
        {publications.length === 0 && (
          <div className="card">
            <p>Nothing published yet.</p>
          </div>
        )}
        {publications.map((publication) => (
          <article className="job" key={publication.id}>
            <header>
              <label className="small">
                <input type="checkbox" data-bulk-publication={publication.id} /> Select
              </label>
              <strong>{publication.title}</strong>
              <span className="small">{date(publication.createdAt)}</span>
            </header>
            <p className="small">
              <a
                href={publication.path}
                target="_blank"
                rel="noopener noreferrer"
              >
                {origin}
                {publication.path}
              </a>
            </p>
            <p className="small">{publication.hidden ? "Hidden from gallery · anyone with the link can view" : publication.listed ? "Listed in the public gallery" : "Unlisted · anyone with the link can view"}</p>
            <div className="row">
              {publication.listed && !publication.hidden && <a href={'/editions?add='+encodeURIComponent(publication.path.slice(3))} target="_blank" rel="noopener noreferrer">View in Editions ↗</a>}
              <button type="button" className="secondary" data-action="edit-publication" data-id={publication.id}>Edit page details</button>
              <button type="button" className="secondary" data-action="toggle-listing" data-id={publication.id}>
                {publication.listed && !publication.hidden ? "Remove from gallery" : "Add to public gallery"}
              </button>
              <a
                className="button secondary"
                href={publication.path}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open page
              </a>
              <button
                type="button"
                className="quiet"
                data-action="revoke"
                data-id={publication.id}
              >
                Withdraw
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
