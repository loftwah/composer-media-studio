import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pendingGenerations } from '../src/lib/jobs.mjs';
import { SqliteD1 } from './harness.mjs';

test('the scheduled sweep visits only pending jobs and outstanding erasures in update order', async (t) => {
  const DB = new SqliteD1();
  const { db } = DB;
  t.after(() => db.close());
  db.exec(`
    DROP INDEX generations_sweep;
    INSERT INTO projects(id,name,slug,created_at,updated_at) VALUES('p','Project','p',1,1);
  `);
  const insert = db.prepare(`INSERT INTO generations(
    id,project_id,client_request_id,kind,recipe_id,provider,model,request_json,status,
    cost_estimate_micro,cost_reserved_micro,created_at,updated_at,deleted_at,error_code
  ) VALUES(?1,'p',?1,'image','recipe','provider','model','{}',?2,0,0,1,?3,?4,?5)`);
  insert.run('done', 'saved', 1, null, null);
  insert.run('deleted', 'failed', 1, 1, null);
  insert.run('live', 'failed', 1, null, 'erasure_pending');
  insert.run('cleanup', 'failed', 2, 1, 'erasure_pending');
  insert.run('both', 'saving', 3, 1, 'erasure_pending');
  const active = ['submitting', 'submitted', 'running', 'provider_complete', 'saving'];
  active.forEach((status, i) => insert.run(status, status, 10 - i, null, null));
  insert.run('oldest', 'running', 1, null, null);
  insert.run('last', 'running', 11, null, null);

  let plan;
  const env = { DB: { prepare(sql) {
    plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(8);
    return DB.prepare(sql);
  } } };
  const ids = async (limit) => (await pendingGenerations(env, limit)).map(row => row.id);
  const expected = ['oldest', 'cleanup', 'both', ...active.reverse()];
  assert.deepEqual(await ids(), expected);
  db.exec(readFileSync(new URL('../migrations/0036_generation_sweep.sql', import.meta.url), 'utf8'));
  assert.deepEqual(await ids(), expected);
  assert.ok(plan.some(row => row.detail.includes('generations_sweep')));
  assert.ok(!plan.some(row => row.detail.includes('TEMP B-TREE')));
  db.exec("UPDATE generations SET status='saved', error_code=NULL WHERE id IN ('oldest','cleanup','both')");
  assert.deepEqual(await ids(2), ['saving', 'provider_complete']);
  db.exec("UPDATE generations SET status='running' WHERE id='done'");
  assert.deepEqual(await ids(1), ['done']);
});
