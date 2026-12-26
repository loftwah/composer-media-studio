import {inspectShot} from './shot-request.mjs';
import { MAX_SHOTS, MAX_SHOT_MS, MAX_TOTAL_MS, hasStoryboardDuration } from "../../public/shot-trims.js";
import { publishCandidate } from "./publication-policy.mjs";
// MIT. One durable job authority for images and video.
//
// Invariants:
// - intent is persisted before any provider dispatch;
// - a client request id can only create one generation;
// - a durable lease prevents two workers dispatching the same admitted job;
// - retained bytes are saved without another inference call;
// - an ambiguous provider outcome keeps its reservation and is never resubmitted;
// - a deleted job or asset is never resurrected by a late completion.

import {
  classifyProviderFailure,
  downloadMedia,
  downloadVideo,
  estimateCost,
  getModel,
  readAudioResult,
  readImageResult,
  readRenderResult,
  readSlateResult,
  readVideoResult,
  readVideoStatus,
  runImage,
  submitAssembly,
  submitAudio,
  submitFootageRestyle,
  submitImageEdit,
  submitSlateVideo,
  submitVideo,
  toBase64,
  validateSettings,
  cancelVideo,
} from "./providers.mjs";
import { DARKROOM_VERSION, darkroomOriginalKey, eraseDarkroomOperation, isDarkroomGeneration, recoverDarkroomImage, runDarkroomImage, usesDarkroom } from "./darkroom.mjs";
import { builtinRecipe } from "./recipes.ts";
import { signRenderLink } from "./render-links.mjs";
import { measureFootageSource } from "./footage-preflight.ts";
import {
  audioInfo,
  extensionFor,
  HttpError,
  id,
  imageSize,
  money,
  now,
  periodKey,
  safeJson,
  sha256Hex,
  sniffMedia,
  text,
  videoInfo,
} from "./util.mjs";

export const defaultAllowanceMicro = 5_000_000;

export function allowanceFor(env) {
  const configured = Number(env.MONTHLY_ALLOWANCE_MICRO);
  return Number.isSafeInteger(configured) && configured >= 0
    ? configured
    : defaultAllowanceMicro;
}

export async function loadProject(env, projectId, { required = true } = {}) {
  const project = await env.DB.prepare("SELECT * FROM projects WHERE id=?1").bind(projectId).first();
  if (!project && required) throw new HttpError(404, "Project not found", "not_found");
  return project;
}

export async function loadGeneration(env, generationId) {
  const row = await env.DB.prepare("SELECT * FROM generations WHERE id=?1").bind(generationId).first();
  if (!row) throw new HttpError(404, "Generation not found", "not_found");
  return row;
}

export async function budgetSnapshot(env, projectId) {
  const period = periodKey();
  const row = await env.DB.prepare("SELECT * FROM budgets WHERE project_id=?1 AND period=?2")
    .bind(projectId, period)
    .first();
  return budgetView(env, period, row);
}

export function budgetView(env, period, row) {
  const allowance = row?.allowance_micro ?? allowanceFor(env);
  return {
    period,
    allowanceMicro: allowance,
    reservedMicro: row?.reserved_micro ?? 0,
    spentMicro: row?.spent_micro ?? 0,
    availableMicro: Math.max(0, allowance - (row?.reserved_micro ?? 0) - (row?.spent_micro ?? 0)),
  };
}

async function ensureBudget(env, projectId, timestamp = now()) {
  await env.DB.prepare(
    "INSERT INTO budgets(project_id,period,allowance_micro,reserved_micro,spent_micro,updated_at) VALUES(?1,?2,?3,0,0,?4) ON CONFLICT(project_id,period) DO NOTHING",
  )
    .bind(projectId, periodKey(timestamp), allowanceFor(env), timestamp)
    .run();
}

/** Atomically publish an admitted job and its allowance reservation. */
async function admitJob(env, projectId, generationId, clientRequestId, cost, timestamp, insert, validateReplay) {
  await ensureBudget(env, projectId, timestamp);
  const period = periodKey(timestamp);
  try {
    const [created] = await env.DB.batch([
      insert,
      env.DB.prepare(`UPDATE budgets SET reserved_micro=reserved_micro+?3, updated_at=?4
        WHERE project_id=?1 AND period=?2 AND EXISTS(SELECT 1 FROM generations WHERE id=?5 AND project_id=?1 AND status='admitted')`).bind(projectId, period, cost, timestamp, generationId),
    ]);
    if ((created.meta?.changes ?? created.changes ?? 0) > 0) {
      const generation = await loadGeneration(env, generationId);
      if (generation.status !== "failed") return { generation, created: true };
      const snapshot = await budgetSnapshot(env, projectId);
      throw new HttpError(402, `This month's allowance has ${money(snapshot.availableMicro)} free; this request needs ${money(cost)}. Raise the allowance or wait for next month.`, "budget_exhausted");
    }
  } catch (error) {
    if (!String(error.message ?? error).includes("UNIQUE")) throw error;
  }
  // A concurrent same-key request can win while the budget becomes full.
  const existing = await env.DB.prepare("SELECT * FROM generations WHERE project_id=?1 AND client_request_id=?2").bind(projectId, clientRequestId).first();
  if (existing) { validateReplay(existing); return { generation: existing, created: false }; }
  const snapshot = await budgetSnapshot(env, projectId);
  throw new HttpError(402, `This month's allowance has ${money(snapshot.availableMicro)} free; this request needs ${money(cost)}. Raise the allowance or wait for next month.`, "budget_exhausted");
}

// Record and apply a settlement together; the second statement runs only when
// the first claimed the previously unsettled row in this same D1 transaction.
export async function transferReservation(env, generation, settle) {
  const period = periodKey(generation.created_at), timestamp = now(), amount = generation.cost_reserved_micro;
  const [claimed] = await env.DB.batch([
    env.DB.prepare(`UPDATE generations SET cost_allocated_micro=?2,updated_at=?3 WHERE id=?1 AND cost_allocated_micro IS NULL
      AND EXISTS(SELECT 1 FROM budgets WHERE project_id=?4 AND period=?5)`).bind(generation.id, settle ? amount : 0, timestamp, generation.project_id, period),
    env.DB.prepare(`UPDATE budgets SET reserved_micro=MAX(0,reserved_micro-?3),spent_micro=spent_micro+?4,updated_at=?5
      WHERE project_id=?1 AND period=?2 AND changes()=1`).bind(generation.project_id,period,amount,settle ? amount : 0,timestamp),
  ]);
  if ((claimed.meta?.changes ?? claimed.changes ?? 0) === 0) {
    const fresh = await loadGeneration(env, generation.id);
    if (fresh.cost_allocated_micro === null) throw new HttpError(409, "The job's budget record is unavailable; its reservation was retained.", "budget_unavailable");
  }
}
async function settleReservation(env, generation) { await transferReservation(env, generation, true); }
async function releaseReservation(env, generation) { await transferReservation(env, generation, false); }

async function referenceFor(env, projectId, assetId) {
  if (!assetId) return null;
  const asset = await env.DB.prepare(
    "SELECT * FROM assets WHERE id=?1 AND project_id=?2 AND deleted_at IS NULL",
  )
    .bind(assetId, projectId)
    .first();
  if (!asset) throw new HttpError(404, "The selected reference is not in this project", "reference_unavailable");
  if (asset.kind !== "image")
    throw new HttpError(400, "Choose a still image as the reference", "reference_unavailable");
  const object = await env.MEDIA.get(asset.r2_key);
  if (!object) throw new HttpError(410, "The selected reference bytes are unavailable", "reference_unavailable");
  const bytes = new Uint8Array(await object.arrayBuffer());
  const size = imageSize(bytes);
  return {
    asset,
    bytes,
    format: size.format ?? "jpeg",
    width: size.width,
    height: size.height,
  };
}

export function previewShot(env,project,planId,input) {
  return inspectShot(env,project,planId,input,id=>referenceFor(env,project.id,id));
}

function replayConflict() { throw new HttpError(409, "This request ID was already used for different inputs. Start a new request.", "idempotency_conflict"); }
function validateGenerationReplay(row, model, settings, input) {
  const saved = safeJson(row.request_json, {});
  if ((saved.shot?.planId??null)!==(input.shot?.planId??null) ||
      (saved.shot?.sceneId??null)!==(input.shot?.sceneId??null) ||
      (saved.shot?.revision??null)!==(input.shot?.revision??null)) replayConflict();
  if (row.model !== model.id || row.kind !== model.kind || Object.entries(settings).some(([key,value]) => JSON.stringify(saved[key]) !== JSON.stringify(value)) ||
      (saved.referenceAssetId ?? null) !== (input.referenceAssetId ?? null) || (saved.maskAssetId ?? null) !== (input.maskAssetId ?? null) || (saved.parentAssetId ?? null) !== (model.restyle ? input.sourceAssetId : (input.parentAssetId ?? null))) replayConflict();
}
function validateRenderReplay(row, model, composition) {
  // The job retains its original manifest even if the storyboard or a cached
  // social slate changes later. Replaying the same request returns that job.
  if (row.model !== model.id || row.composition_id !== composition.id) replayConflict();
}

async function verifyRestyleSource(env, projectId, settings) {
  const asset = await env.DB.prepare("SELECT * FROM assets WHERE id=?1 AND project_id=?2 AND deleted_at IS NULL").bind(settings.sourceAssetId,projectId).first();
  if (!asset || asset.sha256 !== settings.sourceSha256) throw new HttpError(409, "The saved source changed. Measure the clip again.", "source_changed");
  const measured = await measureFootageSource(env,asset), v=measured.video;
  if (Math.abs(v.durationSeconds-settings.durationSeconds) > .000001) throw new HttpError(409, "The clip duration changed. Measure it again.", "source_changed");
  if (![v.width,v.height,v.codedWidth,v.codedHeight].every(n=>n>=720&&n<=2160) || v.minimumPacketFps<24 || v.maximumPacketFps>60) throw new HttpError(400, "The clip falls outside this model's listed dimensions or frame rate.", "unsupported_source");
  return asset;
}

