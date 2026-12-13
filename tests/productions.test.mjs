import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
import { createSession } from '../src/lib/auth.mjs';
import { createSongPlan, updateSongPlan } from '../src/lib/song-plans.ts';
import { setup, addAsset } from './harness.mjs';
import { productionIndex } from '../src/lib/productions.mjs';
import { normalizeStudioSignInRoute } from '../public/studio-login-return.js';
import { parseStudioHash } from '../public/studio-route.js';
function box(name, payload) { const b=Buffer.alloc(8+payload.length); b.writeUInt32BE(b.length); b.write(name,4); payload.copy(b,8); return b; }
function mp4(width=1280,height=720,seconds=5,tail=0) { const mv=Buffer.alloc(24); mv.writeUInt32BE(1000,12); mv.writeUInt32BE(seconds*1000,16); const tk=Buffer.alloc(84); tk.writeUInt32BE(width*65536,76); tk.writeUInt32BE(height*65536,80); return Buffer.concat([box('ftyp',Buffer.from('isom0000')),box('moov',Buffer.concat([box('mvhd',mv),box('trak',box('tkhd',tk))])),box('free',Buffer.from([tail]))]); }

test('production links survive sign-in only for exact kind and id pairs', () => {
  const base = '#/p/prj_' + 'a'.repeat(32) + '/assemble/';
  for (const [kind,prefix] of Object.entries({song:'plan',footage:'foot',promo:'promo'})) {
    const id = prefix + '_' + 'b'.repeat(32);
    const url = base + kind + '/' + id;
    assert.deepEqual(parseStudioHash(url).production,{kind,id});
    assert.equal(normalizeStudioSignInRoute(url),url);
    for (const bad of [url+'/extra', url+'?redirect=x',url.slice(0,-1),url.replace(prefix+'_','asset_')])
      assert.equal(normalizeStudioSignInRoute(bad),'');
  }
});

test('only authorised productions appear and private output links survive reload, retries and new revisions',async()=>{
  const {env,project}=await setup();
  const cookie='studio_session='+await createSession(env);
  const call=(path,body)=>worker.fetch(new Request('https://studio.test/api/projects/'+project.id+'/'+path,{
    method:body?'POST':'GET',headers:{cookie,origin:'https://studio.test'},body
  }),env);
  await addAsset(env,project,{id:'song',kind:'audio',durationMs:11000});
  const plan=await createSongPlan(env,project,{title:'Test cut',songAssetId:'song',rightsConfirmed:true,aspect:'16:9',startMs:1000,endMs:6000,sceneCount:2});
  const index=async()=> (await productionIndex(env,[project])).get(project.id)[0];
  assert.equal((await productionIndex(env,[{id:'other'}])).size,0);
  assert.equal((await index()).scenes,2);
  assert.equal((await index()).outputs,0);
  assert.equal((await index()).spec_json,undefined);
  const save=(format='film',digest=plan.revisionDigest)=>{
    const form=new FormData();
    form.set('file',new File([mp4()],'film.mp4',{type:'video/mp4'}));
    form.set('songPlanId',plan.id);
    form.set('songFormat',format);
    form.set('songDigest',digest);
    form.set('caption','Private text');
    return call('assets',form);
  };
  assert.equal((await save('unknown')).status,400);
  assert.equal((await save('film','wrong')).status,409);
  const first=await save();
  assert.equal(first.status,201);
  const {asset}=await first.json();
  assert.equal(asset.caption,'');
  assert.deepEqual(asset.songOutput,{planId:plan.id,revision:1,format:'film'});
  const projectView=await (await call('')).json();
  assert.deepEqual(projectView.assets.find(a=>a.id===asset.id).songOutput,asset.songOutput);
  assert.equal((await save()).status,200);
  assert.equal((await index()).outputs,1);
  await updateSongPlan(env,project,plan.id,{...plan,title:'Next cut',expectedRevision:1});
  assert.equal((await save()).status,409);
  assert.equal((await index()).outputs,0);
  const outputs=async()=> (await (await call('song-plans')).json()).outputs;
  assert.deepEqual(await outputs(),[{assetId:asset.id,planId:plan.id,revision:1,format:'film'}]);
  assert.equal((await env.DB.prepare('SELECT count(*) n FROM publications').first()).n,0);
  assert.equal((await env.DB.prepare('SELECT count(*) n FROM review_rooms').first()).n,0);
  await env.DB.prepare('UPDATE assets SET deleted_at=1 WHERE id=?1').bind(asset.id).run();
  assert.deepEqual(await outputs(),[]);
});
