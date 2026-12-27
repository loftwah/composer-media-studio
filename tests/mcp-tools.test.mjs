import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createStudioMcpHandler } from '../src/mcp/tools.mjs';
import worker from '../src/worker.mjs';
import { createSession } from '../src/lib/auth.mjs';
import { setup, addAsset } from './harness.mjs';

async function connect(dispatch, versionNegotiation = { mode: 'auto' }) {
  const server = createStudioMcpHandler(dispatch);
  const client = new Client({ name: 'studio-test', version: '1.0.0' }, { versionNegotiation });
  const transport = new StreamableHTTPClientTransport(new URL('https://studio.test/mcp'), {
    fetch: (url, init) => server.fetch(new Request(url, init)),
  });
  await client.connect(transport);
  return client;
}

test('MCP SDK discovers actual read tools and reads existing scoped Studio records', async () => {
  const { env, project } = await setup();
  const cookie = 'studio_session=' + await createSession(env, { mode: 'bridge', actor: 'user', workspace: 'workspace', project: project.id, actions: ['read'] });
  let active = true;
  const calls = [];
  const client = await connect(async ({ method, path }) => {
    calls.push(path);
    if (!active) return { status: 403, body: { error: { code: 'forbidden', message: 'Grant revoked' } } };
    const response = await worker.fetch(new Request('https://studio.test' + path, { method, headers: { cookie } }), env);
    return { status: response.status, body: await response.json() };
  });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), ['studio_add_review_note', 'studio_apply_scene_proposal', 'studio_begin_asset_upload', 'studio_create_footage_plan', 'studio_create_promo_brief', 'studio_create_release_link', 'studio_create_song_plan', 'studio_create_storyboard', 'studio_diagnose_shot', 'studio_download_asset_chunk', 'studio_export_portable_manifest', 'studio_export_project', 'studio_export_song_captions', 'studio_find_files', 'studio_get_asset', 'studio_get_brief', 'studio_get_job', 'studio_get_project', 'studio_get_promo_cut', 'studio_get_song_release', 'studio_get_subject_versions', 'studio_import_share_artwork', 'studio_inspect_job', 'studio_link_promo_cut', 'studio_list_footage_plans', 'studio_list_models', 'studio_list_projects', 'studio_list_promo_briefs', 'studio_list_release_links', 'studio_list_review_rooms', 'studio_list_song_plans', 'studio_list_song_releases', 'studio_list_subjects', 'studio_list_work', 'studio_plan_work', 'studio_preview_scene_proposal', 'studio_preview_shot_input', 'studio_propose_brief', 'studio_propose_song_release', 'studio_publish_asset', 'studio_rename_asset', 'studio_report_work', 'studio_retire_release_link', 'studio_save_work', 'studio_search_assets', 'studio_storyboard_from_song_plan', 'studio_update_footage_plan', 'studio_update_project', 'studio_update_promo_brief', 'studio_update_song_captions', 'studio_update_song_plan', 'studio_update_storyboard', 'studio_withdraw_publication']);
  const state = await client.callTool({ name: 'studio_list_projects', arguments: {} });
  assert.equal(state.structuredContent.projects[0].id, project.id);
  const wrong = await client.callTool({ name: 'studio_get_project', arguments: { projectId: 'prj_other' } });
  assert.equal(wrong.isError, true);
  active = false;
  const revoked = await client.callTool({ name: 'studio_get_project', arguments: { projectId: project.id } });
  assert.equal(revoked.isError, true);
  assert.match(revoked.content[0].text, /Grant revoked/);
  const before = calls.length;
  const invalid = await client.callTool({ name: 'studio_get_project', arguments: { projectId: '../api/state' } });
  assert.equal(invalid.isError, true);
  assert.equal(calls.length, before);
  await client.close();
});

test('the tool core cannot be instantiated without an authorization dispatcher', () => {
  assert.throws(() => createStudioMcpHandler(), /authorized Studio dispatcher/);
});