export async function createGeneration(env, project, input) {
  const model = getModel(input.model);
  if (model.kind !== input.kind)
    throw new HttpError(400, "That model does not create this kind of media");
  const settings = validateSettings(model, input);
  const clientRequestId = String(input.clientRequestId ?? "").slice(0, 80);
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(clientRequestId))
    throw new HttpError(400, "A client request id is required", "invalid_request");

  const existing = await env.DB.prepare(
    "SELECT * FROM generations WHERE project_id=?1 AND client_request_id=?2",
  )
    .bind(project.id, clientRequestId)
    .first();
  const validateReplay = row => validateGenerationReplay(row, model, settings, input);
  if (existing) { validateReplay(existing); return { generation: existing, created: false }; }

  if (model.restyle) await verifyRestyleSource(env,project.id,settings);
  const reference = await referenceFor(env, project.id, input.referenceAssetId);
  if (model.references > 0 && !reference)
    throw new HttpError(400, `${model.label} needs a selected reference image`);
  if (model.references === 0 && reference)
    throw new HttpError(400, `${model.label} does not take a reference image`);

  let shot;
  if (input.shot != null) {
    const {planId,sceneId,revision}=input.shot;
    if (!reference) throw new HttpError(400,'A shot needs its saved reference.');
    const checked=await inspectShot(env,project,planId,{sceneId,expectedRevision:revision,model:model.id,durationSeconds:settings.durationSeconds},id=>{
      if(id!==reference.asset.id)throw new HttpError(409,'The selected frame differs from the saved shot.');
      return reference;
    });
    if(settings.prompt!==checked.body.prompt)throw new HttpError(409,'The direction differs from the saved shot.');
    shot={planId,sceneId,revision,revisionDigest:checked.revisionDigest,inputSha256:checked.inputSha256,
      frame:checked.frame,subject:checked.subject,planning:checked.planning};
  }
  let mask = null;
  if (model.edit === "fill") {
    mask = await referenceFor(env, project.id, input.maskAssetId);
    if (!mask) throw new HttpError(400, "Draw or upload a mask before sending a fill request", "mask_required");
    if (
      reference.width && reference.height && mask.width && mask.height &&
      (reference.width !== mask.width || reference.height !== mask.height)
    )
      throw new HttpError(
        400,
        "The mask must be exactly the same width and height as the selected still. Reopen the mask tool; the studio will not stretch it for you.",
        "mask_mismatch",
      );
    if (input.maskAssetId === input.referenceAssetId)
      throw new HttpError(400, "The mask must be a separate saved image", "mask_mismatch");
  }

  const cost = estimateCost(model, settings);
  if (model.restyle && settings.maxCostMicro < cost) throw new HttpError(409, "The estimate exceeds the amount you reviewed. Measure and review it again.", "estimate_changed");
  const generationId = id("gen");
  const timestamp = now();
  // An explicit empty recipeId is the same no-recipe request as an omitted
  // one; both take the existing freeform sentinel instead of a blank row.
  const recipeId = String(input.recipeId ?? "").slice(0, 80) || "freeform";
  const insert = env.DB.prepare(
      `INSERT INTO generations(id,project_id,client_request_id,kind,recipe_id,provider,model,request_json,status,cost_estimate_micro,cost_reserved_micro,created_at,updated_at,error_code)
       SELECT ?1,?2,?3,?4,?5,?6,?7,?8,CASE WHEN EXISTS(SELECT 1 FROM budgets WHERE project_id=?2 AND period=?13 AND reserved_micro+spent_micro+?10<=allowance_micro) THEN 'admitted' ELSE 'failed' END,?9,CASE WHEN EXISTS(SELECT 1 FROM budgets WHERE project_id=?2 AND period=?13 AND reserved_micro+spent_micro+?10<=allowance_micro) THEN ?10 ELSE 0 END,?11,?12,CASE WHEN EXISTS(SELECT 1 FROM budgets WHERE project_id=?2 AND period=?13 AND reserved_micro+spent_micro+?10<=allowance_micro) THEN NULL ELSE 'budget_exhausted' END`,
    )
      .bind(
        generationId,
        project.id,
        clientRequestId,
        model.kind,
        recipeId,
        model.provider,
        model.id,
        JSON.stringify({
          ...settings,
          ...(shot ? {shot} : {}),
          budgetAdmission: "atomic-v1",
          modelEndpoint: model.endpoint,
          referenceAssetId: reference?.asset.id ?? null,
          referenceSha256: reference?.asset.sha256 ?? null,
          maskAssetId: mask?.asset.id ?? null,
          maskSha256: mask?.asset.sha256 ?? null,
          parentAssetId: model.restyle ? settings.sourceAssetId : (input.parentAssetId ?? null),
        }),
        cost,
        cost,
        timestamp,
        timestamp,
        periodKey(timestamp),
      );
  const admitted = await admitJob(env, project.id, generationId, clientRequestId, cost, timestamp, insert, validateReplay);
  return { ...admitted, model, settings, reference };
}

/** Atomically take the dispatch lease so two callers cannot both submit. */
async function claim(env, generationId, from, to, darkroomVersion = null) {
  const row = await env.DB.prepare(
    `UPDATE generations SET status=?3, updated_at=?4, request_json=CASE WHEN ?5 IS NULL THEN request_json ELSE json_set(request_json,'$.darkroomVersion',?5) END WHERE id=?1 AND status=?2
      AND deleted_at IS NULL AND CASE WHEN json_valid(request_json) THEN json_extract(request_json,'$.budgetAdmission')='atomic-v1' ELSE 0 END RETURNING id`,
  )
    .bind(generationId, from, to, now(), darkroomVersion)
    .first();
  return Boolean(row);
}

export async function eraseGenerationResult(env, generation) {
  if (generation.retained_key && (!isDarkroomGeneration(generation) || generation.retained_key !== darkroomOriginalKey(generation)))
    await env.MEDIA.delete(generation.retained_key);
  await eraseDarkroomOperation(env, generation, generation.cost_allocated_micro === null
    ? () => settleReservation(env, generation) : null);
  await env.DB.prepare("UPDATE generations SET retained_key=NULL,retained_mime=NULL,retained_bytes=NULL WHERE id=?1")
    .bind(generation.id).run();
}

/** A tombstone blocks new work while object deletion is retried. */
export async function eraseDeletedGeneration(env, generation) {
  try {
    if (generation.status === "discarded_after_delete" && !generation.retained_key && generation.error_code !== "erasure_pending") return generation;
    if (safeJson(generation.request_json, {}).budgetAdmission === "atomic-v1") {
      if (generation.status === "admitted") generation = await cancelGeneration(env, generation);
      // Resume a pre-dispatch cancellation if it wrote status before settling.
      if (generation.status === "cancelled" && !generation.provider_request_id && generation.cost_allocated_micro === null)
        await releaseReservation(env, generation);
    }
    await eraseGenerationResult(env, generation);
    await env.DB.prepare("UPDATE generations SET status='discarded_after_delete',error_code=NULL,error_detail=NULL,updated_at=?2 WHERE id=?1 AND deleted_at IS NOT NULL")
      .bind(generation.id, now()).run();
    return loadGeneration(env, generation.id);
  } catch (error) {
    await env.DB.prepare("UPDATE generations SET error_code='erasure_pending',error_detail='Deletion is pending. Studio will retry cleanup.',updated_at=?2 WHERE id=?1 AND deleted_at IS NOT NULL")
      .bind(generation.id, now()).run();
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, "Deletion is pending. Studio will retry cleanup.", "erasure_pending");
  }
}

export async function dispatchGeneration(env, generation) {
  const model = getModel(generation.model);
  const request = safeJson(generation.request_json, {});
  let reference;
  let inputError;
  let inputFailed = false;
  try {
    reference = await referenceFor(env, generation.project_id, request.referenceAssetId);
  } catch (error) {
    inputFailed = true;
    inputError = error;
  }

  const darkroom = usesDarkroom(model);
  if (!(await claim(env, generation.id, "admitted", "submitting", darkroom ? DARKROOM_VERSION : null))) {
    const current = await loadGeneration(env, generation.id);
    if (current.status === "admitted" && safeJson(current.request_json, {}).budgetAdmission !== "atomic-v1") throw new HttpError(409, "This older job's reservation cannot be verified. Do not retry it automatically.", "admission_unverified");
    return current;
  }

  // Only the dispatcher that claimed this admission may release its reservation.
  if (inputFailed) return failGeneration(env, generation, inputError, { dispatched: false });

  if (model.restyle) {
    let sourceUrl;
    try {
      await verifyRestyleSource(env,generation.project_id,request);
      sourceUrl = await signRenderLink(env,{assetId:request.sourceAssetId,projectId:generation.project_id});
    } catch (error) { return failGeneration(env,generation,error,{dispatched:false}); }
    try {
      const submitted = await submitFootageRestyle(env,model,request,sourceUrl);
      await env.DB.prepare("UPDATE generations SET status='submitted',provider_request_id=?2,provider_status_url=?3,provider_response_url=?4,submitted_at=?5,updated_at=?5 WHERE id=?1 AND status='submitting'").bind(generation.id,submitted.requestId,submitted.statusUrl,submitted.responseUrl,now()).run();
      return loadGeneration(env,generation.id);
    } catch(error) { return failGeneration(env,generation,error,{dispatched:true}); }
  }

  if (model.kind === "image" && model.edit) {
    let maskReference;
    try {
      maskReference = request.maskAssetId
        ? await referenceFor(env, generation.project_id, request.maskAssetId)
        : null;
    } catch (error) {
      return failGeneration(env, generation, error, { dispatched: false });
    }
    try {
      const submitted = await submitImageEdit(env, model, request, [
        {
          bytes: reference.bytes,
          format: reference.format,
          maskBytes: maskReference?.bytes ?? null,
          maskFormat: maskReference?.format ?? null,
        },
      ]);
      await env.DB.prepare(
        "UPDATE generations SET status='submitted',provider_request_id=?2,provider_status_url=?3,provider_response_url=?4,submitted_at=?5,updated_at=?5 WHERE id=?1 AND status='submitting'",
      )
        .bind(generation.id, submitted.requestId, submitted.statusUrl, submitted.responseUrl, now())
        .run();
      return loadGeneration(env, generation.id);
    } catch (error) {
      return failGeneration(env, generation, error, { dispatched: true });
    }
  }

  if (model.kind === "image") {
    try {
      const output = darkroom
        ? await runDarkroomImage(env, generation, model, request, reference)
        : await runImage(env, model, request, reference ? [reference] : []);
      return await saveGeneration(env, generation, output.bytes, output.format);
    } catch (error) {
      return failGeneration(env, generation, error, { dispatched: true });
    }
  }

  if (model.kind === "audio") {
    try {
      const submitted = await submitAudio(env, model, request);
      await env.DB.prepare(
        "UPDATE generations SET status='submitted',provider_request_id=?2,provider_status_url=?3,provider_response_url=?4,submitted_at=?5,updated_at=?5 WHERE id=?1 AND status='submitting'",
      )
        .bind(generation.id, submitted.requestId, submitted.statusUrl, submitted.responseUrl, now())
        .run();
      return loadGeneration(env, generation.id);
    } catch (error) {
      return failGeneration(env, generation, error, { dispatched: true });
    }
  }

  try {
    const submitted = await submitVideo(env, model, request, reference);
    await env.DB.prepare(
      "UPDATE generations SET status='submitted',provider_request_id=?2,provider_status_url=?3,provider_response_url=?4,submitted_at=?5,updated_at=?5 WHERE id=?1 AND status='submitting'",
    )
      .bind(generation.id, submitted.requestId, submitted.statusUrl, submitted.responseUrl, now())
      .run();
    return loadGeneration(env, generation.id);
  } catch (error) {
    return failGeneration(env, generation, error, { dispatched: true });
  }
}

