// MIT. Fictional metadata only. No network or private corpus is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
import { createSession } from '../src/lib/auth.mjs';
import { setup } from './harness.mjs';
import { memberFields, studyFields, maxSnapshotBytes } from '../src/lib/reference-catalogues.mjs';
const fields = (names, values) => Object.assign(Object.fromEntries(names.map(name => [name, ''])), values);
function fixture() {
  const member = (order, id, visible) => fields(memberFields, {
    playlist_position: String(order), visible_position: visible, video_id: id,
    title: id ? 'Fictional QXReference' : '', channel: id ? 'Sample' : '', availability_note: id ? 'Listed' : 'Unavailable',
  });
  const study = (index, props) => fields(studyFields,{ study_order: String(index), title: 'A deliberately fictional cue', ...props });
  return { format: 'studio-reference-catalogue/v1', observedOn: '2026-01-23',
    playlistSha256: 'a'.repeat(64), studiesSha256: 'b'.repeat(64), expectedMembers: 3, expectedStudies: 2,
    members: [member(1,'a','1'), member(2,'',''), member(3,'a','2')],
    studies: [study(1,{ video_id:'a', playlist_position:'3', playlist_visible_position:'2' }), study(2,{ watch_url:'https://example.org/case-study' })] };
}
async function context() {
  const { env, project } = await setup();
  const cookie = 'studio_session=' + await createSession(env,{ mode:'owner' });
  const base = '/api/projects/' + project.id + '/reference-catalogues';
  const fetch = (path, { method='GET', data, auth=cookie }={}) => worker.fetch(new Request('https://studio.test'+path,{
    method, headers: { ...(auth ? { cookie: auth } : {}), 'content-type':'application/json', origin:'https://studio.test' },
    body: data === undefined ? undefined : JSON.stringify(data),
  }),env);
  return { fetch, env, base, project };
}

test('owner import is atomic, retryable and keeps ordinal crosswalks, missing metadata and external references', async () => {
  const { fetch, base } = await context();
  const input = fixture();
  const first = await fetch(base,{ method:'POST',data:input });
  assert.equal(first.status,201);
  const receipt = await first.json();
  assert.deepEqual([receipt.members,receipt.studies,receipt.linked,receipt.created],[3,2,1,true]);
  const again = await fetch(base,{ method:'POST',data:input });
  assert.equal(again.status,200);
  assert.deepEqual(await again.json(),{ ...receipt, created:false });
  const detail = base+'/'+receipt.digest;
  const firstPage = await (await fetch(detail+'?q=fictional%20cue&limit=1')).json();
  assert.equal(firstPage.results[0].membership.playlist_position,'3');
  assert.equal(firstPage.nextAfter,1);
  const lastPage = await (await fetch(detail+'?after=1')).json();
  assert.equal(lastPage.results[0].membership,null);
  assert.equal(lastPage.nextAfter,null);
  assert.equal((await (await fetch(detail+'?scope=members&q=unavailable')).json()).results[0].ordinal,2);
  assert.deepEqual(await (await fetch(detail+'?export=1')).json(),input);
  const reorder = structuredClone(input);
  [reorder.members[0],reorder.members[1]] = [reorder.members[1],reorder.members[0]];
  reorder.members.forEach((member, i) => member.playlist_position = String(i + 1));
  const changed = await (await fetch(base,{method:'POST',data:reorder})).json();
  assert.notEqual(changed.digest,receipt.digest);
  assert.equal((await (await fetch(detail+'?export=1')).json()).members[0].title,'Fictional QXReference');
  assert.equal((await (await fetch(base)).json()).snapshots.length,2);
  for (const edit of [
    value => { value.members.pop(); }, value => { value.members[0].playlist_position = '3'; },
    value => { value.studies[0].video_id = 'wrong'; }, value => { value.studies[0].playlist_visible_position = '1'; },
    value => { value.expectedMembers = 0; value.members = []; }, value => { value.observedOn = '2026-02-30'; },
  ]) {
    const bad = structuredClone(input); edit(bad);
    assert.equal((await fetch(base,{method:'POST',data:bad})).status,400);
  }
  assert.equal((await fetch(base,{method:'POST',data:'a'.repeat(maxSnapshotBytes)})).status,413);
  assert.equal((await (await fetch(base)).json()).snapshots.length,2);
});

test('catalogues require an owner session and a matching project and stay outside public search', async () => {
  const { fetch, env, base, project } = await context();
  const receipt = await (await fetch(base,{method:'POST',data:fixture()})).json();
  const bridge = 'studio_session='+await createSession(env,{mode:'bridge', actor:'a',workspace:'ws_a',project:project.id,actions:['read','edit','admin']});
  for (const path of [base,base+'/'+receipt.digest+'?export=1']) {
    assert.equal((await fetch(path,{auth:''})).status,401);
    assert.equal((await fetch(path,{auth:bridge})).status,403);
  }
  assert.equal((await fetch(base,{auth:'',method:'POST',data:fixture()})).status,401);
  assert.equal((await fetch(base,{auth:bridge,method:'POST',data:fixture()})).status,403);
  await env.DB.prepare("INSERT INTO projects(id,name,slug,created_at,updated_at) VALUES('prj_other','Other','other',1,1)").run();
  const path = base.replace(project.id,'prj_other')+'/'+receipt.digest;
  assert.equal((await fetch(path)).status,404);
  const publicResult = await fetch('/.well-known/search?q=QXReference',{auth:''});
  assert.equal(publicResult.status,200);
  assert.doesNotMatch(await publicResult.text(),/Fictional QXReference/);
  assert.match((await fetch(base)).headers.get('cache-control'),/no-store/);
});