test('2025 handshake clients also discover the same tools', async () => {
  const client = await connect(async () => ({ status: 200, body: { models: [] } }), { mode: 'legacy' });
  const { tools } = await client.listTools();
  assert.ok(tools.some(tool => tool.name === 'studio_list_models'));
  const job = tools.find(tool => tool.name === 'studio_get_job');
  assert.equal(job.annotations.readOnlyHint, true);
  const result = await client.callTool({ name: 'studio_list_models', arguments: {} });
  assert.deepEqual(result.structuredContent, { models: [] });
  await client.close();
});

test('MCP song plans respect the project grant and share the real revisioned API state', async () => {
  const { env, project } = await setup();
  await addAsset(env, project, { id: 'asset_song1', kind: 'audio', durationMs: 40000 });
  let cookie = 'studio_session=' + await createSession(env);
  const scopedCookie = 'studio_session=' + await createSession(env, { mode: 'bridge', actor: 'user', workspace: 'workspace', project: project.id, actions: ['read'] });
  const client = await connect(async ({ method, path, body }) => {
    const response = await worker.fetch(new Request('https://studio.test' + path, { method, headers: { cookie, origin: 'https://studio.test', 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), env);
    return { status: response.status, body: await response.json() };
  });
  try {
    const created = await client.callTool({ name: 'studio_create_song_plan', arguments: { projectId: project.id, songAssetId: 'asset_song1', rightsConfirmed: true, title: 'Fictional song', aspect: '16:9', startMs: 0, endMs: 30000, sceneCount: 4 } });
    assert.equal(created.isError, undefined, JSON.stringify(created));
    assert.equal(created.structuredContent.plan.revision, 1);
    const planId = created.structuredContent.plan.id;
    const saved = await client.callTool({ name: 'studio_update_song_captions', arguments: { projectId: project.id, planId, expectedRevision: 1, rightsConfirmed: true, cues: [{ id: 'cue_test1', startMs: 1000, endMs: 2000, text: 'Original fictional words' }] } });
    assert.equal(saved.structuredContent.plan.revision, 2);
    const exported = await client.callTool({ name: 'studio_export_song_captions', arguments: { projectId: project.id, planId, format: 'vtt' } });
    assert.match(exported.structuredContent.content, /WEBVTT/);
    const file = await worker.fetch(new Request(`https://studio.test/api/projects/${project.id}/song-plans/${planId}/captions?format=srt&download=1`, { headers: { cookie } }), env);
    assert.equal(file.status, 200); assert.match(file.headers.get('content-type'), /application\/x-subrip/); assert.equal(file.headers.get('cache-control'), 'no-store');
    assert.match(await file.text(), /Original fictional words/);
    const lrc = await client.callTool({ name: 'studio_export_song_captions', arguments: { projectId: project.id, planId, format: 'lrc' } });
    assert.equal(lrc.structuredContent.content, '[00:01.00]Original fictional words\n');
    const lrcFile = await worker.fetch(new Request(`https://studio.test/api/projects/${project.id}/song-plans/${planId}/captions?format=lrc&download=1`, { headers: { cookie } }), env);
    assert.equal(lrcFile.status, 200); assert.match(lrcFile.headers.get('content-type'), /text\/plain/); assert.equal(lrcFile.headers.get('cache-control'), 'no-store'); assert.equal(lrcFile.headers.get('content-disposition'), 'attachment; filename="captions.lrc"');
    assert.equal(await lrcFile.text(), '[00:01.00]Original fictional words\n');

    await addAsset(env,project,{id:'asset_take1',kind:'video',durationMs:9000});
    const {title,aspect,startMs,endMs,scenes} = created.structuredContent.plan;
    const takeNotes = [{assetId:'asset_take1',note:'Cut on the snare'}];
    scenes[0].takeNotes = takeNotes;
    scenes[0].selectedTakeId = 'asset_take1';
    scenes[0].inPointMs = 250;
    const edit = {name:'studio_update_song_plan',arguments:{projectId:project.id,planId,expectedRevision:2,title,aspect,startMs,endMs,scenes}};
    const changed = await client.callTool(edit);
    assert.equal(changed.structuredContent?.plan.revision,3,JSON.stringify(changed));
    cookie = scopedCookie;
    edit.arguments.expectedRevision = 3;
    assert.equal((await client.callTool(edit)).isError,true);
    const reviewed = await client.callTool({name:'studio_list_song_plans',arguments:{projectId:project.id}});
    assert.deepEqual(reviewed.structuredContent.plans[0].scenes[0].takeNotes,takeNotes);
    assert.equal(reviewed.structuredContent.plans[0].scenes[0].inPointMs,250);
    cookie = scopedCookie;
    const read = await client.callTool({ name: 'studio_list_song_plans', arguments: { projectId: project.id } });
    assert.equal(read.structuredContent.plans[0].id, created.structuredContent.plan.id);
    const denied = await client.callTool({ name: 'studio_list_song_plans', arguments: { projectId: 'prj_other' } });
    assert.equal(denied.isError, true);
    const deniedExport = await client.callTool({ name: 'studio_export_song_captions', arguments: { projectId: 'prj_other', planId, format: 'vtt' } });
    assert.equal(deniedExport.isError, true);
  } finally { await client.close(); }
});

test('MCP footage cut maps use existing authorised project and cannot read another project', async () => {
  const { env, project } = await setup();
  await addAsset(env, project, { id: 'asset_source1', kind: 'video', durationMs: 40000 });
  let cookie = 'studio_session=' + await createSession(env);
  const scopedCookie = 'studio_session=' + await createSession(env, { mode: 'bridge', actor: 'user', workspace: 'workspace', project: project.id, actions: ['read'] });
  const client = await connect(async ({ method, path, body }) => {
    const response = await worker.fetch(new Request('https://studio.test' + path, { method, headers: { cookie, origin: 'https://studio.test', 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), env);
    return { status: response.status, body: await response.json() };
  });
  try {
    const created=await client.callTool({name:'studio_create_footage_plan',arguments:{projectId:project.id,sourceAssetId:'asset_source1',rightsConfirmed:true,title:'Fictional clip',aspect:'16:9',sourceStartMs:0,sourceEndMs:20000,sceneCount:4}});
    assert.equal(created.isError,undefined,JSON.stringify(created));
    assert.equal(created.structuredContent.plan.revision,1);
    cookie=scopedCookie;
    const read=await client.callTool({name:'studio_list_footage_plans',arguments:{projectId:project.id}});
    assert.equal(read.structuredContent.plans[0].id,created.structuredContent.plan.id);
    const denied=await client.callTool({name:'studio_list_footage_plans',arguments:{projectId:'prj_other'}});
    assert.equal(denied.isError,true);
  } finally { await client.close(); }
});

test('MCP turns an authorised ready song plan into the same saved storyboard without spending', async () => {
  const { createSongPlan, updateSongPlan } = await import('../src/lib/song-plans.ts');
  const { env, project } = await setup();
  await addAsset(env, project, { id: 'asset_song1', kind: 'audio', durationMs: 20000 });
  for (let i = 1; i <= 4; i++) await addAsset(env, project, { id: `asset_take0${i}`, kind: 'video', durationMs: i === 1 ? 5200 : 5000 });
  const plan = await createSongPlan(env, project, { songAssetId: 'asset_song1', rightsConfirmed: true, title: 'Fictional film', aspect: '16:9', startMs: 0, endMs: 20000, sceneCount: 4 });
  await updateSongPlan(env, project, plan.id, { ...plan, expectedRevision: 1, scenes: plan.scenes.map((scene, i) => ({ ...scene, selectedTakeId: `asset_take0${i+1}` })) });
  const cookie = 'studio_session=' + await createSession(env);
  const client = await connect(async ({method, path, body}) => {
    const response = await worker.fetch(new Request('https://studio.test' + path, { method, headers: { cookie, origin: 'https://studio.test', 'content-type': 'application/json' }, ...(body ? {body: JSON.stringify(body)} : {}) }), env);
    return { status: response.status, body: await response.json() };
  });
  try {
    const refused = await client.callTool({name:'studio_storyboard_from_song_plan',arguments:{projectId:project.id,planId:plan.id,expectedRevision:2}});
    assert.equal(refused.isError,true);
    const first = await client.callTool({name:'studio_storyboard_from_song_plan',arguments:{projectId:project.id,planId:plan.id,expectedRevision:2,allowTrim:true}});
    assert.equal(first.isError,undefined,JSON.stringify(first)); assert.equal(first.structuredContent.created,true);
    assert.equal(first.structuredContent.composition.shots[0].trimEndMs,5000);
    const again = await client.callTool({name:'studio_storyboard_from_song_plan',arguments:{projectId:project.id,planId:plan.id,expectedRevision:2,allowTrim:true}});
    assert.equal(again.structuredContent.created,false); assert.equal(again.structuredContent.composition.id,first.structuredContent.composition.id);
    const selectedRanges=plan.scenes.map((scene,i)=>({sceneId:scene.id,startMs:i===0?100:0}));
    const shifted=await client.callTool({name:'studio_storyboard_from_song_plan',arguments:{projectId:project.id,planId:plan.id,expectedRevision:2,allowTrim:true,sceneStarts:selectedRanges}});
    assert.equal(shifted.isError,undefined,JSON.stringify(shifted));
    assert.equal(shifted.structuredContent.composition.shots[0].trimStartMs,100);
    assert.notEqual(shifted.structuredContent.composition.id,first.structuredContent.composition.id);
    const voice = await client.callTool({name:'studio_storyboard_from_song_plan',arguments:{projectId:project.id,planId:plan.id,expectedRevision:2,allowTrim:true,audioRole:'voice'}});
    assert.equal(voice.isError,undefined,JSON.stringify(voice));
    assert.equal(voice.structuredContent.composition.audioTracks[0].role,'voice');
    assert.notEqual(voice.structuredContent.composition.id,first.structuredContent.composition.id);
    const voiceAgain = await client.callTool({name:'studio_storyboard_from_song_plan',arguments:{projectId:project.id,planId:plan.id,expectedRevision:2,allowTrim:true,audioRole:'voice'}});
    assert.equal(voiceAgain.structuredContent.created,false);
    const composition=first.structuredContent.composition;
    const update={projectId:project.id,compositionId:composition.id,expectedUpdatedAt:composition.updatedAt,title:'Revised cut',shots:composition.shots.map(({assetId,trimStartMs,trimEndMs})=>({assetId,...(trimStartMs === undefined ? {} : {trimStartMs,trimEndMs})}))};
    const saved=await client.callTool({name:'studio_update_storyboard',arguments:update});
    assert.equal(saved.isError,undefined,JSON.stringify(saved));
    const stale=await client.callTool({name:'studio_update_storyboard',arguments:update});
    assert.equal(stale.isError,true);
    assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM generations').first()).n,0);
  } finally { await client.close(); }
});

test('MCP scene proposal previews without mutation and applies only its exact scoped revision',async()=>{
 const {env,project}=await setup(); await addAsset(env,project,{id:'asset_song1',kind:'audio',durationMs:30000}); const cookie='studio_session='+await createSession(env);
 const client=await connect(async({method,path,body})=>{const response=await worker.fetch(new Request('https://studio.test'+path,{method,headers:{cookie,origin:'https://studio.test','content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env);return {status:response.status,body:await response.json()};});
 try {const created=await client.callTool({name:'studio_create_song_plan',arguments:{projectId:project.id,songAssetId:'asset_song1',rightsConfirmed:true,title:'Test',aspect:'16:9',startMs:0,endMs:10000,sceneCount:2}});const plan=created.structuredContent.plan; const base={projectId:project.id,planId:plan.id,expectedRevision:1,changes:[{sceneId:plan.scenes[0].id,direction:'Brighter'},{sceneId:plan.scenes[1].id,direction:'Declined'}]};
 const preview=await client.callTool({name:'studio_preview_scene_proposal',arguments:base});assert.equal(preview.isError,undefined,JSON.stringify(preview));assert.equal(preview.structuredContent.proposal.changes[0].before.direction,'');assert.equal(preview.structuredContent.proposal.changes[0].after.direction,'Brighter');assert.match(preview.structuredContent.revision.digest,/^[a-f0-9]{64}$/);
 const applied=await client.callTool({name:'studio_apply_scene_proposal',arguments:{...base,reviewDigest:preview.structuredContent.reviewDigest,approved:true,acceptSceneIds:[plan.scenes[0].id]}});assert.equal(applied.isError,undefined,JSON.stringify(applied));assert.equal(applied.structuredContent.plan.revision,2);assert.equal(applied.structuredContent.plan.scenes[0].direction,'Brighter');assert.equal(applied.structuredContent.plan.scenes[1].direction,'');assert.deepEqual(applied.structuredContent.declinedSceneIds,[plan.scenes[1].id]);const stale=await client.callTool({name:'studio_apply_scene_proposal',arguments:{...base,reviewDigest:preview.structuredContent.reviewDigest,approved:true,acceptSceneIds:[plan.scenes[0].id]}});assert.equal(stale.isError,true);
 } finally {await client.close();}
});

test('MCP preserves a private subject origin through explicit and legacy scene updates', async () => {
  const { createSongPlan } = await import('../src/lib/song-plans.ts');
  const { saveSubject } = await import('../src/lib/subjects.ts');
  const {env,project}=await setup();
  await addAsset(env,project,{id:'asset_song1',kind:'audio',durationMs:4000});
  await addAsset(env,project,{id:'asset_image1',kind:'image'});
  await env.DB.prepare('UPDATE assets SET sha256=?1 WHERE id=?2').bind('a'.repeat(64),'asset_image1').run();
  const subject=await saveSubject(env,project,{type:'person',name:'Fictional',traits:'',referenceAssetId:'asset_image1',referenceRole:'face',rightsConfirmed:true});
  const plan=await createSongPlan(env,project,{songAssetId:'asset_song1',rightsConfirmed:true,title:'Plan',treatment:'',aspect:'16:9',startMs:0,endMs:4000,sceneCount:2});
  const cookie='studio_session='+await createSession(env);
  const client=await connect(async ({method,path,body})=>{const r=await worker.fetch(new Request('https://studio.test'+path,{method,headers:{cookie,origin:'https://studio.test','content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env);return {status:r.status,body:await r.json()};});
  try {
    const fields={projectId:project.id,planId:plan.id,title:plan.title,treatment:plan.treatment,aspect:plan.aspect,startMs:plan.startMs,endMs:plan.endMs};
    const result=await client.callTool({name:'studio_update_song_plan',arguments:{...fields,expectedRevision:1,scenes:plan.scenes.map((scene,i)=>i?scene:{...scene,subjectOrigin:{subjectId:subject.id,revision:1}})}});
    assert.equal(result.isError,undefined,JSON.stringify(result)); assert.equal(result.structuredContent.plan.scenes[0].subjectOrigin.name,'Fictional');
    const legacy=result.structuredContent.plan.scenes.map(({subjectOrigin,...scene})=>scene);
    const saved=await client.callTool({name:'studio_update_song_plan',arguments:{...fields,expectedRevision:2,scenes:legacy}});
    assert.equal(saved.isError,undefined,JSON.stringify(saved)); assert.equal(saved.structuredContent.plan.scenes[0].subjectOrigin.subjectId,subject.id);
  } finally { await client.close(); }
});

test('MCP applies the exact reviewed scene revision, reads it back and refuses a stale revision', async () => {
  const { createSongPlan, updateSongPlan } = await import('../src/lib/song-plans.ts');
  const { env, project } = await setup();
  await addAsset(env, project, { id: 'asset_song1', kind: 'audio', durationMs: 20000 });
  await addAsset(env, project, { id: 'asset_image1', kind: 'image' });
  await addAsset(env, project, { id: 'asset_take01', kind: 'video', durationMs: 6000 });
  let plan = await createSongPlan(env, project, { songAssetId: 'asset_song1', rightsConfirmed: true, title: 'Fictional revision plan', aspect: '16:9', startMs: 0, endMs: 12000, sceneCount: 3 });
  plan = await updateSongPlan(env, project, plan.id, { ...plan, expectedRevision: 1, scenes: plan.scenes.map((scene, index) => ({ ...scene, direction: `Saved direction ${index + 1}`, selectedTakeId: index === 0 ? 'asset_take01' : null })) });
  const cookie = 'studio_session=' + await createSession(env, { mode: 'bridge', actor: 'user', workspace: 'workspace', project: project.id, actions: ['read', 'edit'] });
  const client = await connect(async ({ method, path, body }) => {
    const response = await worker.fetch(new Request('https://studio.test' + path, { method, headers: { cookie, origin: 'https://studio.test', 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), env);
    return { status: response.status, body: await response.json() };
  });
  try {
    const first = await client.callTool({ name: 'studio_list_song_plans', arguments: { projectId: project.id } });
    const revision = first.structuredContent.plans[0].revision;
    assert.equal(revision, plan.revision);
    const changes = [{ sceneId: plan.scenes[1].id, direction: 'A slower push-in with warmer practical light.' }];
    const preview = await client.callTool({ name: 'studio_preview_scene_proposal', arguments: { projectId: project.id, planId: plan.id, expectedRevision: revision, changes } });
    assert.equal(preview.isError, undefined, JSON.stringify(preview));
    const applied = await client.callTool({ name: 'studio_apply_scene_proposal', arguments: { projectId: project.id, planId: plan.id, expectedRevision: revision, changes, reviewDigest: preview.structuredContent.reviewDigest, approved: true } });
    assert.equal(applied.isError, undefined, JSON.stringify(applied));
    const reopened = await client.callTool({ name: 'studio_list_song_plans', arguments: { projectId: project.id } });
    const saved = reopened.structuredContent.plans[0];
    assert.equal(saved.revision, revision + 1);
    assert.equal(saved.scenes[1].direction, 'A slower push-in with warmer practical light.');
    assert.equal(saved.scenes[0].direction, 'Saved direction 1');
    assert.equal(saved.scenes[0].selectedTakeId, 'asset_take01');
    assert.equal(saved.scenes[2].direction, 'Saved direction 3');
    const staleApply = await client.callTool({ name: 'studio_apply_scene_proposal', arguments: { projectId: project.id, planId: plan.id, expectedRevision: revision, changes, reviewDigest: preview.structuredContent.reviewDigest, approved: true } });
    assert.equal(staleApply.isError, true);
    const stalePreview = await client.callTool({ name: 'studio_preview_scene_proposal', arguments: { projectId: project.id, planId: plan.id, expectedRevision: revision, changes } });
    assert.equal(stalePreview.isError, true);
    const unchanged = await client.callTool({ name: 'studio_list_song_plans', arguments: { projectId: project.id } });
    assert.equal(unchanged.structuredContent.plans[0].revision, revision + 1);
  } finally { await client.close(); }
});

test('Library and MCP rank the same project, exclude deleted assets and check the grant on each page', async () => {
  const { env, project } = await setup();
  const digest = 'deadbeef'.repeat(8);
  const cookie = 'studio_session=' + await createSession(env, { mode: 'bridge', actor: 'user', workspace: 'workspace', project: project.id, actions: ['read'] });
  for (const id of ['a', 'b', 'c']) {
    await addAsset(env, project, {id, kind: 'video', durationMs: 4030});
  }
  await env.DB.prepare("UPDATE assets SET sha256=?1, title=CASE id WHEN 'b' THEN 'Café night' ELSE 'Edit' END, caption='Saturday café'").bind(digest).run();
  await env.DB.prepare("UPDATE assets SET deleted_at=1 WHERE id='c'").run();
  let active = true;
  const client = await connect(async ({ method, path }) => {
    const response = await worker.fetch(new Request('https://studio.test' + path, { method, headers: { cookie: active ? cookie : '' } }), env);
    return { status: response.status, body: await response.json() };
  });
  try {
    const find = args => client.callTool({name: 'studio_search_assets', arguments: { projectId: project.id, ...args }});
    const first = (await find({query:'landscape cafe MP4 is:duplicate', limit: 1})).structuredContent;
    assert.equal(first.total, 2);
    assert.equal(first.nextOffset, 1);
    assert.deepEqual(first.matches[0].fields, ['frame', 'title', 'format', 'copies']);
    assert.equal(first.matches[0].id, 'b');
    assert.deepEqual(first.matches[0].otherCopyIds, ['a']);
    assert.equal(JSON.stringify(first).includes('Saturday'), false);
    const second = (await find({query:'landscape cafe MP4 is:duplicate', offset:1})).structuredContent;
    assert.equal(second.matches[0].id, 'a');
    assert.equal(second.nextOffset, null);
    assert.equal((await find({query:'sha256:' + digest})).structuredContent.total, 2);
    assert.equal((await find({query:'sha256:deadbee'})).structuredContent.total, 0);
    assert.equal((await find({kind:'audio'})).structuredContent.total, 0);
    assert.equal((await find({projectId:'prj_other'})).isError, true);
    assert.equal((await find({limit:100})).isError, true);
    await env.DB.prepare("UPDATE assets SET sha256=?1 WHERE id='b'").bind('a'.repeat(64)).run();
    assert.equal((await find({query:'is:duplicate'})).structuredContent.total, 0);
    active = false;
    assert.equal((await find({offset:1})).isError, true);
  } finally { await client.close(); }
});

test('a shot binding reaches the generation estimate but cannot bypass confirmation', async () => {
  const estimates = [], dispatches = [];
  const server = createStudioMcpHandler(async request => {
    dispatches.push(request);
    return { status: 403, body: {} };
  }, {
    binding: 'fixture',
    stateKey: new Uint8Array(32).fill(3),
    quote: async request => {
      estimates.push(request);
      return { costMicro: 1, modelLabel: 'Video', projectName: 'Fixture' };
    },
  });
  const client = new Client({ name: 'fixture', version: '1.0' }, {
    versionNegotiation: { mode: 'auto' }, capabilities: { elicitation: { form: {} } },
  });
  let prompts = 0;
  client.setRequestHandler('elicitation/create', async () => {
    prompts++;
    return { action: 'decline' };
  });
  await client.connect(new StreamableHTTPClientTransport(new URL('https://studio.test/mcp'), {
    fetch: (url, init) => server.fetch(new Request(url, init)),
  }));
  try {
    const shot = { planId: 'plan_sample', sceneId: 'scn_final', revision: 3 };
    const args = { projectId: 'prj_test', kind: 'video', model: 'hailuo-standard', prompt: 'Open the door', durationSeconds: 6, referenceAssetId: 'asset_frame', clientRequestId: 'req_storyboard', maxCostMicro: 1, shot };
    const result = await client.callTool({ name: 'studio_generate', arguments: args });
    assert.deepEqual(estimates[0].body.shot, shot);
    assert.equal(prompts, 1);
    assert.equal(result.isError, true);
    assert.equal(dispatches.length, 0);
  } finally {
    await client.close();
  }
});