/** Record a failure that happened after dispatch. The provider request id and
 * result URLs stay on the row so a bounded reconcile can still read them, and
 * the reservation is kept because failures after execution may still be billed.
 * Only a provider-reported terminal error is `failed`; an unreadable status is
 * `unknown`, which keeps the reconcile path honest. */
async function recordProviderFailure(env, generation, error, stage) {
  const terminal = stage === "execution";
  const code = error instanceof HttpError ? error.code : "provider_error";
  const detail = [
    String(error.message ?? error),
    error.providerStatus ? `HTTP ${error.providerStatus}` : null,
    error.errorType ? `type ${error.errorType}` : null,
    `stage ${stage}`,
    terminal
      ? "no output was saved; cost kept for provider reconciliation"
      : "request kept for reconciliation",
  ]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 240);
  const allowed = stage === "result" ? "'provider_complete'" : "'submitted','running','cancel_requested'";
  await env.DB.prepare(`UPDATE generations SET status=?2,error_code=?3,error_detail=?4,updated_at=?5 WHERE id=?1 AND status IN (${allowed}) AND provider_request_id=?6`)
    .bind(generation.id, terminal ? "failed" : "unknown", code, detail, now(), generation.provider_request_id).run();
  return loadGeneration(env, generation.id);
}

async function failGeneration(env, generation, error, { dispatched = false } = {}) {
  const definitive = error instanceof HttpError && error.definitive === true;
  const status = definitive || !dispatched ? "failed" : "unknown";
  const code = error instanceof HttpError ? error.code : "provider_error";
  const changed = await env.DB.prepare(
    `UPDATE generations SET status=?2,
      error_code=CASE WHEN deleted_at IS NULL THEN ?3 ELSE 'erasure_pending' END,
      error_detail=CASE WHEN deleted_at IS NULL THEN ?4 ELSE error_detail END,
      updated_at=?5 WHERE id=?1 AND (status IN ('submitting','submitted','running')
        OR (?6=1 AND status='unknown' AND error_code='dispatch_unknown')) RETURNING id`,
  )
    .bind(generation.id, status, code, String(error.message ?? error).slice(0, 240), now(), definitive || !dispatched ? 1 : 0)
    .first();
  if (changed && status === "failed") await releaseReservation(env, generation);
  const fresh = await loadGeneration(env, generation.id);
  if (fresh.deleted_at) {
    // A delete may already have finished by the time dispatch proves no charge.
    if (!changed && status === "failed") await releaseReservation(env, fresh);
    try { return await eraseDeletedGeneration(env, fresh); }
    catch { return loadGeneration(env, fresh.id); }
  }
  return fresh;
}

/** Persist exact output bytes, then the asset record. Never calls inference. */
export async function saveGeneration(env, generation, bytes, format) {
  const mime = mimeFor(format, bytes);
  const fresh = await loadGeneration(env, generation.id);
  const darkroom = isDarkroomGeneration(fresh);
  // At this point exact provider bytes are already retained. Settle the one
  // Studio reservation before indexing so a crash cannot leave a saved job held.
  if (darkroom && fresh.cost_allocated_micro === null) await settleReservation(env, fresh);
  if (fresh.status === "saved") {
    if (fresh.output_asset_id && !fresh.deleted_at) {
      try { await publishCandidate(env, fresh.project_id, fresh.output_asset_id, { automatic: true }); }
      catch (error) { console.warn("Automatic publication skipped:", String(error.message ?? error).slice(0, 120)); }
    }
    return fresh;
  }
  if (fresh.deleted_at) {
    if (!darkroom) await settleReservation(env, generation);
    return eraseDeletedGeneration(env, fresh);
  }

  const hash = await sha256Hex(bytes);
  const existingAsset = await env.DB.prepare(
    "SELECT * FROM assets WHERE generation_id=?1 AND deleted_at IS NULL",
  )
    .bind(generation.id)
    .first();
  if (existingAsset) {
    await env.DB.prepare(
      "UPDATE generations SET status='saved',output_asset_id=?2,completed_at=?3,updated_at=?3,error_code=NULL,error_detail=NULL WHERE id=?1",
    )
      .bind(generation.id, existingAsset.id, now())
      .run();
    if (!darkroom) await settleReservation(env, generation);
    try { await publishCandidate(env, generation.project_id, existingAsset.id, { automatic: true }); }
    catch (error) { console.warn("Automatic publication skipped:", String(error.message ?? error).slice(0, 120)); }
    return loadGeneration(env, generation.id);
  }
  const extension = extensionFor(mime);
  // APP_ARTIFACTS and MEDIA are aliases for the same bucket. The single
  // immutable Darkroom object is also the Studio original, with no copy that
  // could be stranded between an R2 put, indexing, and a concurrent delete.
  const retainedKey = darkroom ? darkroomOriginalKey(fresh) :
    fresh.retained_key ?? `projects/${generation.project_id}/generations/${generation.id}/retained.${extension}`;
  if (!fresh.retained_key) {
    if (!darkroom) await env.MEDIA.put(retainedKey, bytes, { httpMetadata: { contentType: mime } });
    const retained = await env.DB.prepare(
      "UPDATE generations SET retained_key=?2,retained_mime=?3,retained_bytes=?4,status='saving',updated_at=?5 WHERE id=?1 AND deleted_at IS NULL AND status<>'saved' RETURNING id",
    )
      .bind(generation.id, retainedKey, mime, bytes.length, now())
      .first();
    if (!retained) {
      const current = await loadGeneration(env, generation.id);
      if (!current.deleted_at) return current;
      if (!darkroom) {
        await env.MEDIA.delete(retainedKey);
        await settleReservation(env, generation);
      }
      return eraseDeletedGeneration(env, current);
    }
  }

  const request = safeJson(fresh.request_json, {});
  const assetId = id("asset");
  const assetKey = darkroom ? retainedKey : `projects/${generation.project_id}/assets/${assetId}/original.${extension}`;
  if (!darkroom) await env.MEDIA.put(assetKey, bytes, { httpMetadata: { contentType: mime } });
  const kind = kindForMime(mime);
  const size = sizeForBytes(mime, bytes);
  const source = getModel(fresh.model)?.render
    ? "assembled"
    : getModel(fresh.model)?.edit
      ? "variant"
      : "generated";
  const timestamp = now();
  const indexAsset = env.DB.prepare(
      `INSERT INTO assets(id,project_id,kind,r2_key,mime,bytes,width,height,duration_ms,sample_rate,channels,sha256,title,caption,source,parent_asset_id,generation_id,created_at,updated_at)
       SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?18
       WHERE EXISTS (SELECT 1 FROM generations WHERE id=?17 AND deleted_at IS NULL AND status<>'saved')`,
    )
      .bind(
        assetId,
        generation.project_id,
        kind,
        assetKey,
        mime,
        bytes.length,
        size.width ?? null,
        size.height ?? null,
        size.durationMs ?? null,
        size.sampleRate ?? null,
        size.channels ?? null,
        hash,
        fresh.model === "studio-assembly"
          ? text(request.title ?? "", 100, "Title", { required: false }) || "Assembled cut"
          : fresh.model === "studio-social"
            ? `${size.width ?? 720} × ${size.height ?? 1280} cut`
            : builtinRecipe(request.recipeId)?.title ??
              (getModel(fresh.model)?.edit === "fill"
                ? "Masked fill"
                : getModel(fresh.model)?.edit === "cutout"
                  ? "Background removed"
                  : getModel(fresh.model)?.edit === "upscale"
                    ? "Upscaled still"
                    : kind === "audio"
                      ? fresh.model === "studio-effect"
                        ? "Generated effect"
                        : fresh.model === "studio-voice"
                          ? "Generated narration"
                          : "Generated music"
                      : kind === "video"
                        ? "Generated clip"
                        : "Generated still"),
        String(request.prompt ?? "").slice(0, 400),
        source,
        request.parentAssetId ?? request.referenceAssetId ?? null,
        generation.id,
        timestamp,
      );
  try {
    const [indexed] = await env.DB.batch([
      indexAsset,
      env.DB.prepare(
        "UPDATE generations SET status='saved',output_asset_id=?2,completed_at=?3,updated_at=?3,error_code=NULL,error_detail=NULL WHERE id=?1 AND changes()=1",
      ).bind(generation.id, assetId, timestamp),
    ]);
    if (!(indexed.meta?.changes ?? indexed.changes)) {
      if (!darkroom) await env.MEDIA.delete(assetKey);
      const current = await loadGeneration(env, generation.id);
      if (current.deleted_at) {
        if (!darkroom) await settleReservation(env, generation);
        return eraseDeletedGeneration(env, current);
      }
      return current;
    }
  } catch (error) {
    // An ambiguous D1 reply may already have committed the asset. Preserve it.
    const current = await loadGeneration(env, generation.id);
    if (!darkroom && current.output_asset_id !== assetId) await env.MEDIA.delete(assetKey);
    if (current.status === "saved") {
      if (!darkroom) await settleReservation(env, generation);
      return current;
    }
    if (current.deleted_at) {
      if (!darkroom) await settleReservation(env, generation);
      return eraseDeletedGeneration(env, current);
    }
    // The provider already produced bytes. Keep them retained for a save retry.
    await env.DB.prepare(
      "UPDATE generations SET status='provider_complete',error_code='save_failed',error_detail=?2,updated_at=?3 WHERE id=?1 AND deleted_at IS NULL AND status<>'saved'",
    )
      .bind(generation.id, String(error.message ?? error).slice(0, 200), now())
      .run();
    throw new HttpError(500, "The result was created but could not be saved. Retry saving; it will not generate again.", "save_failed");
  }

  if (!darkroom) await settleReservation(env, generation);
  try { await publishCandidate(env, generation.project_id, assetId, { automatic: true }); }
  catch (error) { console.warn("Automatic publication skipped:", String(error.message ?? error).slice(0, 120)); }
  return loadGeneration(env, generation.id);
}

