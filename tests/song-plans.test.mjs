import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSongPlan, listSongPlans, updateSongPlan } from '../src/lib/song-plans.ts';
import { setup, addAsset } from './harness.mjs';

const input = { songAssetId:'asset_song1', rightsConfirmed:true, title:'A film', aspect:'16:9', startMs:1000, endMs:31000, sceneCount:4 };
test('song plans persist measured source, stable contiguous scenes and conflict-safe edits without spend', async () => {
  const {env,project}=await setup();
  await addAsset(env,project,{id:'asset_song1',kind:'audio',durationMs:40000});
  await addAsset(env,project,{id:'asset_ref01',kind:'image'});
  await addAsset(env,project,{id:'asset_take1',kind:'video',durationMs:6000});
  const plan=await createSongPlan(env,project,input);
  assert.equal(plan.songSha256,'hash'); assert.equal(plan.revision,1); assert.equal(plan.scenes.length,4);
  assert.deepEqual(plan.scenes.map(s=>[s.startMs,s.endMs]),[[1000,8500],[8500,16000],[16000,23500],[23500,31000]]);
  const edit={...plan,expectedRevision:1,scenes:plan.scenes.map((scene,i)=>i===1?{...scene,direction:'Warm the light',referenceAssetId:'asset_ref01',selectedTakeId:'asset_take1'}:scene)};
  const changed=await updateSongPlan(env,project,plan.id,edit);
  assert.equal(changed.revision,2); assert.deepEqual(changed.scenes[0],plan.scenes[0]); assert.equal(changed.scenes[1].selectedTakeId,'asset_take1');
  await assert.rejects(updateSongPlan(env,project,plan.id,edit),e=>e.status===409 && e.code==='revision_conflict');
  assert.deepEqual((await listSongPlans(env,project))[0],changed);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM generations').first()).n,0);
});
test('song plans refuse missing rights, excessive segments, cross-project assets and invalid scenes', async () => {
  const {env,project}=await setup(); await addAsset(env,project,{id:'asset_song1',kind:'audio',durationMs:120000});
  await assert.rejects(createSongPlan(env,project,{...input,rightsConfirmed:false}),/permission/);
  await assert.rejects(createSongPlan(env,project,{...input,endMs:62000}),/2–60 second/);
  await assert.rejects(createSongPlan(env,project,{...input,songAssetId:'asset_other'}),/this project/);
  const plan=await createSongPlan(env,project,input);
  const edit={...plan,expectedRevision:1,scenes:plan.scenes.map((scene,i)=>i===0?{...scene,referenceAssetId:'asset_other'}:scene)};
  await assert.rejects(updateSongPlan(env,project,plan.id,edit),/this project/);
  await assert.rejects(updateSongPlan(env,project,plan.id,{...edit,scenes:plan.scenes.map((scene,i)=>i===0?{...scene,endMs:9000}:scene)}),/gaps or overlaps/);
  assert.equal((await listSongPlans(env,project))[0].revision,1);
});

