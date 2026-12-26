// MIT. Private reads follow the current Composer grant, and a project only
// belongs to the workspace that created it. These checks cover the browser
// session path, the media byte path and the MCP issuer boundary.
import { test } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/worker.mjs";
import { createSession, GRANT_CACHE_MS } from "../src/lib/auth.mjs";
import { setup, addAsset } from "./harness.mjs";

const base = "https://studio.test";

function call(env, path, { method = "GET", cookie, body, headers = {} } = {}) {
  return worker.fetch(
    new Request(base + path, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    env,
  );
}

/** Answer the next Composer grant checks with this action list. */
function grants(actions) {
  const prior = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url;
    if (url === "https://composer.test/api/studio/access") {
      calls += 1;
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      return new Response(
        JSON.stringify({ ok: true, actor: body.actor, workspace: body.workspace, actions, revision: 1 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return prior(input, init);
  };
  return {
    get calls() {
      return calls;
    },
    restore() {
      globalThis.fetch = prior;
    },
  };
}

async function bridge(env, claims = {}) {
  return (
    "studio_session=" +
    (await createSession(env, {
      mode: "bridge",
      actor: "acct-123",
      workspace: "ws-personal",
      project: null,
      actions: ["read", "edit", "generate", "publish"],
      revision: 3,
      ...claims,
    }))
  );
}

test("a revoked member loses private reads, media bytes and ranges", async () => {
  const { env, project } = await setup();
  const asset = await addAsset(env, project, { id: "asset_read1", kind: "video", durationMs: 4000 });
  await env.MEDIA.put(asset.r2_key, new Uint8Array(4096));
  await env.DB.prepare("UPDATE assets SET bytes=4096 WHERE id=?1").bind(asset.id).run();
  const cookie = await bridge(env);

  const grant = grants(["read", "generate"]);
  try {
    assert.equal((await call(env, `/api/projects/${project.id}`, { cookie })).status, 200);
    assert.equal((await call(env, `/compare?project=${project.id}`, { cookie })).status, 200);
    assert.equal((await call(env, `/api/assets/${asset.id}/file`, { cookie })).status, 200);
    assert.equal((await call(env, `/api/assets/${asset.id}/file`, { cookie, method: "HEAD" })).status, 200);
    assert.equal(
      (await call(env, `/api/assets/${asset.id}/file`, { cookie, headers: { range: "bytes=0-99" } })).status,
      206,
    );
    // One bounded check covers the whole playback exactly as it is written.
    assert.equal(grant.calls, 1);

    grant.restore();
    const revoked = grants([]);
    try {
      // Inside the window the retained decision still applies, which is the
      // stated bound rather than an unbounded session.
      assert.equal((await call(env, `/api/projects/${project.id}`, { cookie })).status, 200);
      await env.DB.prepare("UPDATE grant_checks SET expires_at=0").run();
      assert.equal((await call(env, `/api/projects/${project.id}`, { cookie })).status, 403);
      assert.equal((await call(env, `/api/assets/${asset.id}`, { cookie })).status, 403);
      assert.equal((await call(env, `/api/assets/${asset.id}/file`, { cookie })).status, 403);
      assert.equal((await call(env, `/api/assets/${asset.id}/file`, { cookie, method: "HEAD" })).status, 403);
      assert.equal(
        (await call(env, `/api/assets/${asset.id}/file`, { cookie, headers: { range: "bytes=0-99" } })).status,
        403,
      );
      assert.equal((await call(env, `/api/state`, { cookie })).status, 403);
      const comparison = await call(env, `/compare?project=${project.id}`, { cookie });
      assert.equal(comparison.status, 403);
      assert.equal(comparison.headers.get("cache-control"), "no-store");
      assert.doesNotMatch(await comparison.text(), /Test studio/);
      const session = await call(env, `/api/session`, { cookie });
      const payload = await session.json();
      assert.equal(payload.signedIn, false);
      assert.equal(payload.revoked, true);
      assert.deepEqual(payload.actions, []);
    } finally {
      revoked.restore();
    }
  } finally {
    assert.ok(GRANT_CACHE_MS <= 60_000);
  }
});

test("a session grant that never included read cannot read at all", async () => {
  const { env, project } = await setup();
  await addAsset(env, project, { id: "asset_read2", kind: "image" });
  const cookie = await bridge(env, { actions: ["edit"] });
  assert.equal((await call(env, `/api/projects/${project.id}`, { cookie })).status, 403);
  assert.equal((await call(env, `/compare?project=${project.id}`, { cookie })).status, 403);
});

test("a project belongs to the workspace that created it", async () => {
  const { env, project } = await setup();
  const asset = await addAsset(env, project, { id: "asset_scope1", kind: "image" });
  await env.DB.prepare("UPDATE projects SET workspace_id='ws-other' WHERE id=?1").bind(project.id).run();
  const member = await bridge(env);
  const owner = "studio_session=" + (await createSession(env, { mode: "owner" }));

  assert.equal((await call(env, `/api/projects/${project.id}`, { cookie: member })).status, 403);
  assert.equal((await call(env, `/api/assets/${asset.id}`, { cookie: member })).status, 403);
  assert.equal((await call(env, `/api/assets/${asset.id}/file`, { cookie: member })).status, 403);
  const state = await (await call(env, `/api/state`, { cookie: member })).json();
  assert.deepEqual(state.projects, []);

  // The standalone owner keeps the whole installation.
  assert.equal((await call(env, `/api/projects/${project.id}`, { cookie: owner })).status, 200);
  assert.equal((await call(env, `/api/assets/${asset.id}`, { cookie: owner })).status, 200);
});

test("a handoff for one project cannot reach another in the same workspace", async () => {
  const { env, project } = await setup();
  const second = "prj_second1";
  await env.DB.prepare(
    "INSERT INTO projects(id,name,slug,creative_direction,visibility,defaults_json,workspace_id,created_at,updated_at) VALUES(?1,'Second','slug-second','','private','{}','ws-personal',1,1)",
  )
    .bind(second)
    .run();
  const other = await addAsset(env, { id: second }, { id: "asset_scope2", kind: "image" });
  const scoped = await bridge(env, { project: project.id });
  assert.equal((await call(env, `/api/projects/${project.id}`, { cookie: scoped })).status, 200);
  assert.equal((await call(env, `/api/projects/${second}`, { cookie: scoped })).status, 403);
  assert.equal((await call(env, `/api/assets/${other.id}/file`, { cookie: scoped })).status, 403);
});

test("new projects record the workspace of the handoff that created them", async () => {
  const { env } = await setup();
  const cookie = await bridge(env);
  const created = await call(env, "/api/projects", { cookie, method: "POST", body: { name: "Bound studio" } });
  assert.equal(created.status, 201);
  const { project } = await created.json();
  const row = await env.DB.prepare("SELECT workspace_id FROM projects WHERE id=?1").bind(project.id).first();
  assert.equal(row.workspace_id, "ws-personal");

  // Historical work stays installation-wide until an owner assigns it.
  const legacy = await env.DB.prepare("SELECT workspace_id FROM projects WHERE id='prj_test'").first();
  assert.equal(legacy.workspace_id, null);
});

test("all media searches only accessible, retained files", async () => {
  const { env, project } = await setup();
  const asset = await addAsset(env, project, { id: "asset_library", kind: "image" });
  await env.DB.prepare("UPDATE assets SET width=1920,height=1080,title='Ocean',caption='Blue waves' WHERE id=?1").bind(asset.id).run();
  const cookie = await bridge(env);
  const list = async query => (await call(env, "/api/library?" + query, {cookie})).json();
  assert.equal((await list("q=waves+OCEAN&kind=image")).items[0].id,asset.id);
  assert.equal((await list("q=waves+landscape+1920×1080")).total,1);
  assert.equal((await list("q=portrait")).total,0);
  assert.equal((await list("kind=video")).total,0);
  await env.DB.prepare("UPDATE assets SET deleted_at=1 WHERE id=?1").bind(asset.id).run();
  assert.equal((await list("")).total,0);
  await env.DB.prepare("UPDATE assets SET deleted_at=NULL WHERE id=?1").bind(asset.id).run();
  await env.DB.prepare("UPDATE projects SET workspace_id='another' WHERE id=?1").bind(project.id).run();
  assert.equal((await list("project="+project.id)).total,0);
});

test("saved fingerprints count only live copies inside the selected grant",async()=>{
  const {env,project}=await setup();
  const cookie=await bridge(env);
  const search=async q=>call(env,"/api/library/search",{method:"POST",cookie,body:{q}});
  const digest="abcdef01".repeat(8);
  for (let n=0;n<37;n++) await addAsset(env,project,{id:"match_"+n,kind:"video"});
  await env.DB.prepare("UPDATE assets SET sha256=? WHERE id LIKE 'match_%'").bind(digest).run();
  const page=await (await search("is:duplicate sha256:"+digest)).json();
  assert.equal((await (await search("sha256:"+digest.slice(0,-1)+"0")).json()).total,0);
  assert.equal((await (await search("sha256:"+digest.slice(0,-1))).json()).total,37);
  assert.equal(page.items.length,36);
  assert.equal(page.items[0].copies,37);
  assert.equal(page.nextOffset,36);
  assert.equal((await search("sha256:%")).status,400);
  const last=await (await call(env,"/api/library/search",{method:"POST",cookie,body:{offset:"36",q:"is:duplicate"}})).json();
  assert.equal(last.items.length,1);
  assert.equal(last.nextOffset,null);
  await env.DB.prepare("UPDATE assets SET deleted_at=1 WHERE id!='match_1'").run();
  assert.equal((await (await search("is:duplicate")).json()).total,0);
  assert.equal((await (await search("sha256:ABCDEF01")).json()).items[0].copies,1);
  await env.DB.prepare("UPDATE projects SET workspace_id='unrelated'").run();
  assert.equal((await (await search("sha256:"+digest)).json()).total,0);
});

test("home groups only visible projects and keeps their covers, counts and budgets separate", async () => {
  const { env, project } = await setup();
  const db = env.DB.db;
  const { periodKey } = await import("../src/lib/util.mjs");
  const cookie = await bridge(env);
  db.exec(`
    INSERT INTO projects(id,name,slug,workspace_id,created_at,updated_at) VALUES
      ('other','Other','other','ws-other',1,1),
      ('empty','Empty','empty','ws-personal',1,2);
  `);
  db.prepare("INSERT INTO budgets VALUES(?1,?2,100,20,5,1)").run(project.id, periodKey());
  for (const [id, kind] of [["first","image"], ["latest","image"], ["deleted","image"], ["music","audio"], ["film","video"]])
    await addAsset(env, project, { id, kind });
  await addAsset(env, { id: "other" }, { id: "private", kind: "image" });
  db.exec(`
    UPDATE assets SET created_at=2 WHERE id='latest';
    UPDATE assets SET created_at=3 WHERE id IN ('deleted','film');
    UPDATE assets SET deleted_at=4 WHERE id='deleted';
  `);
  const prepare = env.DB.prepare.bind(env.DB);
  let reads = 0;
  env.DB.prepare = sql => {
    if (/FROM (assets|budgets)\b/i.test(sql)) reads++;
    return prepare(sql);
  };
  const read = async () => {
    reads = 0;
    const response = await call(env, "/api/state", { cookie });
    assert.equal(response.status, 200);
    return (await response.json()).projects;
  };
  const projects = await read();
  const initial = reads;
  assert.ok(initial > 0);
  assert.deepEqual(projects.map(p => p.id), [project.id, "empty"]);
  assert.deepEqual(projects[0].counts, { image: 2, video: 1, audio: 1 });
  assert.equal(projects[0].cover, "/api/assets/latest/file");
  assert.equal(projects[0].budget.availableMicro, 75);
  assert.equal(projects[1].cover, null);
  assert.equal(projects[1].budget.availableMicro, env.MONTHLY_ALLOWANCE_MICRO);
  const insert = db.prepare("INSERT INTO projects(id,name,slug,workspace_id,created_at,updated_at) VALUES(?1,'More',?1,'ws-personal',1,1)");
  for (let i = 0; i < 120; i++) insert.run('added' + i);
  assert.equal((await read()).length, 122);
  assert.equal(reads, initial);
});
