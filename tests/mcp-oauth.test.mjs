import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseStudioHash } from '../public/studio-route.js';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import worker from '../src/worker.mjs';
import { savedScene, reviseScene } from '../src/lib/scene-plan.ts';
import { createSession } from '../src/lib/auth.mjs';
import { setup, addAsset, jpeg } from './harness.mjs';
import { withDarkroom } from './support/darkroom-env.mjs';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { pruneMcpRecords, reserveMcpSpend } from '../src/mcp/oauth.mjs';

const base = 'https://studio.test';
const resource = base + '/mcp';
const challenge = async (s) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('base64url');
async function call(env, path, init = {}) { return worker.fetch(new Request(base + path, init), env); }

test('workspace-wide bridge consent creates only a selected-project token and rechecks the grant', async (t) => {
  const { env, project } = await setup();
  await env.DB.prepare("INSERT INTO projects(id,name,slug,creative_direction,visibility,defaults_json,created_at,updated_at) VALUES('prj_second','Second studio','second','','private','{}',1,1)").run();
  env.COMPOSER_ORIGIN='https://composer.test'; env.BRIDGE_SECRET='fictional-bridge-secret-at-least-thirty-two';
  let active = true, checks = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    checks++; const claim=JSON.parse(init.body);
    return Response.json({ok:active,actor:claim.actor,workspace:claim.workspace,actions:['read']}, {status:active?200:403});
  });
  const makeCookie = async (projectId, explicit = true) => 'studio_session=' + await createSession(env,{mode:'bridge',actor:'alice',workspace:'team',project:projectId,projectClaimExplicit:explicit,actions:['read']});
  const workspace = await makeCookie(null), scoped = await makeCookie(project.id);
  const oldWorkspace = await makeCookie(null, false);
  const payload=JSON.parse(Buffer.from(workspace.slice('studio_session='.length).split('.')[0],'base64url').toString());
  delete payload.project;
  const encoded=Buffer.from(JSON.stringify(payload)).toString('base64url');
  const malformed='studio_session='+encoded+'.'+createHmac('sha256',env.SESSION_SECRET).update(encoded).digest('hex');
  const reg = await call(env,'/mcp/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({client_name:'Fixture',redirect_uris:['http://127.0.0.1:43210/callback'],token_endpoint_auth_method:'none'})});
  const {client_id}=await reg.json(), verifier='x'.repeat(64);
  const params=new URLSearchParams({response_type:'code',client_id,redirect_uri:'http://127.0.0.1:43210/callback',code_challenge:await challenge(verifier),code_challenge_method:'S256',resource,scope:'studio.read',state:'fixture'});
  const page = async cookie => call(env,'/mcp/authorize?'+params,{headers:{cookie}});
  const workspacePage=await (await page(workspace)).text();
  assert.match(workspacePage, new RegExp(`value="${project.id}"`)); assert.match(workspacePage,/value="prj_second"/);
  const oldPage=await page(oldWorkspace); assert.equal(oldPage.status,403);
  assert.match(await oldPage.text(),/href="https:\/\/composer\.test\/media-studio\/studio"/);
  const scopedPage=await (await page(scoped)).text();
  assert.match(scopedPage,new RegExp(`value="${project.id}"`)); assert.doesNotMatch(scopedPage,/value="prj_second"/);
  const malformedPage=await (await page(malformed)).text();
  assert.doesNotMatch(malformedPage,new RegExp(`value="${project.id}"`)); assert.doesNotMatch(malformedPage,/value="prj_second"/);
  const approve = (cookie,id) => call(env,'/mcp/authorize',{method:'POST',headers:{cookie,origin:base},body:new URLSearchParams({...Object.fromEntries(params),project:id,decision:'allow'})});
  assert.equal((await approve(scoped,'prj_second')).status,403);
  assert.equal((await approve(malformed,project.id)).status,403);
  assert.equal((await approve(oldWorkspace,project.id)).status,403);
  active=false; assert.equal((await page(workspace)).status,403); assert.equal((await approve(workspace,project.id)).status,403); active=true;
  const before=checks; const approved=await approve(workspace,project.id); assert.equal(approved.status,303); assert.ok(checks>before);
  const code=new URL(approved.headers.get('location')).searchParams.get('code');
  const exchange=()=>call(env,'/mcp/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code,client_id,redirect_uri:'http://127.0.0.1:43210/callback',code_verifier:verifier,resource})});
  active=false; assert.notEqual((await exchange()).status,200); active=true;
  // Failed exchange may consume the code; use a fresh confirmed flow.
  const token=await flow(env, project, workspace);
  const client=new Client({name:'workspace-test',version:'1'},{versionNegotiation:{mode:'auto'}});
  const transport=new StreamableHTTPClientTransport(new URL(resource),{requestInit:{headers:{authorization:'Bearer '+token}},fetch:(url,init)=>worker.fetch(new Request(url,init),env)});
  await client.connect(transport);
  const list=await client.callTool({name:'studio_list_projects',arguments:{}});
  assert.deepEqual(list.structuredContent.projects.map(p=>p.id),[project.id]);
  assert.equal((await client.callTool({name:'studio_get_project',arguments:{projectId:'prj_second'}})).isError,true);
  active=false; const denied=await call(env,'/mcp',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}}})});
  assert.notEqual(denied.status,200); await client.close();
});
async function flow(env, project, cookie, scope = 'studio.read', spendCap = '0.01') {
  const register = await call(env, '/mcp/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Fictional agent', redirect_uris: ['http://127.0.0.1:43210/callback'], token_endpoint_auth_method: 'none' }) });
  assert.equal(register.status, 201);
  const { client_id } = await register.json();
  const verifier = 'x'.repeat(64);
  const params = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: 'http://127.0.0.1:43210/callback', code_challenge: await challenge(verifier), code_challenge_method: 'S256', resource, scope, state: 'one' });
  const page = await call(env, '/mcp/authorize?' + params, { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('referrer-policy'), 'same-origin');
  assert.match(page.headers.get('content-security-policy'), /form-action 'self' http:\/\/127\.0\.0\.1:43210(?:;|$)/);
  assert.equal(page.headers.get('x-studio-internal-callback-origin'), null);
  assert.match(await page.text(), /Fictional agent/);
  params.set('project', project.id); params.set('decision', 'allow');
  if (scope.includes('studio.generate')) params.set('spend_cap_usd', spendCap);
  const crossSite = await call(env, '/mcp/authorize', { method: 'POST', headers: { cookie, origin: 'https://evil.test' }, body: params });
  assert.equal(crossSite.status, 403);
  const wrongProject = new URLSearchParams(params); wrongProject.set('project', 'prj_not_owned');
  assert.equal((await call(env, '/mcp/authorize', { method: 'POST', headers: { cookie, origin: base }, body: wrongProject })).status, 403);
  const badRedirect = new URLSearchParams(params); badRedirect.set('redirect_uri', 'http://127.0.0.1:43210/attacker');
  assert.equal((await call(env, '/mcp/authorize', { method: 'POST', headers: { cookie, origin: base }, body: badRedirect })).status, 400);
  if (scope.includes('studio.generate')) for (const invalidCap of ['', '-1', '0', '101', '0.001', '1e2']) {
    const badCap = new URLSearchParams(params); badCap.set('spend_cap_usd', invalidCap);
    assert.equal((await call(env, '/mcp/authorize', { method: 'POST', headers: { cookie, origin: base }, body: badCap })).status, 400);
  }
  const consent = await call(env, '/mcp/authorize', { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: params });
  assert.equal(consent.status, 303);
  const redirected = new URL(consent.headers.get('location'));
  assert.equal(redirected.searchParams.get('state'), 'one');
  const code = redirected.searchParams.get('code');
  const body = new URLSearchParams({ grant_type: 'authorization_code', client_id, redirect_uri: 'http://127.0.0.1:43210/callback', code, code_verifier: verifier, resource });
  for (const [key, value] of [['code_verifier', 'y'.repeat(64)], ['resource', 'https://other.test/mcp'], ['redirect_uri', 'http://127.0.0.1:43210/attacker']]) {
    const invalidBody = new URLSearchParams(body); invalidBody.set(key, value);
    assert.equal((await call(env, '/mcp/token', { method: 'POST', body: invalidBody })).status, 400);
  }
  const exchange = () => call(env, '/mcp/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  const tokenResponse = await exchange();
  assert.equal(tokenResponse.status, 200);
  const token = await tokenResponse.json();
  assert.equal((await exchange()).status, 400);
  return token.access_token;
}

test('OAuth PKCE consent binds one project, denies revoked access, and connects a real MCP SDK client', async () => {
  const { env, project } = await setup();
  const cookie = 'studio_session=' + await createSession(env);
  const protectedMetadata = await (await call(env, '/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(protectedMetadata.resource, resource);
  assert.deepEqual(protectedMetadata.scopes_supported, ['studio.read', 'studio.edit', 'studio.generate', 'studio.publish']);
  const unauth = await call(env, '/mcp', { method: 'POST' });
  assert.equal(unauth.status, 401);
  assert.match(unauth.headers.get('www-authenticate'), /oauth-protected-resource/);
  const token = await flow(env, project, cookie);
  const stored = await env.DB.prepare('SELECT * FROM mcp_tokens').first();
  assert.notEqual(stored.hash, token);
  assert.equal(JSON.stringify(stored).includes(token), false);
  const client = new Client({ name: 'fictional-client', version: '1.0' }, { versionNegotiation: { mode: 'auto' } });
  const transport = new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers: { authorization: 'Bearer ' + token } }, fetch: (url, init) => worker.fetch(new Request(url, init), env) });
  await client.connect(transport);
  assert.ok((await client.listTools()).tools.some(t => t.name === 'studio_get_project'));
  const result = await client.callTool({ name: 'studio_get_project', arguments: { projectId: project.id } });
  assert.equal(result.structuredContent.project.id, project.id);
  const deniedEdit = await client.callTool({ name: 'studio_update_project', arguments: { projectId: project.id, name: 'Not authorised' } });
  assert.equal(deniedEdit.isError, true);
  assert.equal((await env.DB.prepare('SELECT name FROM projects WHERE id=?1').bind(project.id).first()).name, 'Test studio');
  const deniedPublish = await client.callTool({ name: 'studio_publish_asset', arguments: { assetId: 'asset_missing', title: 'Not authorised' } });
  assert.equal(deniedPublish.isError, true);
  assert.equal((await env.DB.prepare('SELECT count(*) AS n FROM publications').first()).n, 0);
  await addAsset(env, project, { id: 'asset_chunk', kind: 'image' });
  const find = projectId=>client.callTool({name:'studio_find_files',arguments:{projectId,query:'portrait 1080x1920 sha256:abcdef12'}});
  await env.DB.prepare("UPDATE assets SET width=1080,height=1920,sha256=? WHERE id='asset_chunk'").bind("abcdef12".repeat(8)).run();
  const files=await find(project.id);
  assert.equal(files.structuredContent.items[0].id,'asset_chunk');
  assert.equal(files.structuredContent.items[0].copies,1);
  assert.equal((await find('prj_wrong')).isError,true);
  const inspect = (projectId,extra={}) => client.callTool({name:"studio_find_files", arguments:{projectId,fingerprints:["abcdef12".repeat(8)],...extra}});
  assert.equal((await inspect(project.id)).structuredContent.items[0].storage,"missing");
  assert.equal((await inspect("prj_wrong")).isError,true);
  assert.equal((await inspect(project.id,{query:"any"})).isError,true);
  assert.equal((await inspect(project.id,{fingerprints:["bad"]})).isError,true);
  const fixture = Uint8Array.from([0,1,2,3,4,5,6,7,8,9]);
  env.MEDIA.get = async (_key, opts) => ({ body: new Response(fixture.slice(opts.range.offset, opts.range.offset + opts.range.length)).body });
  const firstChunk = await client.callTool({ name: 'studio_download_asset_chunk', arguments: { assetId: 'asset_chunk', offset: 0, length: 4 } });
  assert.deepEqual([...Buffer.from(firstChunk.structuredContent.data, 'base64')], [0,1,2,3]);
  assert.equal(firstChunk.structuredContent.nextOffset, 4);
  const lastChunk = await client.callTool({ name: 'studio_download_asset_chunk', arguments: { assetId: 'asset_chunk', offset: 4, length: 8 } });
  assert.deepEqual([...Buffer.from(lastChunk.structuredContent.data, 'base64')], [4,5,6,7,8,9]);
  assert.equal(lastChunk.structuredContent.nextOffset, null);
  const outOfRange = await client.callTool({ name: 'studio_download_asset_chunk', arguments: { assetId: 'asset_chunk', offset: 10, length: 1 } });
  assert.equal(outOfRange.isError, true);
  await env.DB.prepare("INSERT INTO generations(id,project_id,client_request_id,kind,recipe_id,provider,model,request_json,provider_request_id,status,cost_estimate_micro,cost_reserved_micro,created_at,updated_at) VALUES(?1,?2,'request','video','recipe','fal','social','{\"stage\":\"slate\"}','provider-id','submitted',1,1,1,1)").bind('gen_passive', project.id).run();
  const oldFetch = globalThis.fetch;
  let providerCalls = 0;
  globalThis.fetch = async () => { providerCalls++; throw Error('Unexpected provider dispatch'); };
  try {
    const job = await client.callTool({ name: 'studio_get_job', arguments: { generationId: 'gen_passive' } });
    assert.equal(job.structuredContent.generation.status, 'submitted');
    const report = await client.callTool({ name:'studio_inspect_job', arguments:{generationId:'gen_passive'} });
    const view = await (await call(env,'/api/generations/gen_passive/inspection',{headers:{cookie}})).json();
    for (const key of ['project','job','revision','stage','output','operation','render','attemptRef'])
      assert.deepEqual(view[key],report.structuredContent[key]);
    for (const action of ['cancel','save-retry','reconcile']) {
      const response = await call(env,'/api/generations/gen_passive/'+action,{method:'POST',headers:{cookie,origin:base,'content-type':'application/json','X-Studio-Job-Version':'admitted:1'},body:'{}'});
      assert.equal(response.status,409);
      assert.equal((await response.json()).error.code,'stale_job');
    }
    assert.equal(report.structuredContent.stage, 'accepted');
    await env.DB.prepare("INSERT INTO projects(id,name,slug,creative_direction,visibility,defaults_json,created_at,updated_at) VALUES('prj_second','Second studio','second','','private','{}',1,1)").run();
    await env.DB.prepare("UPDATE generations SET project_id='prj_second' WHERE id='gen_passive'").run();
    for (const name of ['studio_inspect_job','studio_get_job']) {
      const denied = await client.callTool({name,arguments:{generationId:'gen_passive'}});
      assert.equal(denied.isError,true);
      assert.equal(denied.structuredContent?.job,undefined);
    }
    assert.equal(report.structuredContent.chargeMicro, null);
    assert.doesNotMatch(JSON.stringify(report), /provider-id|slate/);
    assert.equal(providerCalls, 0);
  } finally { globalThis.fetch = oldFetch; }
  const denied = await client.callTool({ name: 'studio_get_project', arguments: { projectId: 'prj_wrong' } });
  assert.equal(denied.isError, true);
  const tokenRow = await env.DB.prepare('SELECT id FROM mcp_tokens').first();
  const connectionPage = await call(env, '/mcp/connections', { headers: { cookie } });
  assert.equal(connectionPage.headers.get('referrer-policy'), 'same-origin');
  assert.equal((await call(env, '/mcp/connections', { method: 'POST', headers: { cookie, origin: 'https://evil.test' }, body: new URLSearchParams({ id: tokenRow.id }) })).status, 403);
  assert.equal((await call(env, '/mcp/connections', { method: 'POST', headers: { cookie, origin: base }, body: new URLSearchParams({ id: tokenRow.id }) })).status, 303);
  assert.equal((await call(env, '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + token } })).status, 401);
  await client.close();
});

test('edit and publish grants are explicit, project scoped and use existing Studio records', async () => {
  const { env, project } = await setup();
  const cookie = 'studio_session=' + await createSession(env);
  const token = await flow(env, project, cookie, 'studio.read studio.edit studio.publish');
  const client = new Client({ name: 'fictional-client', version: '1.0' }, { versionNegotiation: { mode: 'auto' } });
  const transport = new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers: { authorization: 'Bearer ' + token } }, fetch: (url, init) => worker.fetch(new Request(url, init), env) });
  await client.connect(transport);
  const changed = await client.callTool({ name: 'studio_update_project', arguments: { projectId: project.id, name: 'Updated project' } });
  assert.equal(changed.structuredContent.project.name, 'Updated project');
  const wrong = await client.callTool({ name: 'studio_update_project', arguments: { projectId: 'prj_other', name: 'No' } });
  assert.equal(wrong.isError, true);
  await addAsset(env, project, { id: 'asset_demo', kind: 'image' });
  const published = await client.callTool({ name: 'studio_publish_asset', arguments: { assetId: 'asset_demo', title: 'Example' } });
  assert.ok(published.structuredContent.publication.id);
  const campaign=(name,extra={})=>client.callTool({name:'studio_'+name,arguments:{projectId:project.id,...extra}});
  const args={publicationId:published.structuredContent.publication.id,label:'Private launch label',channel:'profile'};
  assert.equal((await campaign('create_release_link',{...args,projectId:'prj_wrong'})).isError,true);
  const created=await campaign('create_release_link',args);
  assert.equal(created.isError,undefined,JSON.stringify(created));
  assert.equal((await campaign('create_release_link',args)).isError,true);
  const link=created.structuredContent.links[0];
  const stats=async()=> (await campaign('list_release_links')).structuredContent.links.find(l=>l.id===link.id);
  assert.equal(link.total,0);
  assert.ok(link.path.startsWith(published.structuredContent.publication.path+'?via=via_'));
  const page=await call(env,link.path);
  assert.equal(page.status,200);
  assert.doesNotMatch(await page.text(),/Private launch label/);
  await call(env,link.path,{method:'HEAD'});
  for(const headers of [{'Sec-GPC':'1'},{'DNT':'1'},{'Sec-Purpose':'prefetch'}])await call(env,link.path,{headers});
  await call(env,link.path+'&via='+link.id);
  assert.equal((await stats()).total,1);
  assert.equal((await stats()).hits.at(-1),1);
  const totals=async()=> (await client.callTool({name:'studio_list_projects',arguments:{}})).structuredContent.projects[0].releaseTotals;
  assert.deepEqual(await totals(),{links:1,requests:1});
  const other=await campaign('create_release_link',{...args,label:'Alternative'});
  const otherId=other.structuredContent.links.find(l=>l.id!==link.id).id;
  assert.equal((await campaign('retire_release_link',{retire:otherId})).isError,undefined);
  await call(env,link.path.replace(link.id,otherId));
  assert.equal((await campaign('list_release_links')).structuredContent.links.find(l=>l.id===otherId).total,0);
  const withdrawal = await client.callTool({ name: 'studio_withdraw_publication', arguments: { publicationId: published.structuredContent.publication.id } });
  assert.equal(withdrawal.structuredContent.revoked, true);
  assert.equal((await call(env,link.path)).status,404);
  assert.equal((await stats()).path,null);
  assert.equal(await totals(),undefined);
  assert.equal((await stats()).total,1);
  await client.close();
});

