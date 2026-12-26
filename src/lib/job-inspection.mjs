// One private, passive snapshot. Never poll a provider or concatenate an error body.
import {sha256Hex} from "./util.mjs";

const stages = {
  admitted:"queued", submitting:"sending", submitted:"accepted", running:"running",
  provider_complete:"provider finished", saving:"saving", saved:"stored",
  failed:"failed", cancel_requested:"cancellation requested", cancelled:"cancelled",
  unknown:"unknown", discarded_after_delete:"discarded",
};
const name = value => typeof value === "string" && /^[a-z0-9_.-]{1,80}$/i.test(value) ? value : null;
const amount = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const digest = value => sha256Hex(new TextEncoder().encode(value));

// A social render has a separate opening clip before assembly. Expose
// only recognised phases, never the private title or the input list.
function renderProgress(row) {
  if (row.recipe_id !== "composition" || typeof row.request_json !== "string" || row.request_json.length > 65536) return null;
  try {
    const request = JSON.parse(row.request_json);
    if (request.variant === "social" && request.stage === "slate")
      return {phase:"opening clip", plannedMs:null};
    if (["social","assembly"].includes(request.variant) && request.stage === "compose")
      return {phase:"assembly", plannedMs:amount(request.totalMs)};
  } catch { /* Older jobs may not have a usable manifest. */ }
  return null;
}

export async function inspectJob(env, row, build, now = Date.now()) {
  const history = [["created",row.created_at],["submitted",row.submitted_at],
    ["last update",row.updated_at],["completed",row.completed_at],["cancelled",row.cancelled_at]]
    .filter(([,time])=>amount(time)!==null).sort((a,b)=>a[1]-b[1]);
  const end = row.completed_at ?? row.cancelled_at ?? now;
  const operation = row.provider_request_id ? (await digest(row.provider_request_id)).slice(0,20) : null;
  const revision = await digest(JSON.stringify([row.id,row.updated_at,row.status,row.output_asset_id,operation,row.delete_revision]));
  // Each project/client key admits one logical attempt. Provider retries are
  // not counted by Studio and must never be inferred from the number of stages.
  const attemptRef = row.client_request_id
    ? (await digest(JSON.stringify([row.project_id,row.client_request_id]))).slice(0,20) : null;
  let output = null;
  if (row.output_asset_id) {
    const asset = await env.DB.prepare(
      'SELECT a.id,a.r2_key,a.sha256,a.bytes,a.duration_ms,a.updated_at,a.generation_id,EXISTS(SELECT 1 FROM publications p WHERE p.asset_id=a.id AND p.project_id=a.project_id AND p.revoked_at IS NULL) AS shared FROM assets a WHERE a.project_id=?1 AND a.id=?2 AND a.deleted_at IS NULL'
    ).bind(row.project_id,row.output_asset_id).first();
    if (!asset) output = {storage:"record missing"};
    else {
      let storage = "not checked";
      try {
        const object = await env.MEDIA.head(asset.r2_key);
        storage = !object ? "file missing" : object.size !== asset.bytes ? "size mismatch" : "size matches";
      } catch { storage = "check unavailable"; }
      output = {id:name(asset.id), revision:asset.updated_at, storage,
        bytes:amount(asset.bytes), durationMs:amount(asset.duration_ms), sha256:/^[a-f0-9]{64}$/.test(asset.sha256) ? asset.sha256 : null,
        linked:asset.generation_id===row.id, activePublication:Boolean(asset.shared)};
    }
  }
  return {schema:"studio.job/1", build:name(build), project:name(row.project_id), job:name(row.id),
    revision, updatedAt:row.updated_at, elapsedMs:Math.max(0,end-row.created_at), history,
    provider:name(row.provider), model:name(row.model), operation, attempt:null, attemptRef, render:renderProgress(row),
    stage: Object.hasOwn(stages,row.status) ? stages[row.status] : "unknown",
    estimateMicro:amount(row.cost_estimate_micro), allocatedMicro:amount(row.cost_allocated_micro),
    chargeMicro:amount(row.provider_charged_micro), retained:Boolean(row.retained_key), output};
}
