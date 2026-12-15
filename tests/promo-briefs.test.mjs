import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
import { createSession } from '../src/lib/auth.mjs';
import { setup, addAsset } from './harness.mjs';
async function fixture() {
 const {env,project}=await setup(); const cookie='studio_session='+await createSession(env);
 const call=(path,method='GET',data,auth=cookie)=>worker.fetch(new Request(`https://studio.test${path}`,{method,headers:{origin:'https://studio.test',...(auth?{cookie:auth}:{}),...(data?{'content-type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})}),env);
 const base=`/api/projects/${project.id}/promo-briefs`;
 const input={title:'Fictional spot',audience:'Curious builders',brief:'Show a workflow',cta:'Explore',aspect:'16:9',targetSeconds:20,scenes:[{spoken:'Hello there',visual:'First shot'},{spoken:'Come along',visual:'Second shot'}]};
 return {env,project,base,input,call};
}
test('private brief saves and exports without a generation, and enforces scoped permissions',async()=>{
 const {env,project,base,input,call}=await fixture();
 const created=await call(base,'POST',input); assert.equal(created.status,201); const brief=(await created.json()).brief;
 assert.equal(brief.revision,1); assert.deepEqual(brief.scenes,input.scenes);
 assert.equal((await (await call(base)).json()).briefs.length,1);
 assert.equal((await (await call(`/api/projects/${project.id}/export`)).json()).promoBriefs[0].id,brief.id);
 assert.equal((await call(base,'GET',undefined,'')).status,401);
 const other='studio_session='+await createSession(env,{mode:'bridge',workspace:'ws-personal',project:'prj_other',actions:['read','edit']});
 assert.equal((await call(base,'GET',undefined,other)).status,403);
 assert.ok([403,503].includes((await call(`${base}/${brief.id}`,'PATCH',{...input,expectedRevision:1},other)).status));
 await env.DB.prepare("INSERT INTO projects(id,name,slug,creative_direction,visibility,defaults_json,created_at,updated_at) VALUES('prj_other','Other','other','','private','{}',1,1)").run();
 assert.equal((await call(`/api/projects/prj_other/promo-briefs/${brief.id}`,'PATCH',{...input,expectedRevision:1})).status,404);
 const readOnly='studio_session='+await createSession(env,{mode:'bridge',workspace:'ws-personal',project:project.id,actions:['read']});
 assert.equal((await call(base,'POST',input,readOnly)).status,403);
 const gallery=await (await call('/gallery','GET',undefined,'')).text(); assert.equal(gallery.includes(input.title),false);
 assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM generations').first()).n,0);
});
test('stale simultaneous updates cannot overwrite the winning edit; invalid shapes fail',async()=>{
 const {base,input,call}=await fixture(); const brief=(await (await call(base,'POST',input)).json()).brief;
 const replies=await Promise.all(['First','Second'].map(title=>call(`${base}/${brief.id}`,'PATCH',{...input,title,expectedRevision:1})));
 assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
 assert.equal((await (await call(base)).json()).briefs[0].revision,2);
 assert.equal((await call(base,'POST',{...input,targetSeconds:31})).status,400);
 assert.equal((await call(base,'POST',{...input,scenes:[input.scenes[0]]})).status,400);
 assert.equal((await call(`${base}/${brief.id}`,'PATCH',{...input,expectedRevision:0})).status,400);
});

test('a promo links one exact cut and package without losing older revisions', async () => {
  const { env, project, base, input, call } = await fixture();
  const brief = (await (await call(base, 'POST', input)).json()).brief;
  const path = `${base}/${brief.id}/cut`;
  const cutId = 'asset_film', cutSha256 = 'a'.repeat(64);
  await addAsset(env, project, { id: cutId, kind: 'video' });
  await env.DB.prepare('UPDATE assets SET sha256=? WHERE id=?').bind(cutSha256, cutId).run();
  const save = { expectedRevision: 0, briefRevision: 1, cutId, cutSha256, packageRevision: 0 };
  const readOnly = 'studio_session=' + await createSession(env, {mode:'bridge', workspace:'ws-personal', project:project.id, actions:['read']});
  assert.equal((await call(path, 'POST', save, readOnly)).status, 403);
  assert.equal((await call(path, 'GET', undefined, '')).status, 401);
  for (const stale of [{ cutId:'asset_other' }, { cutSha256:'b'.repeat(64) }, { packageRevision: 1 }, { briefRevision: 2 }]) {
    assert.equal((await call(path, 'POST', { ...save, ...stale })).status, 409);
  }
  const replies = await Promise.all([call(path,'POST',save), call(path,'POST',save)]);
  assert.deepEqual(replies.map(r => r.status).sort(), [201,409]);
  assert.equal((await call(`${base}/${brief.id}`, 'PATCH', {...input,title:'New version',expectedRevision:1})).status, 200);
  const link = await (await call(path)).json();
  assert.equal(link.currentBrief, 2);
  assert.equal(link.briefRevision, 1);
  assert.equal(link.cutId, cutId);
  assert.equal((await call(path, 'POST', { ...save, expectedRevision:1, briefRevision:2, cutId:null, cutSha256:null })).status, 201);
  assert.equal((await (await call(path)).json()).cutId, null);
  assert.equal((await env.DB.prepare('SELECT count(*) AS n FROM promo_cuts').first()).n, 2);
  assert.equal((await env.DB.prepare('SELECT count(*) AS n FROM generations').first()).n, 0);
});