test('generation requires explicit elicitation, bound estimate, budget and idempotency', async () => {
  const { env, project } = await setup();
  let providerCalls = 0;
  withDarkroom(env);
  const image = new Uint8Array(300); image.set(jpeg(1024, 1024));
  env.AI = { run: async () => { providerCalls++; return { image: Buffer.from(image).toString('base64') }; } };
  const cookie = 'studio_session=' + await createSession(env);
  const token = await flow(env, project, cookie, 'studio.read studio.generate');
  const client = new Client({ name: 'fictional-client', version: '1.0' }, { versionNegotiation: { mode: 'auto' }, capabilities: { elicitation: { form: {} } } });
  const transport = new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers: { authorization: 'Bearer ' + token } }, fetch: (url, init) => worker.fetch(new Request(url, init), env) });
  let approved = false, prompts = 0;
  client.setRequestHandler('elicitation/create', async request => { prompts++; assert.match(request.params.message, /estimated/i); return { action: 'accept', content: { approve: approved } }; });
  await client.connect(transport);
  const args = { projectId: project.id, kind: 'image', model: 'studio-quick', prompt: 'A fictional paper scene', aspect: 'square', clientRequestId: 'request_fictional_1', maxCostMicro: 700 };
  const denied = await client.callTool({ name: 'studio_generate', arguments: args });
  assert.equal(denied.isError, true);
  assert.equal(providerCalls, 0);
  const tooLow = await client.callTool({ name: 'studio_generate', arguments: { ...args, maxCostMicro: 1 } });
  assert.equal(tooLow.isError, true);
  assert.equal(providerCalls, 0);
  approved = true;
  // A browser or another connection may already have admitted a job under
  // this project-wide client ID. This connection's cheap quote must never
  // dispatch that unrelated job.
  await env.DB.prepare("INSERT INTO generations(id,project_id,client_request_id,kind,recipe_id,provider,model,request_json,status,cost_estimate_micro,cost_reserved_micro,created_at,updated_at) VALUES('gen_collision',?1,'request_fictional_1','image','freeform','cloudflare','studio-print','{}','admitted',25000,25000,1,1)").bind(project.id).run();
  const overStandingCap = await client.callTool({ name: 'studio_generate', arguments: { ...args, model: 'studio-print', maxCostMicro: 25000, clientRequestId: 'request_over_cap' } });
  assert.equal(overStandingCap.isError, true);
  assert.match(overStandingCap.content[0].text, /spending limit/i);
  assert.equal(providerCalls, 0);
  const generated = await client.callTool({ name: 'studio_generate', arguments: args });
  assert.equal(generated.structuredContent.generation.status, 'saved');
  assert.notEqual(generated.structuredContent.generation.id, 'gen_collision');
  assert.equal((await env.DB.prepare("SELECT status FROM generations WHERE id='gen_collision'").first()).status, 'admitted');
  assert.equal(providerCalls, 1);
  const replay = await client.callTool({ name: 'studio_generate', arguments: args });
  assert.equal(replay.structuredContent.generation.id, generated.structuredContent.generation.id);
  assert.equal(providerCalls, 1);
  assert.equal(prompts, 4);
  await client.close();
});