function mimeFor(format, bytes) {
  if (format === "mp4") return "video/mp4";
  if (format === "mp3") return "audio/mpeg";
  if (format === "wav") return "audio/wav";
  if (format === "m4a") return "audio/mp4";
  if (format === "png") return "image/png";
  if (format === "webp") return "image/webp";
  const sniffed = sniffMedia(bytes, "image/jpeg");
  return sniffed.kind === "image" ? sniffed.mime : "image/jpeg";
}

function kindForMime(mime) {
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "image";
}

function sizeForBytes(mime, bytes) {
  if (mime.startsWith("video/")) return videoInfo(bytes);
  if (mime.startsWith("audio/")) {
    const info = audioInfo(bytes);
    return { width: null, height: null, durationMs: info.durationMs, sampleRate: info.sampleRate, channels: info.channels };
  }
  const size = imageSize(bytes);
  return { width: size.width, height: size.height, durationMs: null };
}

/** Advance one asynchronous job. Safe to call repeatedly from polling or cron. */
export async function advanceGeneration(env, generation) {
  const fresh = await loadGeneration(env, generation.id);
  if (fresh.deleted_at) return eraseDeletedGeneration(env, fresh);

  if (["provider_complete", "saving"].includes(fresh.status) && fresh.retained_key) {
    const stored = await env.MEDIA.get(fresh.retained_key);
    if (stored) {
      const bytes = new Uint8Array(await stored.arrayBuffer());
      return saveGeneration(env, fresh, bytes, formatForMime(fresh.retained_mime));
    }
    if (!isDarkroomGeneration(fresh)) return fresh;
  }

  if (isDarkroomGeneration(fresh) && ["submitting", "unknown", "provider_complete", "saving"].includes(fresh.status)) {
    const output = await recoverDarkroomImage(env, fresh);
    if (output) return saveGeneration(env, fresh, output.bytes, output.format);
  }

  // A result read that failed leaves the job at provider_complete with no saved
  // bytes. Reading the same provider result again is free and idempotent, so a
  // reconcile can recover it without dispatching anything new.
  if (fresh.status === "provider_complete" && !fresh.retained_key && fresh.provider_response_url && fresh.provider_request_id) {
    return completeJob(env, fresh, { responseUrl: fresh.provider_response_url });
  }

  if (fresh.status === "submitting") {
    // A worker can die between the dispatch lease and the provider reply.
    // The provider may or may not have started: never resubmit automatically.
    if (now() - fresh.updated_at > 120_000) {
      await env.DB.prepare(
        "UPDATE generations SET status='unknown',error_code='dispatch_unknown',error_detail='The studio lost the reply before the provider confirmed. Check the provider before retrying.',updated_at=?2 WHERE id=?1 AND status='submitting'",
      )
        .bind(fresh.id, now())
        .run();
      const current = await loadGeneration(env, fresh.id);
      if (isDarkroomGeneration(current) && current.status === "unknown" &&
          current.error_code === "dispatch_unknown" && !safeJson(current.request_json, {}).darkroomDispatched) {
        return failGeneration(env, current, new HttpError(502,
          "This image request stopped before it reached the provider.", "dispatch_not_started"));
      }
      return current;
    }
    return fresh;
  }

  if (!["submitted", "running", "cancel_requested"].includes(fresh.status)) return fresh;
  if (!fresh.provider_request_id) return fresh;

  let status;
  try {
    status = await readVideoStatus(env, fresh);
  } catch (error) {
    // A transient read failure is not a provider failure. A 4xx is a real
    // rejection: keep the request identity and record what the provider said.
    if (error instanceof HttpError && error.definitive) {
      await recordProviderFailure(env, fresh, error, "status");
      return loadGeneration(env, fresh.id);
    }
    return fresh;
  }

  const providerState = status.status.toUpperCase();
  if (providerState === "COMPLETED") {
    // fal can end a queue request as COMPLETED and still return the model's own
    // failure. Treat that as terminal and never fetch a result that cannot exist.
    if (status.error) {
      await recordProviderFailure(
        env,
        fresh,
        Object.assign(
          new HttpError(
            502,
            `Provider finished with an error${status.errorType ? ` (${status.errorType})` : ""}: ${status.error}`,
            classifyProviderFailure(502, { errorType: status.errorType, detail: status.error }),
          ),
          { providerStatus: 200, errorType: status.errorType, stage: "execution" },
        ),
        "execution",
      );
      return loadGeneration(env, fresh.id);
    }
    const model = getModel(fresh.model);
    const request = safeJson(fresh.request_json, {});
    if (model.render === "social" && request.stage === "slate")
      return completeSocialStage(env, fresh, status);
    return completeJob(env, fresh, status);
  }
  if (providerState === "CANCELLED" || providerState === "CANCELED") {
    const changed = await env.DB.prepare("UPDATE generations SET status='cancelled',cancelled_at=?2,updated_at=?2 WHERE id=?1 AND status IN ('submitted','running','cancel_requested') AND provider_request_id=?3 RETURNING id")
      .bind(fresh.id, now(), fresh.provider_request_id)
      .first();
    if (changed) await settleReservation(env, fresh);
    return loadGeneration(env, fresh.id);
  }
  if (providerState === "FAILED" || providerState === "ERROR") {
    const changed = await env.DB.prepare("UPDATE generations SET status='failed',error_code='provider_failed',error_detail='The video provider reported a failed job',updated_at=?2 WHERE id=?1 AND status IN ('submitted','running','cancel_requested') AND provider_request_id=?3 RETURNING id")
      .bind(fresh.id, now(), fresh.provider_request_id)
      .first();
    if (changed) await releaseReservation(env, fresh);
    return loadGeneration(env, fresh.id);
  }
  if (providerState === "IN_PROGRESS" && fresh.status !== "cancel_requested") {
    await env.DB.prepare("UPDATE generations SET status='running',updated_at=?2 WHERE id=?1 AND status IN ('submitted','running')")
      .bind(fresh.id, now())
      .run();
  }
  return loadGeneration(env, fresh.id);
}

function formatForMime(mime) {
  if (!mime) return "jpeg";
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("mpeg")) return "mp3";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  return "jpeg";
}

/** Stage one of the true 9:16 cut: make one vertical slate video from the
 * deterministic 1080×1920 still, keep those bytes as a reusable asset, then
 * compose the selected takes in their chosen order after it. */
async function completeSocialStage(env, generation, status) {
  const claimed = await env.DB.prepare("UPDATE generations SET status='submitting',updated_at=?2 WHERE id=?1 AND status IN ('submitted','running') AND deleted_at IS NULL AND provider_request_id=?3 RETURNING id").bind(generation.id, now(), generation.provider_request_id).first();
  if (!claimed) {
    await env.DB.prepare("UPDATE generations SET status='unknown',error_code='cancel_completed_stage',error_detail='The provider completed a stage after cancellation; no next stage was submitted.',updated_at=?2 WHERE id=?1 AND status='cancel_requested' AND provider_request_id=?3").bind(generation.id,now(),generation.provider_request_id).run();
    return loadGeneration(env, generation.id);
  }
  const request = safeJson(generation.request_json, {});
  let slate;
  try {
    slate = await readSlateResult(env, {
      ...generation,
      provider_response_url: status.responseUrl,
    });
  } catch (error) {
    await env.DB.prepare(
      "UPDATE generations SET status=CASE WHEN error_code='cancel_unconfirmed' THEN 'unknown' ELSE 'submitted' END,error_code=CASE WHEN error_code='cancel_unconfirmed' THEN 'cancel_unconfirmed' ELSE 'slate_unavailable' END,error_detail=?2,updated_at=?3 WHERE id=?1 AND status='submitting' AND provider_request_id=?4",
    )
      .bind(generation.id, String(error.message ?? error).slice(0, 200), now(), generation.provider_request_id)
      .run();
    return loadGeneration(env, generation.id);
  }

  let stored;
  try {
    const download = await downloadMedia(env, slate.url);
    stored = await storeDerivedAsset(env, generation.project_id, {
      bytes: download.bytes,
      mime: download.contentType.includes("webm") ? "video/webm" : "video/mp4",
      title: `9:16 slate video — ${request.title || "storyboard"}`.slice(0, 100),
      caption: `Generated once from the deterministic 1080 × 1920 slate (fal-ai/wan-25-preview/image-to-video, 720p, 5 s). The studio uses its first second and reuses these bytes for later 9:16 renders.`,
      source: "generated",
    });
  } catch (error) {
    await env.DB.prepare(
      "UPDATE generations SET status=CASE WHEN error_code='cancel_unconfirmed' THEN 'unknown' ELSE 'submitted' END,error_code=CASE WHEN error_code='cancel_unconfirmed' THEN 'cancel_unconfirmed' ELSE 'slate_save_failed' END,error_detail=?2,updated_at=?3 WHERE id=?1 AND status='submitting' AND provider_request_id=?4",
    )
      .bind(generation.id, String(error.message ?? error).slice(0, 200), now(), generation.provider_request_id)
      .run();
    return loadGeneration(env, generation.id);
  }

  if (request.compositionId) {
    const composition = await env.DB.prepare("SELECT * FROM compositions WHERE id=?1 AND project_id=?2")
      .bind(request.compositionId, generation.project_id)
      .first();
    if (composition) {
      await cacheSlateOnComposition(env, composition, stored.id);
    }
  }

  const current = await loadGeneration(env, generation.id);
  if (current.deleted_at || current.status !== "submitting" || current.error_code === "cancel_unconfirmed") {
    if (current.status === "submitting") await env.DB.prepare("UPDATE generations SET status='unknown',error_code='cancel_unconfirmed',updated_at=?2 WHERE id=?1 AND status='submitting'").bind(generation.id,now()).run();
    return loadGeneration(env, generation.id);
  }
  const nextRequest = { ...request, stage: "compose", slateVideoAssetId: stored.id };
  return submitSocialCompose(env, generation, nextRequest, stored.id);
}

