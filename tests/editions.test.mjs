import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../src/worker.mjs';
import { setup, addAsset } from './harness.mjs';
const read = (env, path, method = 'GET') =>
  worker.fetch(new Request('https://studio.test/editions' + path, { method }), env);
async function seed(env, project, slug, title) {
  const asset = await addAsset(env, project, { id: 'asset_' + slug, kind: 'image' });
  await env.DB.prepare(
    'INSERT INTO publications(id,project_id,asset_id,slug,title,description,asset_revision,created_at,listed) VALUES(?1,?2,?3,?4,?5,?6,1,1,1)',
  )
    .bind('pub_' + slug, project.id, asset.id, slug, title, '</template><script>bad()</script>')
    .run();
}
test('edition links retain order, filter unlisted works and exclude internal project and asset data', async () => {
  const { env, project } = await setup();
  await seed(env, project, 'left', 'One');
  await seed(env, project, 'right', 'Two');
  const initial = await (await read(env, '.json')).json();
  const one = initial.works.find((w) => w.title === 'One'),
    two = initial.works.find((w) => w.title === 'Two');
  assert.equal(one.cover, '/p/left/media');
  const link = '?pick=' + two.key + '.' + one.key + '.' + two.key;
  const response = await read(env, link);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const html = await response.text();
  assert.doesNotMatch(html, /<script>bad|asset_left|pub_left|prj_test/);
  assert.match(html, /og:image" content="https:\/\/studio.test\/p\/right\/media/);
  const json = await (await read(env, '.json' + link)).json();
  assert.deepEqual(
    json.sets[0].entries.map((e) => e.name),
    ['Two', 'One'],
  );
  for (const change of ['listed=0', 'listed=1,hidden=1', 'hidden=0,revoked_at=10']) {
    await env.DB.prepare('UPDATE publications SET ' + change + " WHERE slug='right'").run();
    const clean = await (await read(env, link)).text();
    assert.doesNotMatch(clean, /\/p\/right|Two/);
    assert.match(clean, /\/p\/left/);
  }
  await env.DB.prepare("UPDATE assets SET deleted_at=4 WHERE id='asset_left'").run();
  const empty = await (await read(env, '.json' + link)).json();
  assert.equal(empty.works.length, 0);
  assert.equal(empty.shareUrl, null);
});
test('edition lookup validates picks and candidate visibility even for a featured cover', async () => {
  const { env, project } = await setup();
  await seed(env, project, '9UX85ricWNKOeA96', 'Listed');
  assert.match(await (await read(env, '')).text(), /After dark/);
  await env.DB.prepare('UPDATE publications SET listed=0').run();
  assert.doesNotMatch(await (await read(env, '')).text(), /After dark|Lantern garden|9UX85ric/);
  for (const bad of ['', 'abc', '%22', Array(13).fill('a'.repeat(16)).join('.')])
    assert.equal((await read(env, '?pick=' + bad)).status, 400);
  assert.equal((await read(env, '', 'POST')).status, 405);
  assert.equal(await (await read(env, '', 'HEAD')).text(), '');
});
