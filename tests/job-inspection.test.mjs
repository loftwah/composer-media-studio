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