// Caching the reusable slate is optional. Never replace a storyboard edit that
// landed after this job read it; the job still retains its own slate asset.
export async function cacheSlateOnComposition(env, composition, slateVideoAssetId) {
  const spec = safeJson(composition.spec_json, {});
  spec.slateVideoAssetId = slateVideoAssetId;
  const updated = await env.DB.prepare("UPDATE compositions SET spec_json=?2,updated_at=?3 WHERE id=?1 AND project_id=?4 AND spec_json=?5 AND updated_at=?6 RETURNING id")
    .bind(composition.id, JSON.stringify(spec), Math.max(now(), composition.updated_at + 1), composition.project_id, composition.spec_json, composition.updated_at)
    .first();
  return Boolean(updated);
}

async function submitSocialCompose(env, generation, request, slateVideoAssetId) {
  const model = getModel(generation.model);
  const SLATE_MS = 1000;
  try {
    const slate = await loadAssetRow(env, generation.project_id, slateVideoAssetId);
    if (!slate) throw new HttpError(409, "The saved 9:16 slate is no longer in this project", "slate_unavailable");
    const keyframes = [
      {
        timestamp: 0,
        duration: SLATE_MS,
        url: await signRenderLink(env, { assetId: slate.id, projectId: generation.project_id }),
      },
    ];
    let cursor = SLATE_MS;
    for (const shot of request.shots ?? []) {
      const asset = await loadAssetRow(env, generation.project_id, shot.assetId);
      if (!asset) throw new HttpError(409, "A selected shot is no longer in this project", "shot_unavailable");
      keyframes.push({
        timestamp: cursor,
        duration: Number(shot.durationMs),
        url: await signRenderLink(env, { assetId: asset.id, projectId: generation.project_id }),
      });
      cursor += Number(shot.durationMs);
    }
    const tracks = [{ id: "visual", type: "video", keyframes }];
    tracks.push(...(await audioTracksForRender(env, generation.project_id, request, SLATE_MS)));
    const submitted = await submitAssembly(env, model, tracks);
    const nextRequest = {
      ...request,
      stage: "compose",
      slateMs: SLATE_MS,
      outputWidth: 720,
      outputHeight: 1280,
      totalMs: cursor,
    };
    await env.DB.prepare(
      "UPDATE generations SET request_json=?2,status='submitted',provider_request_id=?3,provider_status_url=?4,provider_response_url=?5,submitted_at=?6,updated_at=?6,error_code=NULL,error_detail=NULL WHERE id=?1",
    )
      .bind(
        generation.id,
        JSON.stringify(nextRequest),
        submitted.requestId,
        submitted.statusUrl,
        submitted.responseUrl,
        now(),
      )
      .run();
    return loadGeneration(env, generation.id);
  } catch (error) {
    return failGeneration(env, generation, error, { dispatched: true });
  }
}

/** Save an intermediate or retained result as a normal owned asset. */
async function storeDerivedAsset(env, projectId, { bytes, mime, title, caption, source = "generated", parentAssetId = null }) {
  const hash = await sha256Hex(bytes);
  const assetId = id("asset");
  const extension = extensionFor(mime);
  const key = `projects/${projectId}/assets/${assetId}/original.${extension}`;
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: mime } });
  const kind = kindForMime(mime);
  const size = sizeForBytes(mime, bytes);
  const timestamp = now();
  await env.DB.prepare(
    `INSERT INTO assets(id,project_id,kind,r2_key,mime,bytes,width,height,duration_ms,sample_rate,channels,sha256,title,caption,source,parent_asset_id,created_at,updated_at)
     VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?17)`,
  )
    .bind(
      assetId,
      projectId,
      kind,
      key,
      mime,
      bytes.length,
      size.width ?? null,
      size.height ?? null,
      size.durationMs ?? null,
      size.sampleRate ?? null,
      size.channels ?? null,
      hash,
      title,
      caption,
      source,
      parentAssetId,
      timestamp,
    )
    .run();
  return env.DB.prepare("SELECT * FROM assets WHERE id=?1").bind(assetId).first();
}

async function audioTracksForRender(env, projectId, request, offsetMs = 0) {
  const tracks = [];
  const push = async (assetId, { startMs = 0, durationMs, role = "audio" }) => {
    const asset = await loadAssetRow(env, projectId, assetId);
    if (!asset) throw new HttpError(409, "A selected audio track is no longer in this project", "audio_unavailable");
    const duration = Math.max(1, Number(durationMs) || Number(asset.duration_ms) || 1);
    tracks.push({
      id: `audio-${tracks.length + 1}-${role}`.slice(0, 60),
      type: "audio",
      keyframes: [
        {
          timestamp: offsetMs + Math.max(0, Number(startMs) || 0),
          duration,
          url: await signRenderLink(env, { assetId: asset.id, projectId }),
        },
      ],
    });
  };

  if (request.audioAssetId) {
    await push(request.audioAssetId, { durationMs: request.totalMs, role: "mix" });
    return tracks;
  }
  for (const track of request.audioTracks ?? []) {
    await push(track.assetId, {
      startMs: track.startMs,
      durationMs: Number(track.trimEndMs) - Number(track.trimStartMs),
      role: track.role,
    });
  }
  return tracks;
}

/** Read the finished provider result, copy its bytes, then save. Model-specific
 * because audio, stills and renders return different result shapes. */
async function completeJob(env, generation, status) {
  if (generation.status === "provider_complete") {
    const fresh = await loadGeneration(env, generation.id);
    if (fresh.status !== "provider_complete" || fresh.provider_request_id !== generation.provider_request_id) return fresh;
  } else {
    const claimed = await env.DB.prepare(`UPDATE generations SET status='provider_complete',
      error_code=CASE WHEN status='cancel_requested' THEN 'completed_before_cancel' ELSE error_code END,updated_at=?2
      WHERE id=?1 AND status IN ('submitted','running','cancel_requested') AND provider_request_id=?3 RETURNING id`)
      .bind(generation.id, now(), generation.provider_request_id).first();
    if (!claimed) return loadGeneration(env, generation.id);
  }

  const model = getModel(generation.model);
  const request = safeJson(generation.request_json, {});
  const providerGeneration = { ...generation, provider_response_url: status.responseUrl };

  let result;
  try {
    result =
      model.kind === "audio"
        ? await readAudioResult(env, providerGeneration)
        : model.kind === "image" && model.edit
          ? await readImageResult(env, providerGeneration)
          : await readRenderResult(env, providerGeneration);
  } catch (error) {
    if (error instanceof HttpError && error.definitive) {
      // 4xx from the result endpoint reproduces a model or permission decision.
      // Stop here instead of polling a result that will never arrive.
      return recordProviderFailure(env, generation, error, "result");
    }
    await env.DB.prepare("UPDATE generations SET error_code='result_unavailable',error_detail=?2,updated_at=?3 WHERE id=?1")
      .bind(generation.id, String(error.message).slice(0, 200), now())
      .run();
    return loadGeneration(env, generation.id);
  }

  let download;
  try {
    download = await downloadMedia(env, result.url);
  } catch (error) {
    await env.DB.prepare("UPDATE generations SET error_code='download_failed',error_detail=?2,updated_at=?3 WHERE id=?1")
      .bind(generation.id, String(error.message).slice(0, 200), now())
      .run();
    return loadGeneration(env, generation.id);
  }
  const format =
    model.kind === "audio"
      ? download.contentType.includes("wav")
        ? "wav"
        : "mp3"
      : model.kind === "image"
        ? download.contentType.includes("png")
          ? "png"
          : download.contentType.includes("webp")
            ? "webp"
            : "jpeg"
        : "mp4";
  return saveGeneration(env, generation, download.bytes, format);
}

function resultFileFor(model, payload) {
  if (!payload) return null;
  if (model.kind === "audio") return payload.audio ?? payload.audio_file ?? null;
  if (model.kind === "image")
    return payload.images?.[0] ?? payload.image ?? payload.mask_image ?? null;
  return (
    payload.video ??
    (typeof payload.video_url === "string"
      ? { url: payload.video_url, content_type: "video/mp4" }
      : null)
  );
}

function outputFormatFor(model, contentType) {
  if (model.kind === "audio")
    return contentType.includes("wav") ? "wav" : "mp3";
  if (model.kind === "image")
    return contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpeg";
  return "mp4";
}

export async function loadGenerationByProviderRequest(env, requestId) {
  return env.DB.prepare(
    "SELECT * FROM generations WHERE provider_request_id=?1 ORDER BY created_at DESC LIMIT 1",
  )
    .bind(requestId)
    .first();
}

/** fal delivers the finished payload to the verified webhook. Save it through
 * the same owned-storage path as a polled result. Re-delivery is a no-op. */
export async function completeFromWebhook(env, generation, payload) {
  const fresh = await loadGeneration(env, generation.id);
  if (!fresh || fresh.deleted_at || !["submitted","running","cancel_requested","provider_complete"].includes(fresh.status) || fresh.provider_request_id !== generation.provider_request_id) return fresh;
  const model = getModel(fresh.model);
  const file = resultFileFor(model, payload);
  if (!file?.url) {
    await env.DB.prepare(
      "UPDATE generations SET status='failed',error_code='provider_invalid',error_detail='The provider webhook carried no usable output',updated_at=?2 WHERE id=?1 AND status IN ('submitted','running','cancel_requested') AND provider_request_id=?3",
    )
      .bind(fresh.id, now(), fresh.provider_request_id)
      .run();
    return loadGeneration(env, fresh.id);
  }
  const claimed = await env.DB.prepare(
    "UPDATE generations SET status='provider_complete',updated_at=?2 WHERE id=?1 AND status IN ('submitted','running','cancel_requested','provider_complete') AND provider_request_id=?3 RETURNING id",
  ).bind(fresh.id, now(), fresh.provider_request_id).first();
  if (!claimed) return loadGeneration(env, fresh.id);
  let download;
  try {
    download = await downloadMedia(env, file.url);
  } catch (error) {
    await env.DB.prepare(
      "UPDATE generations SET error_code='download_failed',error_detail=?2,updated_at=?3 WHERE id=?1",
    )
      .bind(fresh.id, String(error.message ?? error).slice(0, 200), now())
      .run();
    return loadGeneration(env, fresh.id);
  }
  return saveGeneration(env, fresh, download.bytes, outputFormatFor(model, download.contentType));
}