test('simultaneous edits on the same revision admit only one writer', async () => {
  const {env,project}=await setup(); await addAsset(env,project,{id:'asset_song1',kind:'audio',durationMs:40000});
  const plan=await createSongPlan(env,project,input);
  const outcomes=await Promise.allSettled(['First','Second'].map(title=>updateSongPlan(env,project,plan.id,{...plan,title,expectedRevision:1})));
  assert.equal(outcomes.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(outcomes.filter(result=>result.status==='rejected' && result.reason.status===409).length,1);
  assert.equal((await listSongPlans(env,project))[0].revision,2);
});

test('manual captions survive scene edits and export relative SRT and WebVTT without provider calls', async () => {
  const { updateSongCaptions, exportSongCaptions } = await import('../src/lib/song-plans.ts');
  const {env,project}=await setup(); await addAsset(env,project,{id:'asset_song1',kind:'audio',durationMs:40000});
  const plan=await createSongPlan(env,project,input);
  const captions=await updateSongCaptions(env,project,plan.id,{expectedRevision:1,rightsConfirmed:true,cues:[
    {id:'cue_002',startMs:11000,endMs:12500,text:'<hello> & goodbye',speaker:'Singer & guest'},
    {id:'cue_001',startMs:2000,endMs:3000,text:'First line',speaker:''},
  ]});
  assert.equal(captions.revision,2); assert.equal(captions.captions.cues[0].id,'cue_001');
  const vtt=await exportSongCaptions(env,project,plan.id,'vtt');
  assert.match(vtt.content,/WEBVTT\n\ncue_001\n00:00:01\.000 --> 00:00:02\.000\nFirst line/);
  assert.match(vtt.content,/00:00:10\.000 --> 00:00:11\.500\nSinger &amp; guest: &lt;hello&gt; &amp; goodbye/);
  const srt=await exportSongCaptions(env,project,plan.id,'srt');
  assert.match(srt.content,/1\n00:00:01,000 --> 00:00:02,000\nFirst line/);
  assert.match(srt.content,/00:00:10,000 --> 00:00:11,500\nSinger & guest: &lt;hello&gt; & goodbye/);
  const edited=await updateSongPlan(env,project,plan.id,{...captions,title:'Revised',expectedRevision:2});
  assert.deepEqual(edited.captions,captions.captions);
  await assert.rejects(updateSongCaptions(env,project,plan.id,{expectedRevision:2,rightsConfirmed:true,cues:[]}),e=>e.status===409);
  await assert.rejects(updateSongCaptions(env,project,plan.id,{expectedRevision:3,rightsConfirmed:false,cues:[]}),/permission/);
  await assert.rejects(updateSongCaptions(env,project,plan.id,{expectedRevision:3,rightsConfirmed:true,cues:[{id:'cue_bad1',startMs:999,endMs:1500,text:'Bad'}]}),/within/);
  await assert.rejects(updateSongCaptions(env,project,plan.id,{expectedRevision:3,rightsConfirmed:true,cues:[{id:'cue_bad1',startMs:1000,endMs:1500,text:'Bad\n\nWEBVTT'}]}),/single line/);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM generations').first()).n,0);
});

test('LRC export keeps sorted line-start centiseconds, Unicode and safe plain text without leaving the project', async () => {
  const { updateSongCaptions, exportSongCaptions } = await import('../src/lib/song-plans.ts');
  const {env,project}=await setup(); await addAsset(env,project,{id:'asset_song1',kind:'audio',durationMs:40000});
  const plan=await createSongPlan(env,project,input);
  await updateSongCaptions(env,project,plan.id,{expectedRevision:1,rightsConfirmed:true,cues:[
    {id:'cue_lrc02',startMs:12149,endMs:13000,text:'Café [Verse] — 東京',speaker:'Sänger'},
    {id:'cue_lrc01',startMs:2000,endMs:3000,text:'First line',speaker:''},
    {id:'cue_lrc03',startMs:12500,endMs:13500,text:'Safe\u2028[00:05.00] injected',speaker:''},
    {id:'cue_lrc04',startMs:1100,endMs:2000,text:'[00:00.10][00:04.20]Literal [00:04]',speaker:''},
  ]});
  const lrc=await exportSongCaptions(env,project,plan.id,'lrc');
  assert.deepEqual(lrc,{format:'lrc',content:'[00:00.10]［00:00.10］［00:04.20］Literal ［00:04］\n[00:01.00]First line\n[00:11.14]Sänger: Café [Verse] — 東京\n[00:11.50]Safe ［00:05.00］ injected\n',revision:2});
  const {parseClipLyrics}=await import('../src/frontend/clip-lyrics.ts');
  const clip=parseClipLyrics(lrc.content,13000);
  assert.deepEqual(clip.map(c=>[c.startMs,c.endMs]),[[100,1000],[1000,11140],[11140,11500],[11500,13000]]);
  assert.equal(clip[2].text,'Sänger: Café [Verse] — 東京');
  assert.equal(clip[2].speaker,'');
  for(const format of ['srt','vtt']){const out=await exportSongCaptions(env,project,plan.id,format);assert.equal(out.revision,2);assert.match(out.content,/First line/);assert.match(out.content,/Café \[Verse\] — 東京/);}
  await assert.rejects(exportSongCaptions(env,project,plan.id,'ass'),e=>e.status===400 && e.code==='invalid_song_plan');
  await assert.rejects(exportSongCaptions(env,{id:'prj_other'},plan.id,'lrc'),e=>e.status===404 && e.code==='not_found');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM generations').first()).n,0);
});

test('shortlists survive legacy writes, validate project videos and clear explicitly', async () => {
  const {env,project}=await setup();
  await addAsset(env,project,{id:'asset_song1',kind:'audio',durationMs:40000});
  await addAsset(env,project,{id:'asset_take1',kind:'video',durationMs:6000});
  const plan=await createSongPlan(env,project,input);
  const update=(takeNotes,expectedRevision=1)=>updateSongPlan(env,project,plan.id,{
    ...plan,expectedRevision,scenes:plan.scenes.map((s,i)=>i||takeNotes===undefined?s:{...s,takeNotes})
  });
  const note={assetId:'asset_take1',note:'Hold the last frame'};
  for(const list of [null,[note,note],[{...note,assetId:'asset_song1'}],[{...note,assetId:'missing'}],[{...note,note:'a'.repeat(241)}],Array(7).fill(note)])
    await assert.rejects(update(list),e=>e.status===400);
  const next=await update([note]);
  assert.deepEqual(next.scenes[0].takeNotes,[note]);
  await assert.rejects(update([]),e=>e.status===409);
  assert.deepEqual((await update(undefined,2)).scenes[0].takeNotes,[note]);
  assert.equal((await update([],3)).scenes[0].takeNotes,undefined);
});
