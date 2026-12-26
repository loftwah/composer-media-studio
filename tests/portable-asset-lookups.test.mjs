import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SqliteD1 } from './harness.mjs';

test('restore lookups preserve duplicate matches and references to deleted assets on upgrade', (t) => {
  const { db } = new SqliteD1();
  t.after(() => db.close());
  db.exec(`
    DROP INDEX assets_live_sha256;
    DROP INDEX assets_r2_key;
    INSERT INTO projects(id,name,slug,created_at,updated_at) VALUES ('p','Project','p',1,1);
  `);
  const insert = db.prepare(`INSERT INTO assets
    (id,project_id,kind,r2_key,mime,bytes,sha256,source,created_at,updated_at,deleted_at)
    VALUES (?,'p','image',?,'image/png',10,'hash','upload',1,1,?)`);
  insert.run('deleted', 'old', 2);
  for (const id of ['d', 'a', 'b', 'c']) insert.run(id, 'shared', null);

  const preview = 'SELECT id,project_id,title FROM assets WHERE sha256=?1 AND deleted_at IS NULL LIMIT 3';
  const cleanup = 'SELECT id FROM assets WHERE r2_key=?1 LIMIT 1';
  const matches = () => db.prepare(preview).all('hash').map(row => row.id);
  const original = matches();
  assert.equal(original.length, 3);
  assert.ok(!original.includes('deleted'));
  const migration = readFileSync(new URL('../migrations/0035_asset_lookups.sql', import.meta.url), 'utf8');
  db.exec(migration);
  db.exec(migration);
  assert.deepEqual(matches(), original);
  assert.equal(db.prepare(cleanup).get('old').id, 'deleted');
  assert.equal(db.prepare(cleanup).get('missing'), undefined);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM assets WHERE r2_key=?').get('shared').n, 4);
  db.exec("UPDATE assets SET deleted_at=3 WHERE r2_key='shared'");
  assert.deepEqual(matches(), []);
  db.exec("UPDATE assets SET deleted_at=NULL WHERE id='a'");
  assert.deepEqual(matches(), ['a']);
  const quota = db.prepare('EXPLAIN QUERY PLAN SELECT COALESCE(SUM(bytes),0) AS bytes FROM assets WHERE deleted_at IS NULL');
  assert.doesNotMatch(quota.get().detail, /assets_live_sha256/);
  for (const [sql, index] of [[preview, 'assets_live_sha256'], [cleanup, 'assets_r2_key']]) {
    const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).get('missing');
    assert.ok(plan.detail.includes('SEARCH assets') && plan.detail.includes(index), plan.detail);
  }
});