/** A webhook ERROR is the provider's terminal answer. Keep the reservation:
 * a failed execution may still be billed, and nothing here proves a refund. */
export async function failFromWebhook(env, generation, { detail, errorType } = {}) {
  const message = `Provider finished with an error${errorType ? ` (${errorType})` : ""}: ${String(detail ?? "").slice(0, 240)}`;
  const error = new HttpError(
    502,
    message,
    classifyProviderFailure(502, { errorType, detail }),
  );
  error.providerStatus = 200;
  error.errorType = errorType ?? null;
  return recordProviderFailure(env, generation, error, "execution");
}

async function loadAssetRow(env, projectId, assetId) {
  if (!assetId) return null;
  return env.DB.prepare("SELECT * FROM assets WHERE id=?1 AND project_id=?2 AND deleted_at IS NULL")
    .bind(assetId, projectId)
    .first();
}

export async function cancelGeneration(env, generation) {
  const fresh = await loadGeneration(env, generation.id);
  if (fresh.status === "admitted") {
    if (safeJson(fresh.request_json, {}).budgetAdmission !== "atomic-v1") throw new HttpError(409, "This older job's reservation cannot be verified. Do not retry or release it automatically.", "admission_unverified");
    const cancelled = await env.DB.prepare(
      "UPDATE generations SET status='cancelled',cancelled_at=?2,updated_at=?2 WHERE id=?1 AND status='admitted' RETURNING id",
    )
      .bind(fresh.id, now())
      .first();
    if (cancelled) {
      await releaseReservation(env, fresh);
      return loadGeneration(env, fresh.id);
    }
    return loadGeneration(env, fresh.id);
  }
  if (fresh.status === "submitting") {
    await env.DB.prepare("UPDATE generations SET error_code='cancel_unconfirmed',updated_at=?2 WHERE id=?1 AND status='submitting'").bind(fresh.id, now()).run();
    return loadGeneration(env, fresh.id);
  }
  if (["submitted", "running"].includes(fresh.status)) {
    // Claim cancellation intent before network I/O so another poll cannot
    // launch the next paid social stage while the provider call is pending.
    const intent = await env.DB.prepare("UPDATE generations SET status='cancel_requested',updated_at=?2 WHERE id=?1 AND status IN ('submitted','running') AND provider_request_id=?3 RETURNING id").bind(fresh.id,now(),fresh.provider_request_id).first();
    if (!intent) {
      const current = await loadGeneration(env, fresh.id);
      return current.status === "submitting" ? cancelGeneration(env, current) : current;
    }
    try {
      const result = await cancelVideo(env, fresh);
      if (result.accepted) return loadGeneration(env, fresh.id);
    } catch {
      // A lost reply does not prove cancellation; retain the reservation.
    }
    await env.DB.prepare("UPDATE generations SET error_code=CASE WHEN deleted_at IS NULL THEN 'cancel_unconfirmed' ELSE 'erasure_pending' END,updated_at=?2 WHERE id=?1 AND status='cancel_requested' AND provider_request_id=?3").bind(fresh.id, now(), fresh.provider_request_id).run();
    return loadGeneration(env, fresh.id);
  }
  if (["provider_complete", "saving"].includes(fresh.status)) {
    return advanceGeneration(env, fresh);
  }
  return fresh;
}

export async function reconcileGeneration(env, generation) {
  const fresh = await loadGeneration(env, generation.id);
  if (isDarkroomGeneration(fresh)) return advanceGeneration(env, fresh);
  if (fresh.status === "unknown") {
    if (fresh.provider_request_id) return advanceGeneration(env, { ...fresh, status: "submitted" });
    await env.DB.prepare("UPDATE generations SET error_code='needs_support',updated_at=?2 WHERE id=?1")
      .bind(fresh.id, now())
      .run();
    return loadGeneration(env, fresh.id);
  }
  return advanceGeneration(env, fresh);
}

export async function pendingGenerations(env, limit = 8) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM generations WHERE status IN ('submitting','submitted','running','provider_complete','saving') OR (deleted_at IS NOT NULL AND error_code='erasure_pending') ORDER BY updated_at ASC LIMIT ?1",
  )
    .bind(limit)
    .all();
  return results;
}

export { MAX_SHOTS, MAX_SHOT_MS, MAX_TOTAL_MS };

/** Validate an editable composition against the project's own saved clips. */
export async function buildCompositionSpec(env, project, input) {
  const title = text(input.title, 80, "Composition title");
  const shots = Array.isArray(input.shots) ? input.shots : [];
  if (shots.length < 2)
    throw new HttpError(400, "Choose at least two saved clips to assemble", "invalid_shots");
  if (shots.length > MAX_SHOTS)
    throw new HttpError(400, `A composition takes up to ${MAX_SHOTS} shots`, "invalid_shots");

  const ids = [];
  const manifest = [];
  let totalMs = 0;
  for (const shot of shots) {
    const assetId = String(shot?.assetId ?? "");
    if (!/^[a-z0-9_]{4,80}$/i.test(assetId) || ids.includes(assetId))
      throw new HttpError(400, "Each shot must be one saved clip, used once", "invalid_shots");
    const asset = await loadAssetRow(env, project.id, assetId);
    if (!asset || asset.kind !== "video")
      throw new HttpError(400, "Every shot must be a saved clip in this project", "invalid_shots");
    const durationMs = Number(asset.duration_ms);
    if (!hasStoryboardDuration(durationMs))
      throw new HttpError(
        400,
        `${asset.title || "That clip"} is not a bounded clip the studio can assemble`,
        "invalid_shots",
      );
    const hasStart = Object.hasOwn(shot, "trimStartMs");
    const hasEnd = Object.hasOwn(shot, "trimEndMs");
    if (hasStart !== hasEnd)
      throw new HttpError(400, "Provide both shot trim times, or neither for the whole clip", "invalid_shot_trim");
    const start = hasStart ? shot.trimStartMs : 0;
    const end = hasEnd ? shot.trimEndMs : durationMs;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > durationMs || end <= start)
      throw new HttpError(400, "Shot trim times must be whole milliseconds within the saved clip", "invalid_shot_trim");
    const trimmed = start !== 0 || end !== durationMs;
    ids.push(assetId);
    manifest.push({ assetId, title: asset.title || "Clip", durationMs: end - start, ...(trimmed ? { trimStartMs: start, trimEndMs: end } : {}) });
    totalMs += end - start;
  }
  if (totalMs > MAX_TOTAL_MS)
    throw new HttpError(400, `Keep the assembled result under ${MAX_TOTAL_MS / 1000} seconds`, "invalid_shots");

  let audioAssetId = null;
  if (input.audioAssetId) {
    const audio = await loadAssetRow(env, project.id, String(input.audioAssetId));
    if (!audio || audio.kind !== "audio")
      throw new HttpError(400, "Choose a saved audio track from this project", "invalid_audio");
    audioAssetId = audio.id;
  }

  const audioTracks = [];
  if (input.audioTracks !== undefined) {
    if (!Array.isArray(input.audioTracks) || input.audioTracks.length > 4)
      throw new HttpError(400, "A mix takes up to four saved audio tracks", "invalid_audio");
    for (const [index, track] of input.audioTracks.entries()) {
      if (!track || typeof track !== "object" || Array.isArray(track))
        throw new HttpError(400, "Each audio track needs an asset and a role", "invalid_audio");
      const audio = await loadAssetRow(env, project.id, String(track.assetId ?? ""));
      if (!audio || audio.kind !== "audio")
        throw new HttpError(400, "Every audio track must be a saved audio asset in this project", "invalid_audio");
      const role = ["music", "voice", "effect"].includes(track.role) ? track.role : "music";
      const durationMs = Number(audio.duration_ms);
      if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 30 * 60 * 1000)
        throw new HttpError(400, "That audio track is not a bounded saved asset", "invalid_audio");
      const trimStartMs = Math.max(0, Math.round(Number(track.trimStartMs) || 0));
      const trimEndMs = Math.min(
        durationMs,
        Math.round(Number(track.trimEndMs) || durationMs),
      );
      if (trimEndMs - trimStartMs < 250)
        throw new HttpError(400, "Keep at least a quarter second of each audio track", "invalid_audio");
      const gainDb = Number(track.gainDb ?? 0);
      if (!Number.isFinite(gainDb) || gainDb < -24 || gainDb > 12)
        throw new HttpError(400, "Track gain must stay between -24 dB and +12 dB", "invalid_audio");
      const fadeInMs = Math.max(0, Math.round(Number(track.fadeInMs) || 0));
      const fadeOutMs = Math.max(0, Math.round(Number(track.fadeOutMs) || 0));
      if (fadeInMs > 3000 || fadeOutMs > 3000 || fadeInMs + fadeOutMs > trimEndMs - trimStartMs)
        throw new HttpError(400, "Fades must fit inside the trimmed track and stay under three seconds", "invalid_audio");
      const startMs = Math.max(0, Math.round(Number(track.startMs) || 0));
      if (startMs >= totalMs)
        throw new HttpError(400, "An audio track cannot start after the picture ends", "invalid_audio");
      audioTracks.push({
        assetId: audio.id,
        role,
        startMs,
        trimStartMs,
        trimEndMs,
        gainDb: Math.round(gainDb * 10) / 10,
        fadeInMs,
        fadeOutMs,
      });
      if (audioTracks.length !== index + 1) throw new HttpError(400, "Keep audio tracks in order", "invalid_audio");
    }
  }

  let slateAssetId = null;
  if (input.slateAssetId) {
    const slate = await loadAssetRow(env, project.id, String(input.slateAssetId));
    if (!slate || slate.kind !== "image")
      throw new HttpError(400, "The 9:16 slate must be a saved still in this project", "invalid_slate");
    slateAssetId = slate.id;
  }
  let slateVideoAssetId = null;
  if (input.slateVideoAssetId) {
    const slateVideo = await loadAssetRow(env, project.id, String(input.slateVideoAssetId));
    if (!slateVideo || slateVideo.kind !== "video")
      throw new HttpError(400, "The 9:16 slate video must be a saved clip in this project", "invalid_slate");
    slateVideoAssetId = slateVideo.id;
  }

  const trimVersioned = manifest.some(shot => Object.hasOwn(shot, "trimStartMs"));
  return { title, shots: manifest, audioAssetId, audioTracks, slateAssetId, slateVideoAssetId, totalMs, ...(trimVersioned ? { trimVersioned: true } : {}) };
}

