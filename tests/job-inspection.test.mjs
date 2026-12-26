import test from 'node:test';
import assert from 'node:assert/strict';
import { setup,addAsset } from './harness.mjs';
import { createSession } from '../src/lib/auth.mjs';
import worker from '../src/worker.mjs';

test('private inspection never advances the job, leaks raw provider data or treats storage as playback',async()=>{
 const {env,project}=await setup();
 await addAsset(env,project,{id:'file',kind:'video'});
 await env.DB.prepare(`INSERT INTO generations(id,project_id,client_request_id,kind,recipe_id,provider,model,request_json,provider_request_id,status,cost_estimate_micro,cost_reserved_micro,created_at,updated_at,output_asset_id,error_detail)
 VALUES('gen_test',?1,'request','video','recipe','fal','social','{"prompt":"CANARY"}','private-id','unknown',1000,1000,1,2,'file','CANARY')`).bind(project.id).run();
 const key=async project=>'studio_session='+await createSession(env,{mode:'bridge',actor:'user',workspace:'workspace',project,actions:['read']});
 const cookie=await key(project.id);
 const url='https://studio.test/api/generations/gen_test';
 const request=(path, cookie)=>worker.fetch(new Request(url+path,{headers:{cookie}}),env);
 const read=async()=>{
   const r=await request('/inspection',cookie);
   assert.equal(r.status,200);
   assert.match(r.headers.get('cache-control'),/no-store/);
   const text=await r.text();
   assert.doesNotMatch(text,/CANARY|private-id|k-file|request_json/);
   return JSON.parse(text);
 };
 const first=await read();
 assert.equal(first.output.storage,'file missing');
 assert.equal(first.chargeMicro,null);
 assert.equal(first.stage,'unknown');
 assert.equal((await request('/inspection','')).status,401);
 assert.equal((await request('/inspection',await key('prj_other'))).ok,false);
 await env.MEDIA.put('k-file',new Uint8Array(4));
 assert.equal((await read()).output.storage,'size mismatch');
 await env.MEDIA.put('k-file',new Uint8Array(10));
 assert.equal((await read()).output.storage,'size matches');
 env.MEDIA.head=async()=>{throw Error('CANARY')};
 assert.equal((await read()).output.storage,'check unavailable');
 await env.DB.prepare("UPDATE generations SET status='submitted', provider_charged_micro=0").run();
 const latest=await read();
 assert.notEqual(first.revision, latest.revision);
 assert.equal(latest.chargeMicro,0);
 assert.equal((await (await request('',cookie)).json()).generation.status,'submitted');
 await env.DB.prepare('UPDATE generations SET deleted_at=10').run();
 assert.equal((await request('/inspection',cookie)).status,410);
});

test('one logical attempt spans social render stages and keeps the shot list private',async()=>{
  const {inspectJob}=await import('../src/lib/job-inspection.mjs');
  const {env,project}=await setup();
  await addAsset(env,project,{id:'clip',kind:'video',durationMs:2000});
  const row={id:'gen_demo',project_id:project.id,client_request_id:'PRIVATE',recipe_id:'composition',
    created_at:1,updated_at:2,status:'running'};
  row.request_json=JSON.stringify({variant:'social',stage:'slate',title:'PRIVATE'});
  const first=await inspectJob(env,row,'dev');
  assert.deepEqual(first.render,{phase:'opening clip',plannedMs:null});
  assert.match(first.attemptRef,/^[a-f0-9]{20}$/);
  row.request_json=JSON.stringify({variant:'social',stage:'compose',totalMs:5000,shots:[{id:'PRIVATE'}]});
  const final=await inspectJob(env,{...row,status:'saved',output_asset_id:'clip'},'dev');
  assert.equal(final.attemptRef,first.attemptRef);
  assert.deepEqual(final.render,{phase:'assembly',plannedMs:5000});
  assert.equal(final.output.durationMs,2000);
  assert.doesNotMatch(JSON.stringify([first,final]),/PRIVATE/);
  assert.equal((await inspectJob(env,{...row,request_json:'invalid'},'dev')).render,null);
});