test('owner-set token cap is atomic, request-bound, replay-safe and stops after revoke', async () => {
  const { env, project } = await setup();
  const cookie = 'studio_session=' + await createSession(env);
  await flow(env, project, cookie, 'studio.read studio.generate', '0.01');
  const row = await env.DB.prepare('SELECT * FROM mcp_tokens').first();
  assert.equal(row.spend_cap_micro, 10000);
  const results = await Promise.all([
    reserveMcpSpend(env, row.id, 'request_one', 'fingerprint_one', 7000),
    reserveMcpSpend(env, row.id, 'request_two', 'fingerprint_two', 7000),
  ]);
  assert.deepEqual(results.sort(), [false, true]);
  const saved = await env.DB.prepare('SELECT * FROM mcp_spend_reservations WHERE token_id=?1').bind(row.id).first();
  assert.equal(await reserveMcpSpend(env, row.id, saved.request_id, saved.fingerprint, 7000), true);
  assert.equal(await reserveMcpSpend(env, row.id, saved.request_id, 'different', 7000), false);
  assert.equal(await reserveMcpSpend(env, row.id, saved.request_id, saved.fingerprint, 7001), false);
  await env.DB.prepare('UPDATE mcp_tokens SET revoked_at=?1 WHERE id=?2').bind(Date.now(), row.id).run();
  assert.equal(await reserveMcpSpend(env, row.id, saved.request_id, saved.fingerprint, 7000), false);
});

test('insufficient allowance and clients without confirmation support cannot dispatch', async () => {
  const { env, project } = await setup({ allowance: 1 });
  let providerCalls = 0;
  env.AI = { run: async () => { providerCalls++; throw Error('Should not dispatch'); } };
  const cookie = 'studio_session=' + await createSession(env);
  const token = await flow(env, project, cookie, 'studio.read studio.generate');
  const client = new Client({ name: 'fictional-client', version: '1.0' }, { versionNegotiation: { mode: 'auto' } });
  const transport = new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers: { authorization: 'Bearer ' + token } }, fetch: (url, init) => worker.fetch(new Request(url, init), env) });
  await client.connect(transport);
  const args = { projectId: project.id, kind: 'image', model: 'studio-quick', prompt: 'A fictional scene', aspect: 'square', clientRequestId: 'request_budget_1', maxCostMicro: 700 };
  const denied = await client.callTool({ name: 'studio_generate', arguments: args });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /allowance/i);
  assert.equal(providerCalls, 0);
  env.MONTHLY_ALLOWANCE_MICRO = 5000000;
  await assert.rejects(client.callTool({ name: 'studio_generate', arguments: args }));
  assert.equal(providerCalls, 0);
  await client.close();
});