export async function createComposition(env, project, input) {
  const spec = await buildCompositionSpec(env, project, input);
  const compositionId = id("cmp");
  const timestamp = now();
  await env.DB.prepare(
    "INSERT INTO compositions(id,project_id,title,spec_json,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?5)",
  )
    .bind(compositionId, project.id, spec.title, JSON.stringify(spec), timestamp)
    .run();
  return { id: compositionId, projectId: project.id, ...spec, createdAt: timestamp, updatedAt: timestamp };
}

/** Save a revision-checked song plan as an ordinary editable storyboard.
 * This only saves metadata: it does not submit, mix, render or spend. */
export async function createStoryboardFromSongPlan(env, project, planId, input) {
  const revision = input.expectedRevision;
  const audioRole = input.audioRole === undefined ? "music" : input.audioRole;
  if (!["music", "voice", "effect"].includes(audioRole))
    throw new HttpError(400, "Choose music, narration or sound effect for the audio", "invalid_audio_role");
  if (!Number.isSafeInteger(revision) || revision < 1)
    throw new HttpError(400, "Provide the plan revision you last read", "invalid_revision");
  const plan = await env.DB.prepare("SELECT * FROM song_plans WHERE id=?1 AND project_id=?2").bind(planId, project.id).first();
  if (!plan) throw new HttpError(404, "Song plan not found", "not_found");
  if (plan.revision !== revision) throw new HttpError(409, "This plan changed. Reload it before making a storyboard.", "revision_conflict");
  const source = await loadAssetRow(env, project.id, plan.song_asset_id);
  if (!source || source.kind !== "audio" || source.sha256 !== plan.song_sha256)
    throw new HttpError(409, "The source song is no longer available or has changed", "song_unavailable");
  const song = safeJson(plan.spec_json, {});
  if (!Array.isArray(song.scenes) || song.scenes.length < 2 || song.scenes.length > 6)
    throw new HttpError(400, "Choose two to six scenes", "invalid_shots");
  let starts = new Map();
  if (input.sceneStarts !== undefined) {
    if (!Array.isArray(input.sceneStarts) || input.sceneStarts.length !== song.scenes.length)
      throw new HttpError(400, "Provide one source in-point for each saved scene.", "invalid_scene_starts");
    for (const entry of input.sceneStarts) {
      if (!entry || typeof entry !== "object" || Object.keys(entry).some(key => key !== "sceneId" && key !== "startMs") || typeof entry.sceneId !== "string" || !Number.isSafeInteger(entry.startMs) || entry.startMs < 0 || starts.has(entry.sceneId) || !song.scenes.some(scene => scene.id === entry.sceneId))
        throw new HttpError(400, "Scene in-points must be unique non-negative milliseconds for the saved scenes.", "invalid_scene_starts");
      starts.set(entry.sceneId, entry.startMs);
    }
  }
  const shots = [];
  const originScenes = [];
  for (const [index, scene] of song.scenes.entries()) {
    if (!scene.selectedTakeId) throw new HttpError(400, `Choose a saved take for scene ${index + 1} first`, "take_required");
    const take = await loadAssetRow(env, project.id, scene.selectedTakeId);
    if (!take || take.kind !== "video") throw new HttpError(400, `The take for scene ${index + 1} is unavailable`, "take_unavailable");
    const sceneMs = scene.endMs - scene.startMs;
    const takeMs = Number(take.duration_ms);
    if (!Number.isSafeInteger(sceneMs) || sceneMs <= 0 || !Number.isSafeInteger(takeMs) || takeMs < sceneMs)
      throw new HttpError(400, `Scene ${index + 1} needs a take at least as long as its timing. Choose a longer take or adjust the scene.`, "take_duration_mismatch");
    const start = starts.get(scene.id) ?? scene.inPointMs ?? 0;
    const end = start + sceneMs;
    if (!Number.isSafeInteger(end) || end > takeMs)
      throw new HttpError(400, `Scene ${index + 1} extends past its selected take. Choose an earlier in-point.`, "take_duration_mismatch");
    const needsTrim = start !== 0 || end !== takeMs;
    if (needsTrim && input.allowTrim !== true)
      throw new HttpError(400, `Scene ${index + 1} uses part of a take. Confirm its selected range before making the storyboard.`, "take_trim_confirmation_required");
    const trim = needsTrim ? { trimStartMs: start, trimEndMs: end } : {};
    shots.push({ assetId: take.id, ...trim });
    originScenes.push({ id: scene.id, selectedTakeId: scene.selectedTakeId, startMs: scene.startMs, endMs: scene.endMs, ...trim });
  }
  const spec = await buildCompositionSpec(env, project, {
    title: song.title, shots, audioTracks: [{ assetId: source.id, role: audioRole, startMs: 0, trimStartMs: song.startMs, trimEndMs: song.endMs, gainDb: 0, fadeInMs: 0, fadeOutMs: 0 }],
  });
  if (spec.totalMs !== song.endMs - song.startMs || spec.shots.some((shot, index) => shot.durationMs !== song.scenes[index].endMs - song.scenes[index].startMs))
    throw new HttpError(409, "A take changed while preparing the storyboard. Reload the plan and review the ranges.", "take_changed");
  spec.originSongPlan = { id: plan.id, revision, songSha256: plan.song_sha256, sourceStartMs: song.startMs, sourceEndMs: song.endMs, scenes: originScenes };
  const orderedStarts = song.scenes.map(scene => starts.get(scene.id) ?? scene.inPointMs ?? 0);
  const cutKey = JSON.stringify(audioRole === "music" ? { projectId: project.id, planId: plan.id, revision, orderedStarts } : { projectId: project.id, planId: plan.id, revision, orderedStarts, audioRole });
  const compositionId = audioRole !== "music" || orderedStarts.some(Boolean)
    ? `cmp_song_cut_${(await sha256Hex(new TextEncoder().encode(cutKey))).slice(0, 40)}`
    : `cmp_song_${plan.id}_${revision}`;
  const matchesRequestedShots = (row) => {
    const current = safeJson(row.spec_json, {});
    const ranges = items => (items ?? []).map(shot => [shot.assetId, shot.trimStartMs ?? 0, shot.trimEndMs ?? shot.durationMs]);
    const sameShots = JSON.stringify(ranges(current.shots)) === JSON.stringify(ranges(spec.shots));
    // Older clients reopen their existing composition without rewriting edits.
    // An explicit role must never silently reopen a different edited soundtrack.
    const sameTracks = input.audioRole === undefined || JSON.stringify(current.audioTracks ?? []) === JSON.stringify(spec.audioTracks);
    return sameShots && sameTracks;
  };
  let existing = await env.DB.prepare("SELECT * FROM compositions WHERE id=?1 AND project_id=?2").bind(compositionId, project.id).first();
  if (existing) {
    const currentPlan = await env.DB.prepare("SELECT revision FROM song_plans WHERE id=?1 AND project_id=?2").bind(plan.id, project.id).first();
    if (!currentPlan || currentPlan.revision !== revision) throw new HttpError(409, "This plan changed. Reload it before making a storyboard.", "revision_conflict");
    if (!matchesRequestedShots(existing)) throw new HttpError(409, "This storyboard's saved shots or soundtrack were edited. Review the existing storyboard before continuing.", "storyboard_changed");
    return { composition: { id: existing.id, projectId: existing.project_id, createdAt: existing.created_at, updatedAt: existing.updated_at, ...safeJson(existing.spec_json, {}) }, created: false };
  }
  const timestamp = now();
  const created = await env.DB.prepare(`INSERT OR IGNORE INTO compositions(id,project_id,title,spec_json,created_at,updated_at)
    SELECT ?1,?2,?3,?4,?5,?5 WHERE EXISTS (SELECT 1 FROM song_plans WHERE id=?6 AND project_id=?2 AND revision=?7) RETURNING *`)
    .bind(compositionId, project.id, spec.title, JSON.stringify(spec), timestamp, plan.id, revision).first();
  if (!created) {
    existing = await env.DB.prepare("SELECT * FROM compositions WHERE id=?1 AND project_id=?2").bind(compositionId, project.id).first();
    if (!existing) throw new HttpError(409, "This plan changed. Reload it before making a storyboard.", "revision_conflict");
    if (!matchesRequestedShots(existing)) throw new HttpError(409, "This storyboard's saved shots or soundtrack were edited. Review the existing storyboard before continuing.", "storyboard_changed");
  }
  const row = created || existing;
  return { composition: { id: row.id, projectId: row.project_id, createdAt: row.created_at, updatedAt: row.updated_at, ...safeJson(row.spec_json, {}) }, created: Boolean(created) };
}

/** Editing keeps the composition id, so earlier renders still point at the cut
 * they were made from and the manifest is never rewritten retroactively. */