test('registration and token requests fail safely for bad redirects, missing resource and PKCE', async () => {
  const { env, project } = await setup();
  const cookie = 'studio_session=' + await createSession(env);
  const bad = await call(env, '/mcp/register', { method: 'POST', body: JSON.stringify({ redirect_uris: ['https://evil.test/callback'] }) });
  assert.equal(bad.status, 400);
  const token = await flow(env, project, cookie);
  assert.equal((await call(env, '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + token, origin: 'https://evil.test' } })).status, 403);
  assert.equal((await call(env, '/mcp/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code_verifier: 'bad' }) })).status, 400);
});

test('Composer grant and actor/workspace/project remain bound and are rechecked on every request', async (t) => {
  const { env, project } = await setup();
  env.COMPOSER_ORIGIN = 'https://composer.test';
  env.BRIDGE_SECRET = 'fictional-bridge-secret-at-least-thirty-two';
  let enabled = true, checks = 0, wrongAccount = false, failOnCheck = Infinity;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    checks++;
    const body = JSON.parse(init.body);
    const allowed = enabled && checks < failOnCheck;
    return Response.json(allowed ? { ok: true, actor: wrongAccount ? 'different-actor' : body.actor, workspace: body.workspace, actions: ['read'] } : { ok: false }, { status: allowed ? 200 : 403 });
  });
  const cookie = 'studio_session=' + await createSession(env, { mode: 'bridge', actor: 'alice', workspace: 'team', project: project.id, actions: ['read'] });
  const token = await flow(env, project, cookie);
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  const discovery = () => call(env, '/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }) });
  const before = checks;
  assert.equal((await discovery()).status, 200);
  assert.ok(checks > before);
  const client = new Client({ name: 'grant-test', version: '1' }, { versionNegotiation: { mode: 'auto' } });
  const transport = new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers: { authorization: 'Bearer ' + token } }, fetch: (url, init) => worker.fetch(new Request(url, init), env) });
  await client.connect(transport);
  // The outer HTTP request passes, but the grant is revoked before the tool's
  // dispatcher rechecks it; no project content may be returned.
  failOnCheck = checks + 2;
  const interrupted = await client.callTool({ name: 'studio_get_project', arguments: { projectId: project.id } });
  assert.equal(interrupted.isError, true);
  assert.equal(interrupted.structuredContent, undefined);
  failOnCheck = Infinity;
  await client.close();
  const tokenRow = await env.DB.prepare('SELECT id FROM mcp_tokens').first();
  for (const claim of [
    { actor: 'bob', workspace: 'team', project: project.id },
    { actor: 'alice', workspace: 'other', project: project.id },
    { actor: 'alice', workspace: 'team', project: 'prj_other' },
  ]) {
    const otherCookie = 'studio_session=' + await createSession(env, { mode: 'bridge', ...claim, actions: ['read'] });
    const revoke = await call(env, '/mcp/connections', { method: 'POST', headers: { cookie: otherCookie, origin: base }, body: new URLSearchParams({ id: tokenRow.id }) });
    assert.equal(revoke.status, 404);
  }
  wrongAccount = true;
  assert.equal((await discovery()).status, 403);
  wrongAccount = false;
  enabled = false;
  assert.equal((await discovery()).status, 403);
});

test('migration adds only MCP tables and preserves existing project records', () => {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(f => f.endsWith('.sql') && f < '0005').sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  db.exec("INSERT INTO projects(id,name,slug,creative_direction,visibility,defaults_json,created_at,updated_at) VALUES('prj_existing','Kept','kept','','private','{}',1,1)");
  db.exec(readFileSync(new URL('0005_mcp_oauth.sql', dir), 'utf8'));
  assert.equal(db.prepare('SELECT name FROM projects WHERE id=?').get('prj_existing').name, 'Kept');
  db.close();
});

test('client registration is bounded per IP and responses prohibit caching', async () => {
  const { env } = await setup();
  for (let i = 0; i < 21; i++) {
    const response = await call(env, '/mcp/register', { method: 'POST', headers: { 'cf-connecting-ip': '192.0.2.1' }, body: JSON.stringify({ redirect_uris: ['http://127.0.0.1:4567/callback'] }) });
    assert.equal(response.status, i < 20 ? 201 : 429);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  }
  const rows = await env.DB.prepare('SELECT * FROM mcp_registration_limits').all();
  assert.equal(rows.results.length, 1);
  assert.match(rows.results[0].ip_hash, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(rows).includes('192.0.2.1'), false);
});

test('expired credentials cannot be used, and never appear in connection listings', async () => {
  const { env, project } = await setup();
  const cookie = 'studio_session=' + await createSession(env);
  const token = await flow(env, project, cookie);
  const page = await (await call(env, '/mcp/connections', { headers: { cookie } })).text();
  assert.match(page, /Fictional agent/);
  assert.doesNotMatch(page, new RegExp(token));
  await env.DB.prepare('UPDATE mcp_tokens SET expires_at=?1').bind(Date.now() - 1).run();
  assert.equal((await call(env, '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + token } })).status, 401);
});

test('pruning removes expired authorization metadata and old inactive clients only', async () => {
  const { env, project } = await setup();
  const cookie = 'studio_session=' + await createSession(env);
  await flow(env, project, cookie);
  const cutoff = Date.now();
  await env.DB.prepare('UPDATE mcp_clients SET created_at=?1').bind(cutoff - 100 * 86400000).run();
  await pruneMcpRecords(env, cutoff);
  assert.ok(await env.DB.prepare('SELECT id FROM mcp_clients').first(), 'active tokens retain the client');
  await env.DB.prepare('UPDATE mcp_codes SET expires_at=?1').bind(cutoff - 1).run();
  await env.DB.prepare('UPDATE mcp_tokens SET expires_at=?1').bind(cutoff - 1).run();
  await env.DB.prepare('UPDATE mcp_registration_limits SET reset_at=?1').bind(cutoff - 1).run();
  await pruneMcpRecords(env, cutoff);
  for (const table of ['mcp_clients', 'mcp_codes', 'mcp_tokens', 'mcp_registration_limits']) assert.equal((await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first()).n, 0);
  assert.equal((await env.DB.prepare('SELECT name FROM projects WHERE id=?1').bind(project.id).first()).name, 'Test studio');
});

test('promo brief tools obey OAuth project and edit scopes, revision checks and revocation without spending', async () => {
  const {env,project}=await setup(); const cookie='studio_session='+await createSession(env);
  const readToken=await flow(env,project,cookie,'studio.read');
  const editToken=await flow(env,project,cookie,'studio.read studio.edit');
  async function clientFor(token) {
    const client=new Client({name:'fictional-promo-client',version:'1.0'},{versionNegotiation:{mode:'auto'}});
    await client.connect(new StreamableHTTPClientTransport(new URL(resource),{requestInit:{headers:{authorization:'Bearer '+token}},fetch:(url,init)=>worker.fetch(new Request(url,init),env)}));return client;
  }
  const reader=await clientFor(readToken), editor=await clientFor(editToken);
  const args={projectId:project.id,title:'Fictional promo',aspect:'9:16',targetSeconds:20,scenes:[{spoken:'Hello',visual:'Open'},{spoken:'Explore',visual:'Close'}]};
  try {
    const tools=(await editor.listTools()).tools;
    assert.equal(tools.find(t=>t.name==='studio_list_promo_briefs').annotations.readOnlyHint,true);
    assert.equal(tools.find(t=>t.name==='studio_create_promo_brief').annotations.readOnlyHint,false);
    assert.equal((await reader.callTool({name:'studio_create_promo_brief',arguments:args})).isError,true);
    const created=await editor.callTool({name:'studio_create_promo_brief',arguments:args});
    assert.equal(created.isError,undefined,JSON.stringify(created));const brief=created.structuredContent.brief;assert.equal(brief.revision,1);
    assert.equal((await reader.callTool({name:'studio_list_promo_briefs',arguments:{projectId:project.id}})).structuredContent.briefs[0].id,brief.id);
    assert.equal((await reader.callTool({name:'studio_list_promo_briefs',arguments:{projectId:'prj_wrong'}})).isError,true);
    await addAsset(env,project,{id:'asset_film',kind:'video'});
    const sha='a'.repeat(64);
    await env.DB.prepare("UPDATE assets SET sha256=?1,mime='video/mp4' WHERE id='asset_film'").bind(sha).run();
    const target={projectId:project.id,briefId:brief.id};
    const inspect=(extra={})=>reader.callTool({name:'studio_get_promo_cut',arguments:{...target,...extra}});
    assert.equal((await inspect({projectId:'prj_wrong'})).isError,true);
    assert.equal((await inspect({candidateCutId:'asset_missing'})).isError,true);
    const unlinked=(await inspect()).structuredContent;
    assert.equal(unlinked.inferred.narration,'missing');
    assert.match(unlinked.next.text,/Studio Voice/);
    const recipe = JSON.parse(readFileSync(new URL('../docs/recipes/show-the-check.json', import.meta.url), 'utf8'));
    const trailer = JSON.parse(readFileSync(new URL('../docs/recipes/gameplay-trailer.json', import.meta.url), 'utf8'));
    for (const aspect of [trailer.aspect, '9:16']) {
      const saved = await editor.callTool({name:'studio_create_promo_brief',arguments:{...trailer,aspect,projectId:project.id}});
      assert.equal(saved.isError,undefined,JSON.stringify(saved));
      const cut = (await inspect({briefId:saved.structuredContent.brief.id})).structuredContent;
      assert.equal(cut.inferred.narration,'not-applicable');
      assert.match(cut.next.text,/Link a saved cut/);
    }
    const demo = await editor.callTool({name:'studio_create_promo_brief',arguments:{...recipe,projectId:project.id}});
    assert.equal(demo.isError,undefined,JSON.stringify(demo));
    const visual = (await inspect({briefId:demo.structuredContent.brief.id})).structuredContent;
    assert.equal(visual.inferred.narration,'not-applicable');
    assert.match(visual.next.text,/Link a saved cut/);
    assert.doesNotMatch(JSON.stringify(unlinked),/Hello|Explore|spec_json/);
    const preview=(await inspect({candidateCutId:'asset_film'})).structuredContent;
    assert.deepEqual(preview.candidate,{cutId:'asset_film',cutSha256:sha,packageRevision:0});
    const link={name:'studio_link_promo_cut',arguments:{...target,...preview.candidate,expectedRevision:preview.revision,briefRevision:preview.currentBrief}};
    assert.equal((await reader.callTool(link)).isError,true);
    assert.equal((await editor.callTool(link)).structuredContent.revision,1);
    assert.equal((await editor.callTool(link)).isError,true);
    assert.equal((await inspect()).structuredContent.review.state,'missing');
    // The first room requests changes. Fifty newer approvals must not hide it.
    await env.DB.prepare(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<51)
      INSERT INTO review_rooms(id,project_id,asset_id,asset_sha256,asset_kind,asset_mime,asset_title,asset_bytes,version_label,token_hash,expires_at,decision,reviewer_name,created_at,updated_at)
      SELECT 'r'||n,?1,'asset_film',?2,'video','video/mp4','Film',8,'v1','privatehash'||n,?3,
      CASE WHEN n=1 THEN 'changes_requested' ELSE 'approved' END,'Private reviewer',n,n FROM seq`).bind(project.id,sha,Date.now()+3600000).run();
    const blocked=(await inspect()).structuredContent;
    assert.equal(blocked.review.state,'changes');
    assert.equal(blocked.review.roomCount,51);
    assert.doesNotMatch(JSON.stringify(blocked),/privatehash|Private reviewer/);
    await env.DB.prepare("UPDATE review_rooms SET revoked_at=1 WHERE id='r1'").run();
    assert.deepEqual((await inspect()).structuredContent.review,{state:'approved',roomCount:50});
    const updateArgs={...args,briefId:brief.id,expectedRevision:1,title:'Updated fictional promo'};
    assert.equal((await editor.callTool({name:'studio_update_promo_brief',arguments:updateArgs})).structuredContent.brief.revision,2);
    assert.equal((await inspect()).structuredContent.review.state,'blocked');
    assert.equal((await editor.callTool({name:'studio_update_promo_brief',arguments:updateArgs})).isError,true);
    assert.equal((await reader.callTool({name:'studio_update_promo_brief',arguments:{...updateArgs,expectedRevision:2}})).isError,true);
    assert.equal((await editor.callTool({name:'studio_create_promo_brief',arguments:{...args,unexpected:'secret'}})).isError,true);
    assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM generations').first()).n,0);
    assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM publications').first()).n,0);
    const tokens=await env.DB.prepare('SELECT id FROM mcp_tokens ORDER BY rowid DESC LIMIT 1').first();
    await env.DB.prepare('UPDATE mcp_tokens SET revoked_at=?1 WHERE id=?2').bind(Date.now(),tokens.id).run();
    assert.equal((await call(env,'/mcp',{method:'POST',headers:{authorization:'Bearer '+editToken}})).status,401);
  } finally {await reader.close();await editor.close();}
});

test('subject read tools share private version history and enforce OAuth project grants', async () => {
  const { env, project } = await setup();
  await addAsset(env, project, { id: 'asset_subject1', kind: 'image' });
  await env.DB.prepare('UPDATE assets SET sha256=?1 WHERE id=?2').bind('a'.repeat(64), 'asset_subject1').run();
  const cookie = 'studio_session=' + await createSession(env);
  const body = { type:'person', name:'Fictional subject', traits:'A green coat', referenceAssetId:'asset_subject1', referenceRole:'face', rightsConfirmed:true };
  const basePath = `/api/projects/${project.id}/subjects`;
  const request = (path, method, data) => call(env,path,{method,headers:{cookie,origin:base,'content-type':'application/json'},body:JSON.stringify(data)});
  const first = await request(basePath,'POST',body); assert.equal(first.status,201); const subject=(await first.json()).subject;
  assert.equal((await request(`${basePath}/${subject.id}`,'PATCH',{...body,name:'Fictional subject revised',expectedRevision:1})).status,200);
  const token = await flow(env,project,cookie,'studio.read');
  const client = new Client({name:'fictional-subject-reader',version:'1.0'},{versionNegotiation:{mode:'auto'}});
  await client.connect(new StreamableHTTPClientTransport(new URL(resource),{requestInit:{headers:{authorization:'Bearer '+token}},fetch:(url,init)=>worker.fetch(new Request(url,init),env)}));
  try {
    const tools=(await client.listTools()).tools;
    for (const name of ['studio_list_subjects','studio_get_subject_versions']) assert.equal(tools.find(t=>t.name===name).annotations.readOnlyHint,true);
    const listed=await client.callTool({name:'studio_list_subjects',arguments:{projectId:project.id}});
    assert.equal(listed.structuredContent.subjects[0].revision,2);
    const args={projectId:project.id,subjectId:subject.id};
    const history=await client.callTool({name:'studio_get_subject_versions',arguments:args});
    assert.deepEqual(history.structuredContent.versions.map(v=>v.revision),[2,1]);
    await env.DB.prepare('UPDATE assets SET deleted_at=1 WHERE id=?1').bind('asset_subject1').run();
    assert.equal((await client.callTool({name:'studio_get_subject_versions',arguments:args})).structuredContent.versions[0].referenceAvailable,false);
    assert.equal((await client.callTool({name:'studio_list_subjects',arguments:{projectId:'prj_wrong'}})).isError,true);
    assert.equal((await client.callTool({name:'studio_get_subject_versions',arguments:{projectId:'prj_wrong',subjectId:subject.id}})).isError,true);
    assert.equal((await client.callTool({name:'studio_get_subject_versions',arguments:{projectId:project.id,subjectId:'../api/state'}})).isError,true);
    assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM generations').first()).n,0);
    await env.DB.prepare('UPDATE mcp_tokens SET revoked_at=?1').bind(Date.now()).run();
    assert.equal((await call(env,'/mcp',{method:'POST',headers:{authorization:'Bearer '+token}})).status,401);
  } finally { await client.close(); }
});

test('project work follows current OAuth scope and rejects stale edits and outside links',async()=>{
 const {env,project}=await setup(),cookie='studio_session='+await createSession(env);
 const connectWork=async scope=>{
   const token=await flow(env,project,cookie,scope);
   const client=new Client({name:'work-test',version:'1.0'},{versionNegotiation:{mode:'auto'}});
   await client.connect(new StreamableHTTPClientTransport(new URL(resource),{requestInit:{headers:{authorization:'Bearer '+token}},fetch:(url,init)=>worker.fetch(new Request(url,init),env)}));
   return client;
 };
 const reader=await connectWork('studio.read'),editor=await connectWork('studio.read studio.edit'),second=await connectWork('studio.read studio.edit');
 try{
   const args={projectId:project.id,title:'Check workspace',note:'Private reason',stage:'next',target:'settings',due:'2027-01-02'};
   const save=(client,patch={})=>client.callTool({name:'studio_save_work',arguments:{...args,...patch}});
   const read=(patch={})=>reader.callTool({name:'studio_list_work',arguments:{projectId:project.id,...patch}});
   assert.equal((await save(reader)).isError,true);
   assert.equal((await read({projectId:'prj_wrong'})).isError,true);
   for(const patch of [{target:'https://invalid.test'},{target:'asset:missing'},{due:'2027-02-31'},{stage:'approved'},{projectId:'other'}])assert.equal((await save(editor,patch)).isError,true);
   const created=await save(editor);
   assert.equal(created.isError,undefined,JSON.stringify(created));
   const {item}=created.structuredContent;
   assert.equal(item.source,'agent');
   assert.equal((await read()).structuredContent.items[0].id,item.id);
   const state=async()=> (await reader.callTool({name:'studio_list_projects',arguments:{}})).structuredContent.projects[0].attention;
   assert.equal((await state())[0].id,item.id);
   assert.equal((await state())[0].note,undefined);
   const studio=async(input)=>worker.fetch(new Request('https://studio.test/api/projects/'+project.id+'/work',{method:'POST',headers:{cookie,origin:'https://studio.test','content-type':'application/json'},body:JSON.stringify(input)}),env);
   const {projectId,...request}=args;
   const assign={...request,id:item.id,expectedRevision:1,assigned:'agent'};
   assert.equal((await studio(assign)).status,200);
   const task=await read({workId:item.id});
   assert.equal(task.structuredContent.destination.section,'settings');
   const {tool,...params}=task.structuredContent.next;
   assert.equal(tool,'studio_report_work');
   assert.equal((await read({inbox:true})).structuredContent.items.length,1);
   const result=(client,patch={})=>client.callTool({name:tool,arguments:{...params,outcome:'working',reply:'Investigating',...patch}});
   assert.equal((await save(editor,{id:item.id,expectedRevision:2,stage:'done'})).isError,true);
   assert.equal((await save(editor,{id:item.id,expectedRevision:2,title:'Override'})).isError,true);
   assert.equal((await result(reader)).isError,true);
   assert.equal((await result(editor,{projectId:'wrong'})).isError,true);
   assert.equal((await result(editor)).structuredContent.item.revision,3);
   assert.equal((await result(editor)).isError,true);
   const lookup=(client,patch)=>client.callTool({name:'studio_list_work',arguments:{projectId,...patch}});
   assert.equal((await lookup(editor,{workId:item.id})).structuredContent.claim,'yours');
   assert.equal((await lookup(second,{workId:item.id})).structuredContent.next,null);
   assert.deepEqual((await lookup(second,{inbox:true})).structuredContent.items,[]);
   assert.equal((await result(second,{expectedRevision:3})).isError,true);
   assert.equal((await result(second,{expectedRevision:3,outcome:'ready'})).isError,true);
   assert.equal((await result(editor,{expectedRevision:3,outcome:'blocked',reply:'Which workspace?'})).structuredContent.item.assigned,'studio');
   assert.equal((await state())[0].outcome,'blocked');
   assert.equal((await result(editor,{expectedRevision:4})).isError,true);
   assert.equal((await studio({...assign,expectedRevision:4,note:'The linked one'})).status,200);
   assert.equal((await result(editor,{expectedRevision:5,outcome:'ready'})).isError,true);
   assert.equal((await result(editor,{expectedRevision:5})).structuredContent.item.revision,6);
   await env.DB.prepare('UPDATE project_work SET claim_until=1 WHERE id=?1 AND revision=6').bind(item.id).run();
   assert.equal((await state())[0].outcome,'expired');
   assert.equal((await lookup(second,{workId:item.id})).structuredContent.claim,'expired');
   assert.equal((await result(editor,{expectedRevision:6,outcome:'ready'})).isError,true);
   assert.equal((await result(second,{expectedRevision:6})).structuredContent.item.revision,7);
   assert.equal((await result(editor,{expectedRevision:7})).isError,true);
   const returned=(await result(second,{expectedRevision:7,outcome:'ready',reply:'Checked'})).structuredContent.item;
   assert.equal(returned.note,'The linked one');
   assert.equal(returned.reply,'Checked');
   assert.equal((await state())[0].outcome,'ready');
   assert.deepEqual((await read({inbox:true})).structuredContent.items,[]);
   assert.equal((await studio({...assign,stage:'done',expectedRevision:5})).status,409);
   assert.equal((await studio({...assign,stage:'done',expectedRevision:8})).status,200);
   assert.deepEqual(await state(),[]);
   const history=(await read({workId:item.id})).structuredContent.history;
   assert.equal(history.length,9);
   const brief={goal:'Explain the change',audience:'Editors',deliverables:'Checklist',criteria:'Every step verified',avoid:'No external edits'};
   const propose=(client,patch={})=>client.callTool({name:'studio_propose_brief',arguments:{projectId,expectedRevision:0,brief,reason:'Make the test explicit',...patch}});
   const direction=async()=> (await reader.callTool({name:'studio_get_brief',arguments:{projectId}})).structuredContent;
   const decide=async(action,expectedRevision)=>worker.fetch(new Request('https://studio.test/api/projects/'+project.id+'/work/brief',{method:'POST',headers:{cookie,origin:'https://studio.test','content-type':'application/json'},body:JSON.stringify({action,expectedRevision,brief:{...brief,goal:'Forged'},reason:'Decision'})}),env);
   assert.equal((await propose(reader)).isError,true);
   assert.equal((await propose(editor,{projectId:'other'})).isError,true);
   assert.equal((await propose(editor,{action:'accept'})).isError,true);
   assert.equal((await propose(editor)).isError,undefined);
   assert.equal((await propose(editor,{expectedRevision:1})).isError,true);
   assert.equal((await direction()).current,null);
   assert.equal((await state())[0].kind,'brief');
   assert.equal((await decide('accept',0)).status,409);
   assert.equal((await decide('accept',1)).status,200);
   assert.deepEqual((await direction()).current.brief,brief);
   assert.deepEqual(await state(),[]);
   assert.equal((await studio({...assign,expectedRevision:9})).status,200);
   const before=(await read({workId:item.id})).structuredContent;
   assert.equal(before.next.expectedBriefRevision,2);
   assert.equal(before.briefChanged,false);
   assert.equal((await propose(editor,{expectedRevision:2})).isError,undefined);
   assert.equal((await decide('decline',3)).status,200);
   assert.equal((await direction()).current.revision,2);
   assert.equal((await decide('save',4)).status,200);
   assert.equal((await result(editor,{expectedRevision:10,expectedBriefRevision:2})).isError,true);
   const after=(await read({workId:item.id})).structuredContent;
   assert.equal(after.briefChanged,true);
   assert.deepEqual(after.previousBrief,brief);
   assert.equal((await studio({...assign,expectedRevision:10,expectedBriefRevision:2})).status,409);
   assert.equal(after.next.expectedBriefRevision,5);
   assert.equal((await result(editor,{expectedRevision:10,expectedBriefRevision:5})).structuredContent.item.briefRevision,5);

   const tasks=[{title:'Confirm settings',due:'2027-01-01',target:'settings'},{title:'Check handoff',due:'',target:'review'}];
   const plan=(client,patch={})=>client.callTool({name:'studio_plan_work',arguments:{projectId,batchId:'a'.repeat(32),expectedBriefRevision:5,tasks,...patch}});
   assert.equal((await plan(reader)).isError,true);
   assert.equal((await plan(editor,{expectedBriefRevision:2})).isError,true);
   assert.equal((await plan(editor,{tasks:[tasks[0],{...tasks[1],due:'2027-02-29'}]})).isError,true);
   assert.equal((await plan(editor,{tasks:[{...tasks[0],assigned:'agent'}]})).isError,true);
   assert.equal((await state()).length,1);
   const planned=await plan(editor);
   assert.equal(planned.isError,undefined,JSON.stringify(planned));
   assert.equal(planned.structuredContent.items.length,2);
   assert.equal((await plan(editor)).isError,true);
   assert.equal((await plan(editor,{batchId:'b'.repeat(32),tasks:[tasks[1],{...tasks[0],title:'Another'}]})).isError,true);
   assert.equal((await state()).length,3);
   assert.equal(history.at(-1).note,'Private reason');
   for(const table of ['generations','publications','review_rooms'])assert.equal((await env.DB.prepare('SELECT count(*) n FROM '+table).first()).n,0);
 }finally{await reader.close();await editor.close();await second.close()}
});

test('a failed narration has the same recovery action for an owner and scoped promo reader', async () => {
  const {env,project}=await setup();
  const cookie='studio_session='+await createSession(env);
  const token=await flow(env,project,cookie,'studio.read');
  const client=new Client({name:'fictional-desk-reader',version:'1.0'},{versionNegotiation:{mode:'auto'}});
  await client.connect(new StreamableHTTPClientTransport(new URL(resource),{
    requestInit:{headers:{authorization:'Bearer '+token}},
    fetch:(url,init)=>worker.fetch(new Request(url,init),env),
  }));
  try {
    const path=base+'/api/projects/'+project.id+'/promo-briefs';
    const headers={cookie,origin:base,'content-type':'application/json'};
    const scenes=[{spoken:'The wheel turns.',visual:'Wide'},{spoken:'Watch the mark.',visual:'Close'}];
    const response=await worker.fetch(new Request(path,{method:'POST',headers,body:JSON.stringify({
      title:'Wheel lesson',targetSeconds:20,aspect:'16:9',scenes,
    })}),env);
    const {brief}=await response.json();
    await env.DB.prepare(`INSERT INTO generations
      (id,project_id,client_request_id,kind,recipe_id,provider,model,request_json,status,error_detail,cost_estimate_micro,cost_reserved_micro,created_at,updated_at)
      VALUES('gen_failed',?1,'request_failed_1','audio','freeform','cloudflare','studio-voice',?2,'failed','private detail',0,0,1,1)`)
      .bind(project.id,JSON.stringify({prompt:scenes.map(scene=>scene.spoken).join('\n\n')})).run();
    const owner=await (await worker.fetch(new Request(path+'/'+brief.id+'/cut',{headers}),env)).json();
    const {structuredContent}=await client.callTool({
      name:'studio_get_promo_cut',arguments:{projectId:project.id,briefId:brief.id},
    });
    assert.deepEqual(structuredContent,owner);
    assert.equal(owner.inferred.narration,'failed');
    assert.equal(owner.inferred.narrationJobId,'gen_failed');
    assert.equal(owner.next.link.href,'#/p/'+project.id+'/history');
    assert.doesNotMatch(JSON.stringify(owner),/private detail|The wheel turns/);
    const saved=await env.DB.prepare('SELECT status FROM generations').all();
    assert.deepEqual(saved.results.map(row=>row.status),['failed']);
  } finally {
    await client.close();
  }
});

test('release suggestions stay private, scoped and separate from the publication lifecycle', async t=>{
  const {env,project}=await setup();
  const owner='studio_session='+await createSession(env);
  const editor='studio_session='+await createSession(env,{mode:'bridge',workspace:'workspace',actor:'editor',project:project.id,actions:['read','edit']});
  const url='/api/projects/'+project.id+'/song-releases';
  const releaseId='rel_'+'a'.repeat(32),planId='plan_'+'b'.repeat(32);
  const change=(action,expectedRevision,extra={},cookie=owner)=>call(env,url,{method:'POST',headers:{cookie,origin:base,'content-type':'application/json'},body:JSON.stringify({action,expectedRevision,releaseId,...extra})});
  const file=async (id,kind)=>{
    await addAsset(env,project,{id,kind,durationMs:12000});
    await env.DB.prepare('UPDATE assets SET sha256=?1 WHERE id=?2').bind(id[0].repeat(64),id).run();
    await env.MEDIA.put('k-'+id,new Uint8Array(10));
  };
  await file('audio_demo','audio');
  await file('cover','image');
  await env.DB.prepare("INSERT INTO song_plans VALUES(?1,?2,'audio_demo',?3,?4,1,1,1)").bind(planId,project.id,'a'.repeat(64),JSON.stringify({title:'First',rightsConfirmed:true,treatment:'PRIVATE'})).run();
  const spec={title:'Winter',edition:'Original',artist:'Test',kind:'single',coverId:'cover',tracks:[{planId,revision:1,title:'First'}]};
  async function connect(scope){
    const token=await flow(env,project,owner,scope);
    const client=new Client({name:'fictional-client',version:'1.0'},{versionNegotiation:{mode:'auto'}});
    await client.connect(new StreamableHTTPClientTransport(new URL(resource),{requestInit:{headers:{authorization:'Bearer '+token}},fetch:(u,i)=>worker.fetch(new Request(u,i),env)}));
    t.after(()=>client.close());
    return (name,args={})=>client.callTool({name:'studio_'+name,arguments:{projectId:project.id,...args}});
  }
  const read=await connect('studio.read'), edit=await connect('studio.read studio.edit');
  const proposal={spec,expectedRevision:0,releaseId,reason:'Lead with the shorter take'};
  assert.equal((await read('propose_song_release',proposal)).isError,true);
  const proposed=(await edit('propose_song_release',proposal)).structuredContent;
  assert.equal(proposed.state,'proposed');
  assert.equal((await edit('propose_song_release',proposal)).isError,true);
  assert.equal((await read('get_song_release',{projectId:'prj_other',releaseId})).isError,true);
  const browser=async()=> (await call(env,url+'/'+releaseId,{headers:{cookie:owner}})).json();
  assert.deepEqual(await browser(),proposed);
  assert.doesNotMatch(JSON.stringify(proposed),/PRIVATE|k-audio_demo/);
  assert.equal((await change('approve',1,{rightsConfirmed:true},editor)).status,403);
  assert.equal((await change('decline',1,{reason:'Keep the full mix'})).status,200);
  assert.equal((await change('approve',2,{rightsConfirmed:true})).status,409);
  assert.equal((await change('save',2,{spec})).status,200);
  assert.equal((await change('approve',3,{})).status,400);
  assert.equal((await change('approve',3,{rightsConfirmed:true})).status,200);
  const approved=await browser();
  assert.equal(approved.ready,true);
  assert.deepEqual((await read('get_song_release',{releaseId})).structuredContent,approved);
  assert.equal((await read('list_song_releases')).structuredContent.releases.length,1);
  const other=await change('save',0,{releaseId:'rel_'+'c'.repeat(32),spec:{...spec,edition:'Compilation'}});
  assert.equal((await other.json()).spec.tracks[0].assetId,approved.spec.tracks[0].assetId);
  assert.equal(env.MEDIA.puts.length,2);
  assert.equal((await change('save',4,{spec:{...spec,tracks:[{...spec.tracks[0],workId:'plan_other',workRevision:1}]}})).status,409);
  assert.equal((await call(env,url+'/'+releaseId)).status,401);
  await env.MEDIA.delete('k-audio_demo');
  assert.equal((await browser()).ready,false);
  await env.MEDIA.put('k-audio_demo',new Uint8Array(10));
  assert.equal((await change('withdraw',4)).status,200);
  assert.equal((await browser()).ready,false);
  assert.equal((await change('restore',5,{fromRevision:4})).status,200);
  assert.equal((await browser()).state,'draft');
  await env.DB.prepare('UPDATE assets SET deleted_at=10 WHERE id=?1').bind('cover').run();
  assert.equal((await change('approve',6,{rightsConfirmed:true})).status,409);
  await env.DB.prepare("UPDATE song_plans SET revision=revision+1,spec_json='{}'").run();
  assert.equal((await change('save',6,{spec:{...spec,coverId:null}})).status,409);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) n FROM publications').first()).n,0);
});

test('3D reveal uses the project edit grant and revision through both transports', async () => {
  const { env, project } = await setup();
  const cookie = 'studio_session=' + await createSession(env);
  const projectId = project.id;
  const settings = { subject:'camera', palette:'lagoon', direction:'up', density:64, duration:5, seed:7, rain:75, speed:100, portrait:false };
  const write = (body) => call(env, '/api/projects/' + projectId, {
    method:'PATCH', headers:{cookie, origin:base, 'content-type':'application/json'}, body:JSON.stringify(body),
  });
  for (const scope of ['studio.read', 'studio.read studio.edit']) {
    const token = await flow(env, project, cookie, scope);
    const client = new Client({ name:'fixture', version:'1.0' }, { versionNegotiation:{ mode:'auto' } });
    await client.connect(new StreamableHTTPClientTransport(new URL(resource), {
      requestInit:{ headers:{ authorization:'Bearer ' + token } }, fetch:(url,init)=>worker.fetch(new Request(url,init),env),
    }));
    try {
      const save = (expectedRevision, patch={}, id=projectId) => client.callTool({
        name:'studio_update_project', arguments:{ projectId:id, scanRecipe:{expectedRevision, settings:{...settings,...patch}} },
      });
      if (scope === 'studio.read') {
        assert.equal((await save(0)).isError,true);
        continue;
      }
      assert.equal((await save(0,{},'prj_other')).isError,true);
      const result = await save(0);
      const saved = result.structuredContent.project.defaults.scanRecipe;
      assert.equal(saved.revision,1);
      assert.equal(saved.renderer,'studio-scan/webgl2-v1');
      assert.deepEqual(saved.settings,settings);
      assert.equal((await save(0)).isError,true);
      assert.equal((await write({ defaults:{ scanRecipe:{ revision:0 } } })).status,400);
      assert.equal((await write({ scanRecipe:{ expectedRevision:1, settings:{...settings,density:65536} } })).status,400);
      assert.equal((await write({ scanRecipe:{ expectedRevision:0, settings } })).status,409);
      assert.equal((await write({ defaults:{ mode:'private' } })).status,200);
      const radio = {...settings, subject:'radio', portrait:true};
      assert.equal((await write({scanRecipe:{expectedRevision:1,settings:radio}})).status,200);
      const {defaults} = (await client.callTool({name:'studio_get_project',arguments:{projectId}})).structuredContent.project;
      assert.equal(defaults.mode,'private');
      assert.equal(defaults.scanRecipe.revision,2);
      assert.deepEqual(defaults.scanRecipe.settings,radio);
      assert.deepEqual(defaults.scanRecipe.previous,settings);
    } finally { await client.close(); }
  }
});

test('a scoped scene edit changes one object, preserves unrelated defaults and exports the same portable revision', async () => {
  const {env, project}=await setup();
  const cookie='studio_session='+await createSession(env);
  const projectId=project.id;
  const path='/api/projects/'+projectId;
  const write=body=>call(env,path,{method:'PATCH', headers:{cookie,origin:base,'content-type':'application/json'},body:JSON.stringify(body)});
  const plan={version:1,title:'Station',units:'metres',objects:['lamp','bench','sign','shelter','clock'].map((id,i)=>({id,label:id,position:[i,0,0],color:'#ff5533'}))};
  const seed={expectedRevision:0,plan};
  for (const invalid of [
    {...plan,script:'run'},
    {...plan,objects:[...plan.objects,plan.objects[0]]},
    {...plan,objects:[{...plan.objects[0],position:[0,0,1e8]}]},
  ]) assert.equal((await write({scenePlan:{...seed,plan:invalid}})).status,400);
  assert.equal((await write({scenePlan:seed})).status,200);
  assert.equal((await write({scenePlan:seed})).status,409);
  assert.equal((await write({defaults:{scenePlan:null}})).status,400);
  assert.equal((await write({defaults:{display:'bright'}})).status,200);
  for (const scope of ['studio.read','studio.read studio.edit']) {
    const token=await flow(env,project,cookie,scope);
    const client=new Client({name:'scene',version:'1.0'},{versionNegotiation:{mode:'auto'}});
    await client.connect(new StreamableHTTPClientTransport(new URL(resource),{
      requestInit:{headers:{authorization:'Bearer '+token}},fetch:(url,init)=>worker.fetch(new Request(url,init),env),
    }));
    try {
      const scenePlan={expectedRevision:1,objectId:'clock',position:[3,0,2]};
      const save=(id=projectId,patch={})=>client.callTool({name:'studio_update_project',arguments:{projectId:id,scenePlan:{...scenePlan,...patch}}});
      if (scope==='studio.read') {
        assert.equal((await save()).isError,true);
        continue;
      }
      assert.equal((await save('prj_other')).isError,true);
      assert.equal((await save(projectId,{objectId:'missing'})).isError,true);
      const result=await save();
      const defaults=result.structuredContent.project.defaults;
      assert.equal(defaults.display,'bright');
      assert.equal(defaults.scenePlan.revision,2);
      assert.deepEqual(defaults.scenePlan.previous,plan);
      const next=structuredClone(plan);
      next.objects[4].position=[3,0,2];
      assert.deepEqual(defaults.scenePlan.plan,next);
      assert.equal((await save()).isError,true);
      const fingerprints={blend:'a'.repeat(64),glb:'b'.repeat(64)};
      assert.equal((await write({scenePlan:{expectedRevision:2,fingerprints}})).status,200);
      assert.equal((await write({scenePlan:{expectedRevision:3,fingerprints}})).status,409);
      const pack=await (await call(env,path+'/portable-export',{headers:{cookie}})).json();
      assert.deepEqual(pack.project.defaults.scenePlan,{ ...defaults.scenePlan,revision:3,fingerprints });
      const changed=await save(projectId,{expectedRevision:3,position:[4,0,1]});
      assert.equal(changed.structuredContent.project.defaults.scenePlan.fingerprints,undefined);
      const edited=changed.structuredContent.project.defaults.scenePlan;
      const previousPair={revision:3,fingerprints};
      assert.deepEqual(edited.previousPair,previousPair);
      assert.deepEqual(edited.previous,next);
      assert.equal(savedScene.safeParse({...edited,previous:null}).success,false);
      assert.equal(savedScene.safeParse({...edited,previousPair:{...previousPair,revision:4}}).success,false);
      assert.equal((await write({scenePlan:{expectedRevision:4,fingerprints}})).status,409);
      const current={blend:'c'.repeat(64),glb:'d'.repeat(64)};
      for (const key of ['blend','glb']) {
        const mixed={...current,[key]:fingerprints[key]};
        assert.equal((await write({scenePlan:{expectedRevision:4,fingerprints:mixed}})).status,409);
        assert.equal(savedScene.safeParse({...edited,revision:5,fingerprints:mixed}).success,true);
      }
      assert.equal((await write({scenePlan:{expectedRevision:3,fingerprints:current}})).status,409);
      assert.equal((await write({scenePlan:{expectedRevision:4,fingerprints:current}})).status,200);
      const archive=await (await call(env,path+'/portable-export',{headers:{cookie}})).json();
      const restored=savedScene.parse(archive.project.defaults.scenePlan);
      assert.deepEqual(restored,{...edited,revision:5,fingerprints:current});
      assert.equal(savedScene.safeParse({...restored,fingerprints}).success,false);
      const noChange={expectedRevision:5,objectId:'clock',position:[4,0,1]};
      assert.deepEqual(reviseScene(restored,noChange),restored);
      const newer=reviseScene(restored,{...noChange,position:[4,0,2]});
      assert.deepEqual(newer.previousPair,{revision:5,fingerprints:current});
      assert.equal(reviseScene(newer,{...scenePlan,expectedRevision:6}).previousPair,undefined);
    }finally{await client.close()}
  }
});

test('review rooms expose only selected open notes on the granted project and recheck access', async () => {
  const { env, project } = await setup();
  const projectId = project.id;
  const cookie = 'studio_session=' + await createSession(env);
  const token = await flow(env, project, cookie, 'studio.read');
  const client = new Client({ name: 'review-reader', version: '1.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { authorization: 'Bearer ' + token } },
    fetch: (url, init) => worker.fetch(new Request(url, init), env),
  }));
  const path = '/api/projects/' + projectId + '/review-rooms';
  const name = 'studio_list_review_rooms';
  const read = (args = {}) => client.callTool({ name, arguments: { projectId, ...args } });
  async function post(url, data, owner = false) {
    const response = await call(env, url, { method: 'POST', body: JSON.stringify(data),
      headers: { 'content-type': 'application/json', ...(owner ? { cookie } : {}) } });
    assert.equal(response.status, 201);
    return response.json();
  }
  try {
    assert.equal((await client.listTools()).tools.find(tool => tool.name === name).annotations.readOnlyHint, true);
    assert.deepEqual((await read()).structuredContent.rooms, []);
    for (const kind of ['video', 'image']) {
      const assetId = 'asset_review_' + kind;
      const asset = await addAsset(env, project, { id: assetId, kind, durationMs: kind === 'video' ? 5000 : null });
      const hash = (kind === 'video' ? 'a' : 'b').repeat(64);
      await env.DB.prepare('UPDATE assets SET mime=?2,sha256=?3 WHERE id=?1')
        .bind(asset.id, kind === 'video' ? 'video/mp4' : 'image/png', hash).run();
      const created = await post(path, { assetId, versionLabel: 'Draft', expiresInHours: 24 }, true);
      const roomId = created.room.id;
      const guest = created.reviewUrl.split('/').pop();
      const { feedback } = await post('/api/review/' + guest + '/feedback', {
        reviewerName: 'Private reviewer', body: 'Hold this detail.',
        ...(kind === 'video' ? { atMs: 1537, endMs: 2401 } : {}),
        region: { x: 0.25, y: 0.5, w: 0.1, h: 0.3 },
      });
      const list = await read();
      assert.equal(list.structuredContent.rooms[0].id, roomId);
      assert.equal(list.structuredContent.rooms[0].unresolvedCount, 1);
      assert.doesNotMatch(JSON.stringify(list), /Hold this detail|Private reviewer|decision|reviewUrl/);
      const selected = await read({ roomId });
      assert.equal(selected.structuredContent.room.sha256, hash);
      const { reviewPath, assetPath } = selected.structuredContent.room;
      assert.deepEqual(parseStudioHash(new URL(reviewPath, base).hash),
        { view: 'project', projectId, tab: 'review' });
      assert.deepEqual(parseStudioHash(new URL(assetPath, base).hash),
        { view: 'asset', projectId, assetId });
      const one = { roomId, noteId: feedback.id };
      assert.deepEqual((await read(one)).structuredContent.feedback, selected.structuredContent.feedback);
      assert.equal((await read({ noteId: feedback.id })).isError, true);
      assert.equal((await read({ openOnly: true })).isError, true);
      assert.equal((await read({ ...one, openOnly: true })).isError, true);
      assert.equal((await read({ ...one, offset: 0 })).isError, true);
      assert.equal((await read({ ...one, projectId: 'prj_other' })).isError, true);
      const { author, ...note } = feedback;
      assert.equal(author, 'Private reviewer');
      assert.deepEqual(selected.structuredContent.feedback, [note]);
      assert.equal(selected.structuredContent.nextOffset, null);
      assert.doesNotMatch(JSON.stringify(selected), /Private reviewer|decision|token|reviewUrl/);
      assert.ok(!JSON.stringify([list, selected]).includes(guest));
      assert.equal((await read({ projectId: 'prj_other', roomId })).isError, true);
      assert.equal((await read({ roomId, resolved: true })).isError, true);
      assert.equal((await read({ offset: 1 })).isError, true);
      if (kind === 'video') {
        await env.DB.prepare(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<10)
          INSERT INTO review_feedback(id,room_id,project_id,version_sha256,reviewer_name,body,created_at)
          SELECT 'rvf_extra_'||n,?1,?2,?3,'Private reviewer','More notes',?4+n FROM seq`)
          .bind(roomId, projectId, hash, Date.now()).run();
        const first = (await read({ roomId })).structuredContent;
        assert.equal(first.feedback.length, 10);
        assert.equal(first.nextOffset, 10);
        const second = (await read({ roomId, offset: first.nextOffset })).structuredContent;
        assert.equal(second.feedback.length, 1);
        assert.equal(second.nextOffset, null);
        assert.equal(new Set([...first.feedback, ...second.feedback].map(row => row.id)).size, 11);
        const open = (await read({ roomId, openOnly: true })).structuredContent;
        assert.equal(open.nextOffset, 10);
        const changed = await call(env, path + '/' + roomId + '/feedback/' + feedback.id, {
          method: 'PATCH', headers: { cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ resolved: true }),
        });
        assert.equal(changed.status, 200);
        const tail = (await read({ roomId, openOnly: true, offset: open.nextOffset })).structuredContent;
        assert.deepEqual(tail.feedback, second.feedback);
        assert.equal(tail.nextOffset, null);
        const todo = (await read({ roomId, openOnly: true })).structuredContent;
        assert.equal(todo.feedback.length, 10);
        assert.equal(todo.room.unresolvedCount, 10);
        assert.equal(todo.nextOffset, null);
        assert.doesNotMatch(JSON.stringify(todo), /Hold this detail/);
        const checked = (await read(one)).structuredContent;
        assert.equal(checked.feedback.length, 1);
        assert.ok(checked.feedback[0].resolvedAt);
        assert.equal(checked.feedback[0].atMs, 1537);
        assert.doesNotMatch(JSON.stringify(checked), /More notes|Private reviewer/);
        assert.deepEqual((await read({ roomId, noteId: 'rvf_missing' })).structuredContent.feedback, []);
        await env.DB.prepare('UPDATE review_rooms SET revoked_at=?1 WHERE id=?2').bind(Date.now(), roomId).run();
      } else {
        await env.DB.prepare('UPDATE review_rooms SET expires_at=1 WHERE id=?1').bind(roomId).run();
      }
      assert.deepEqual((await read()).structuredContent.rooms, []);
      const hidden = await read({ roomId });
      assert.deepEqual((await read(one)).structuredContent, hidden.structuredContent);
      assert.deepEqual(hidden.structuredContent, (await read({ roomId: 'rev_unknown' })).structuredContent);
      assert.equal(hidden.structuredContent.unavailable, true);
      assert.doesNotMatch(JSON.stringify(hidden), /Private reviewer|Hold this detail/);
    }
    await env.DB.prepare('UPDATE mcp_tokens SET revoked_at=?1').bind(Date.now()).run();
    await assert.rejects(() => read(), /Authentication required/i);
  } finally {
    await client.close();
  }
});

test('project agent notes survive lost replies, stay out of guest reviews and never change a decision', async t => {
  const { env, project } = await setup();
  const projectId = project.id;
  const cookie = 'studio_session=' + await createSession(env);
  const path = '/api/projects/' + projectId + '/review-rooms';
  async function connect(scope) {
    const token = await flow(env, project, cookie, scope);
    const client = new Client({ name: 'review-editor', version: '1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(resource), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
      fetch: (url, init) => worker.fetch(new Request(url, init), env),
    }));
    t.after(() => client.close());
    return client;
  }
  const reader = await connect('studio.read');
  const editor = await connect('studio.read studio.edit');
  const name = 'studio_add_review_note';
  assert.equal((await editor.listTools()).tools.find(tool => tool.name === name)?.annotations.readOnlyHint, false);
  const headers = { cookie, 'content-type': 'application/json' };
  for (const kind of ['video', 'image']) {
    const assetId = 'asset_check_' + kind;
    const sha256 = (kind === 'video' ? 'b' : 'd').repeat(64);
    await addAsset(env, project, { id: assetId, kind, durationMs: kind === 'video' ? 3000 : null });
    await env.DB.prepare('UPDATE assets SET sha256=?2,mime=?3 WHERE id=?1')
      .bind(assetId, sha256, kind === 'video' ? 'video/mp4' : 'image/png').run();
    const created = await (await call(env, path, { headers, method: 'POST', body: JSON.stringify({ assetId }) })).json();
    const roomId = created.room.id;
    const data = { projectId, roomId, sha256, requestId: crypto.randomUUID(), body: 'Private correction',
      ...(kind === 'video' ? { evidence: 'transcript', atMs: 1030, endMs: 2001 } :
        { evidence: 'image', region: { x: 0.4, y: 0.1, w: 0.5, h: 0.25 } }) };
    const save = (changes = {}, client = editor) => client.callTool({ name, arguments: { ...data, ...changes } });
    assert.equal((await save({}, reader)).isError, true);
    for (const invalid of [{projectId:'prj_other'}, {sha256:'e'.repeat(64)}, {reviewerName:'Person'},
      {decision:'approved'}, {atMs:4000}, {region:{x:0.9,y:0.6,w:0.4,h:0.4}}])
      assert.equal((await save(invalid)).isError, true);
    const [one, two] = await Promise.all([save(), save()]);
    assert.ok(one.structuredContent, JSON.stringify(one));
    assert.deepEqual(one.structuredContent, two.structuredContent);
    const { feedback } = one.structuredContent;
    assert.match(feedback.body, kind === 'video' ? /Transcript only/ : /Image/);
    assert.equal((await save({ body: 'Another correction' })).isError, true);
    const owner = (await (await call(env, path, { headers })).json()).rooms.find(room => room.id === roomId);
    assert.deepEqual(owner.feedback, [feedback]);
    assert.equal(owner.decision, 'awaiting_review');
    assert.equal(owner.reviewerName, '');
    const selected = await reader.callTool({name:'studio_list_review_rooms',arguments:{projectId,roomId,noteId:feedback.id}});
    assert.equal(selected.structuredContent.feedback[0].body, feedback.body);
    assert.equal(feedback.atMs, data.atMs ?? null);
    assert.equal(feedback.endMs, data.endMs ?? null);
    assert.deepEqual(feedback.region, data.region ?? null);
    const guest = '/api/review/' + created.reviewUrl.split('/').pop();
    assert.deepEqual((await (await call(env, guest)).json()).room.feedback, []);
    const page = await call(env, created.reviewUrl);
    assert.equal(page.status, 200);
    assert.doesNotMatch(await page.text(), /Private correction/);
    const resolved = await call(env, path + '/' + roomId + '/feedback/' + feedback.id, {
      method: 'PATCH', headers, body: JSON.stringify({ resolved: true }),
    });
    assert.equal(resolved.status, 200);
    assert.ok((await save()).structuredContent.feedback.resolvedAt);
    if (kind === 'image') {
      await env.DB.prepare('UPDATE assets SET sha256=?2 WHERE id=?1').bind(assetId, 'f'.repeat(64)).run();
      assert.equal((await save({ requestId: crypto.randomUUID() })).isError, true);
      await env.DB.prepare('UPDATE assets SET sha256=?2 WHERE id=?1').bind(assetId, sha256).run();
      const removed = await call(env, '/api/assets/' + assetId, { method: 'DELETE', headers });
      assert.equal(removed.status, 200);
      assert.equal((await call(env, guest)).status, 410);
      assert.equal((await save({ requestId: crypto.randomUUID() })).isError, true);
      assert.equal((await save()).isError, true);
      assert.equal((await env.DB.prepare('SELECT count(*) n FROM agent_review_notes WHERE room_id=?1').bind(roomId).first()).n, 1);
      assert.equal((await env.DB.prepare('PRAGMA foreign_key_check').all()).results.length, 0);
    }
    await env.DB.prepare('UPDATE review_rooms SET revoked_at=1 WHERE id=?1').bind(roomId).run();
    assert.equal((await save()).isError, true);
  }
});