export async function updateComposition(env, project, composition, input) {
  const baseline = composition.spec_json === undefined
    ? await env.DB.prepare("SELECT * FROM compositions WHERE id=?1 AND project_id=?2").bind(composition.id, project.id).first()
    : composition;
  if (!baseline) throw new HttpError(404, "Storyboard not found", "not_found");
  const previous = safeJson(baseline.spec_json, {});
  const requiresVersion = previous.trimVersioned === true || (previous.shots ?? []).some(shot => Object.hasOwn(shot, "trimStartMs") || Object.hasOwn(shot, "trimEndMs")) ||
    (Array.isArray(input.shots) && input.shots.some(shot => shot && (Object.hasOwn(shot, "trimStartMs") || Object.hasOwn(shot, "trimEndMs"))));
  if (requiresVersion && (!Number.isSafeInteger(input.expectedUpdatedAt) || input.expectedUpdatedAt !== baseline.updated_at))
    throw new HttpError(409, "This storyboard changed or needs its saved version. Reload it before saving.", "revision_conflict");
  for (const shot of previous.shots ?? []) {
    const incoming = Array.isArray(input.shots) ? input.shots.find(item => item?.assetId === shot.assetId) : undefined;
    if (incoming && (Object.hasOwn(shot, "trimStartMs") || Object.hasOwn(shot, "trimEndMs")) &&
        (!Object.hasOwn(incoming, "trimStartMs") || !Object.hasOwn(incoming, "trimEndMs")))
      throw new HttpError(400, "This storyboard has trimmed shots. Include both trim times when saving it.", "shot_trim_required");
  }
  const spec = await buildCompositionSpec(env, project, input);
  if (requiresVersion) spec.trimVersioned = true;
  // This is historical origin, not a claim that later edits still match the plan.
  const originSongPlan = previous.originSongPlan;
  if (originSongPlan) spec.originSongPlan = originSongPlan;
  const fresh = await env.DB.prepare("UPDATE compositions SET title=?2,spec_json=?3,updated_at=?4 WHERE id=?1 AND project_id=?5 AND spec_json=?6 AND updated_at=?7 RETURNING *")
    .bind(composition.id, spec.title, JSON.stringify(spec), Math.max(now(), baseline.updated_at + 1), project.id, baseline.spec_json, baseline.updated_at)
    .first();
  if (!fresh) throw new HttpError(409, "This storyboard changed. Reload it before saving.", "revision_conflict");
  return {
    id: fresh.id,
    projectId: fresh.project_id,
    title: fresh.title,
    createdAt: fresh.created_at,
    updatedAt: fresh.updated_at,
    ...safeJson(fresh.spec_json, {}),
  };
}

/** Create one durable render job for a saved composition. The manifest is
 * copied into the job, so a later edit never rewrites what was rendered. */
export async function createRender(env, project, composition, input) {
  const model = getModel(input.model ?? "studio-assembly");
  if (!model.render) throw new HttpError(400, "Choose a supported render", "invalid_model");
  const clientRequestId = String(input.clientRequestId ?? "").slice(0, 80);
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(clientRequestId))
    throw new HttpError(400, "A client request id is required", "invalid_request");

  const spec = safeJson(composition.spec_json, { shots: [], audioAssetId: null, audioTracks: [], totalMs: 0 });
  if ((spec.shots ?? []).some(shot => Object.hasOwn(shot, "trimStartMs") || Object.hasOwn(shot, "trimEndMs")))
    throw new HttpError(400, "Provider rendering does not support trimmed shots. Choose full clips for this render.", "provider_shot_trim_unsupported");
  const existing = await env.DB.prepare(
    "SELECT * FROM generations WHERE project_id=?1 AND client_request_id=?2",
  )
    .bind(project.id, clientRequestId)
    .first();
  const validateReplay = row => validateRenderReplay(row, model, composition);
  if (existing) { validateReplay(existing); return { generation: existing, created: false }; }

  let needsMix = (spec.audioTracks ?? []).some(
    (track) => track.trimStartMs || track.gainDb || track.fadeInMs || track.fadeOutMs || track.startMs,
  );
  if (!spec.audioAssetId && !needsMix) {
    for (const track of spec.audioTracks ?? []) {
      const audio = await loadAssetRow(env, project.id, track.assetId);
      if (!audio || track.trimEndMs < Number(audio.duration_ms)) { needsMix = true; break; }
    }
  }
  if (needsMix && !spec.audioAssetId) {
    // The compose endpoint has no per-track in-point, gain or fade fields.
    // The interface mixes those deterministically in the browser and saves
    // the result as audioAssetId; a direct API caller must do the same.
    throw new HttpError(
      400,
      "Trim, gain, fades and offsets need a rendered mix. Use the studio's Mix soundtrack control, which saves the mixed WAV first; the separate tracks stay as lineage.",
      "mix_required",
    );
  }
  if (model.render === "social") {
    // The selected order is preserved. A deliberate 1080 × 1920 slate opens the
    // cut, and compose fits every selected take into that frame after it.
    if ((spec.shots ?? []).length < 2)
      throw new HttpError(400, "A 9:16 cut needs at least two saved takes", "no_shots");
    if (!spec.slateAssetId)
      throw new HttpError(
        400,
        "A 9:16 cut needs a saved 1080 × 1920 slate. Use the studio's Make 9:16 cut control; it creates one before rendering.",
        "no_slate",
      );
  }

  // A saved slate video is reused, so only the final compose is charged.
  const cost = model.render === "social" && spec.slateVideoAssetId ? 20_000 : model.costMicro;
  const generationId = id("gen");
  const timestamp = now();
  const insert = env.DB.prepare(
      `INSERT INTO generations(id,project_id,composition_id,client_request_id,kind,recipe_id,provider,model,request_json,status,cost_estimate_micro,cost_reserved_micro,created_at,updated_at,error_code)
       SELECT ?1,?2,?3,?4,'video','composition',?5,?6,?7,CASE WHEN EXISTS(SELECT 1 FROM budgets WHERE project_id=?2 AND period=?11 AND reserved_micro+spent_micro+?9<=allowance_micro) THEN 'admitted' ELSE 'failed' END,?8,CASE WHEN EXISTS(SELECT 1 FROM budgets WHERE project_id=?2 AND period=?11 AND reserved_micro+spent_micro+?9<=allowance_micro) THEN ?9 ELSE 0 END,?10,?10,CASE WHEN EXISTS(SELECT 1 FROM budgets WHERE project_id=?2 AND period=?11 AND reserved_micro+spent_micro+?9<=allowance_micro) THEN NULL ELSE 'budget_exhausted' END`,
    )
      .bind(
        generationId,
        project.id,
        composition.id,
        clientRequestId,
        model.provider,
        model.id,
        JSON.stringify({
          budgetAdmission: "atomic-v1",
          compositionId: composition.id,
          title: composition.title,
          shots: spec.shots,
          audioAssetId: spec.audioAssetId ?? null,
          audioTracks: spec.audioTracks ?? [],
          slateAssetId: spec.slateAssetId ?? null,
          slateVideoAssetId: spec.slateVideoAssetId ?? null,
          totalMs: spec.totalMs,
          variant: model.render,
          stage: model.render === "social" ? "slate" : "compose",
          renderStep: model.render === "social" ? 2 : 1,
        }),
        cost,
        cost,
        timestamp,
        periodKey(timestamp),
      );
  const admitted = await admitJob(env, project.id, generationId, clientRequestId, cost, timestamp, insert, validateReplay);
  return { ...admitted, model };
}

/** Submit the render. Exported so the worker can dispatch immediately. */
export async function dispatchRender(env, generation) {
  const model = getModel(generation.model);
  const request = safeJson(generation.request_json, {});
  if (!(await claim(env, generation.id, "admitted", "submitting"))) {
    const current = await loadGeneration(env, generation.id);
    if (current.status === "admitted" && safeJson(current.request_json, {}).budgetAdmission !== "atomic-v1") throw new HttpError(409, "This older job's reservation cannot be verified. Do not retry it automatically.", "admission_unverified");
    return current;
  }

  try {
    const shots = [];
    for (const shot of request.shots ?? []) {
      const asset = await loadAssetRow(env, generation.project_id, shot.assetId);
      if (!asset) throw new HttpError(409, "A selected shot is no longer in this project", "shot_unavailable");
      shots.push({
        assetId: asset.id,
        durationMs: Number(shot.durationMs),
        portrait: Number(asset.height) > Number(asset.width),
      });
    }
    // The selected order is the edit. Never sort it for a frame size.
    const keyframes = [];
    let cursor = 0;
    for (const shot of shots) {
      keyframes.push({
        timestamp: cursor,
        duration: shot.durationMs,
        url: await signRenderLink(env, { assetId: shot.assetId, projectId: generation.project_id }),
      });
      cursor += shot.durationMs;
    }

    if (model.render === "social") {
      if (request.slateVideoAssetId) {
        const fresh = { ...generation, request_json: JSON.stringify({ ...request, stage: "compose" }) };
        return submitSocialCompose(env, fresh, { ...request, stage: "compose" }, request.slateVideoAssetId);
      }
      const slate = await loadAssetRow(env, generation.project_id, request.slateAssetId);
      if (!slate || slate.kind !== "image")
        throw new HttpError(409, "The 9:16 slate is no longer in this project", "slate_unavailable");
      const object = await env.MEDIA.get(slate.r2_key);
      if (!object) throw new HttpError(410, "The 9:16 slate bytes are unavailable", "slate_unavailable");
      const bytes = new Uint8Array(await object.arrayBuffer());
      const dataUri = `data:${slate.mime};base64,${toBase64(bytes)}`;
      const submitted = await submitSlateVideo(env, dataUri);
      await env.DB.prepare(
        "UPDATE generations SET status='submitted',provider_request_id=?2,provider_status_url=?3,provider_response_url=?4,submitted_at=?5,updated_at=?5 WHERE id=?1 AND status='submitting'",
      )
        .bind(generation.id, submitted.requestId, submitted.statusUrl, submitted.responseUrl, now())
        .run();
      return loadGeneration(env, generation.id);
    }

    const tracks = [{ id: "visual", type: "video", keyframes }];
    tracks.push(...(await audioTracksForRender(env, generation.project_id, request)));
    const submitted = await submitAssembly(env, model, tracks);
    await env.DB.prepare(
      "UPDATE generations SET status='submitted',provider_request_id=?2,provider_status_url=?3,provider_response_url=?4,submitted_at=?5,updated_at=?5 WHERE id=?1 AND status='submitting'",
    )
      .bind(generation.id, submitted.requestId, submitted.statusUrl, submitted.responseUrl, now())
      .run();
    return loadGeneration(env, generation.id);
  } catch (error) {
    return failGeneration(env, generation, error, { dispatched: true });
  }
}
