// MIT. The public sitemap, the cache boundary and the withdrawal proof.
import assert from "node:assert/strict";
import { test } from "node:test";

import worker from "../src/worker.mjs";
import { createSession } from "../src/lib/auth.mjs";
import { PUBLIC_CACHE_SECONDS } from "../src/lib/sitemap.ts";
import { PNG_1x1, setup, addAsset } from "./harness.mjs";
import { sha256Hex } from "../src/lib/util.mjs";

const base = "https://studio.test";

async function publishedAsset(env, project, { id, slug, listed = 1, hidden = 0, revoked = null, deleted = null }) {
  const asset = await addAsset(env, project, { id, kind: "image", source: "upload" });
  await env.MEDIA.put(asset.r2_key, PNG_1x1);
  await env.DB.prepare("UPDATE assets SET mime='image/png',bytes=?2,sha256=?3,title='A page asset',caption='PRIVATE CAPTION AND PROMPT',deleted_at=?4 WHERE id=?1")
    .bind(asset.id, PNG_1x1.byteLength, await sha256Hex(PNG_1x1), deleted)
    .run();
  await env.DB.prepare(
    "INSERT INTO publications(id,project_id,asset_id,slug,title,description,asset_revision,created_at,listed,hidden,revoked_at) VALUES(?1,?2,?3,?4,'Public title','',1,1,?5,?6,?7)",
  )
    .bind(`pub_${id}`, project.id, asset.id, slug, listed, hidden, revoked)
    .run();
  return asset;
}

function get(env, path) {
  return worker.fetch(new Request(base + path), env);
}

function locs(xml) {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
}

test("sitemap.xml lists exactly the public publications and robots points at it", async () => {
  const { env, project } = await setup();
  await publishedAsset(env, project, { id: "asset_public", slug: "page-public" });
  await publishedAsset(env, project, { id: "asset_unlisted", slug: "page-unlisted", listed: 0 });
  await publishedAsset(env, project, { id: "asset_hidden", slug: "page-hidden", hidden: 1 });
  await publishedAsset(env, project, { id: "asset_withdrawn", slug: "page-withdrawn", revoked: 1 });
  await publishedAsset(env, project, { id: "asset_deleted", slug: "page-deleted", deleted: 2 });
  const privateAsset = await addAsset(env, project, { id: "asset_private", kind: "image", source: "upload" });
  await env.DB.prepare("UPDATE assets SET sha256='private-sha' WHERE id=?1").bind(privateAsset.id).run();

  const sitemapResponse = await get(env, "/sitemap.xml");
  assert.equal(sitemapResponse.status, 200);
  assert.match(sitemapResponse.headers.get("content-type"), /^application\/xml/);
  assert.equal(sitemapResponse.headers.get("cache-control"), `public, max-age=${PUBLIC_CACHE_SECONDS}`);
  const sitemap = await sitemapResponse.text();
  assert.deepEqual(locs(sitemap).sort(), [
    "https://studio.test/",
    "https://studio.test/gallery",
    "https://studio.test/p/page-public",
  ]);
  assert.match(sitemap, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.doesNotMatch(sitemap, /PRIVATE|PROMPT|page-unlisted|page-hidden|page-withdrawn|page-deleted/);
  assert.doesNotMatch(sitemap, /<lastmod>/);

  // Editing the public copy leaves the original creation time unchanged.
  await env.DB.prepare(
    "UPDATE publications SET title='Edited public title',description='Edited public description' WHERE slug='page-public'",
  ).run();
  const editedSitemap = await (await get(env, "/sitemap.xml")).text();
  assert.deepEqual(locs(editedSitemap).sort(), locs(sitemap).sort());
  assert.doesNotMatch(editedSitemap, /<lastmod>/);

  const guide = await get(env, "/llms.txt");
  assert.equal(guide.status, 200);
  assert.match(guide.headers.get("content-type"), /^text\/plain/);
  const guideText = await guide.text();
  assert.match(guideText, /^# Media Studio\n/);
  assert.match(guideText, /https:\/\/studio\.test\/tools\/audio-trim/);
  assert.match(guideText, /https:\/\/studio\.test\/tools\/audio-compare/);
  assert.match(guideText, /https:\/\/studio\.test\/capabilities\.json/);
  assert.doesNotMatch(guideText, /PRIVATE|PROMPT|\/p\/|\/api\//);
  assert.equal((await get(env, "/")).headers.get("Link"), '</llms.txt>; rel="describedby"');

  const robotsResponse = await get(env, "/robots.txt");
  assert.equal(robotsResponse.status, 200);
  assert.match(robotsResponse.headers.get("content-type"), /^text\/plain/);
  const robots = await robotsResponse.text();
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Disallow: \/studio$/m);
  assert.match(robots, /^Disallow: \/api\/$/m);
  assert.match(robots, /^Sitemap: https:\/\/studio\.test\/sitemap\.xml$/m);

  const listed = await get(env, "/.well-known/search?scope=works&q=Public+title");
  assert.equal(listed.headers.get("cache-control"), "no-store");
  assert.match(listed.headers.get("x-robots-tag"), /noindex/);
  const listedText = await listed.text();
  assert.match(listedText, /Source: https:\/\/studio\.test\/p\/page-public/);
  assert.doesNotMatch(listedText, /PRIVATE|PROMPT|page-unlisted|page-hidden|page-withdrawn|page-deleted/);
  const gallery = await (await get(env, "/gallery")).text();
  assert.match(gallery, /href="\/p\/page-public"/);
  assert.doesNotMatch(gallery, /page-unlisted|page-hidden|page-withdrawn|page-deleted/);

  const unlisted = await (await get(env, "/p/page-unlisted")).text();
  assert.match(unlisted, /<meta name="robots" content="noindex">/);
  const hidden = await (await get(env, "/p/page-hidden")).text();
  assert.match(hidden, /<meta name="robots" content="noindex">/);
});

test("withdrawing a publication removes it from the gallery and sitemap within the cache boundary and stops its URLs", async () => {
  const { env, project } = await setup();
  const cookie = "studio_session=" + (await createSession(env));
  await publishedAsset(env, project, { id: "asset_live", slug: "page-live" });
  await env.DB.prepare(
    "INSERT INTO publication_derivatives(publication_id,kind,r2_key,mime,bytes,width,height,sha256,created_at) VALUES('pub_asset_live','thumb','derivative-key','image/png',10,1,1,'derivative-sha',1)",
  ).run();
  await env.MEDIA.put("derivative-key", PNG_1x1);

  assert.equal((await get(env, "/p/page-live")).status, 200);
  const page = await get(env, "/p/page-live");
  assert.equal(page.headers.get("cache-control"), `public, max-age=${PUBLIC_CACHE_SECONDS}`);
  const media = await get(env, "/p/page-live/media");
  assert.equal(media.status, 200);
  assert.equal(media.headers.get("content-type"), "image/png");
  assert.equal(media.headers.get("cache-control"), `public, max-age=${PUBLIC_CACHE_SECONDS}`);
  assert.equal((await get(env, "/p/page-live/download")).status, 200);
  assert.equal((await get(env, "/p/page-live/thumb")).status, 200);
  assert.match(await (await get(env, "/gallery")).text(), /href="\/p\/page-live"/);
  assert.ok(locs(await (await get(env, "/sitemap.xml")).text()).includes("https://studio.test/p/page-live"));

  const searchPath = "/.well-known/search?scope=works&q=Public+title";
  assert.match(await (await get(env, searchPath)).text(), /page-live/);

  const withdrawResponse = await worker.fetch(
    new Request(`${base}/api/projects/${project.id}/publications/bulk`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json", origin: base },
      body: JSON.stringify({ action: "withdraw", publicationIds: ["pub_asset_live"], confirm: true }),
    }),
    env,
  );
  assert.equal(withdrawResponse.status, 200);
  assert.equal((await withdrawResponse.json()).changed, 1);
  const repeatedSearch = await get(env, searchPath);
  assert.equal(repeatedSearch.headers.get("cache-control"), "no-store");
  assert.match(await repeatedSearch.text(), /No matching listed work/);

  assert.doesNotMatch(await (await get(env, "/gallery")).text(), /page-live/);
  assert.ok(!locs(await (await get(env, "/sitemap.xml")).text()).includes("https://studio.test/p/page-live"));
  assert.equal((await get(env, "/p/page-live")).status, 404);
  assert.equal((await get(env, "/p/page-live/media")).status, 404);
  assert.equal((await get(env, "/p/page-live/download")).status, 404);
  assert.equal((await get(env, "/p/page-live/thumb")).status, 404);
  assert.equal(env.MEDIA.objects.has("derivative-key"), false);

  const audit = await env.DB.prepare(
    "SELECT action,previous_state,resulting_state FROM publication_audit WHERE publication_id='pub_asset_live'",
  ).first();
  assert.equal(audit.action, "withdraw");
  assert.deepEqual(JSON.parse(audit.previous_state), { listed: true, hidden: false, withdrawn: false });
  assert.deepEqual(JSON.parse(audit.resulting_state), { listed: true, hidden: false, withdrawn: true });

  // There is no feed route in this app; nothing else enumerates public works.
  assert.equal((await get(env, "/feed.xml")).status, 404);
  assert.doesNotMatch(await (await get(env, "/sitemap.xml")).text(), /feed/);
});

test("public agent search discovers affordances and excludes publication records", async () => {
  const { env, project } = await setup();
  await publishedAsset(env, project, { id: "asset_search", slug: "catalogue-canary" });
  const home = await (await get(env, "/")).text();
  assert.match(home, /name="agent:endpoint" content="https:\/\/studio\.test\/\.well-known\/search\?q=\{query\}"/);
  assert.match(home, /name="agent:documentation" content="https:\/\/studio\.test\/llms\.txt"/);
  const route = base + "/.well-known/search";
  const audio = await get(env, "/.well-known/search?q=audio+trim");
  assert.match(audio.headers.get("content-type"), /^text\/markdown/);
  assert.equal(audio.headers.get("content-signal"), "search=yes, ai-input=yes, ai-train=no");
  assert.match(await audio.text(), /Source: https:\/\/studio\.test\/tools\/audio-trim/);
  for (const intent of ["compare two WAVs", "WAV A/B"]) {
    const query = new URLSearchParams({ q: intent });
    const comparison = await get(env, `/.well-known/search?${query}`);
    assert.match(await comparison.text(), /Source: https:\/\/studio\.test\/tools\/audio-compare/);
  }
  const video = await worker.fetch(new Request(route, {
    method: "QUERY", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: "video captions" }),
  }), {});
  assert.equal(video.status, 200);
  assert.equal(video.headers.get("cache-control"), "no-store");
  assert.match(await video.text(), /Source: https:\/\/studio\.test\/tools\/video-clip/);
  const unknown = await (await get(env, "/.well-known/search?q=catalogue-canary")).text();
  assert.match(unknown, /No matching public tool or guide/);
  assert.doesNotMatch(unknown, /catalogue-canary|PRIVATE/);
  const tooLarge = await worker.fetch(new Request(route, {
    method: "QUERY", headers: { "content-type": "text/plain" }, body: "x".repeat(1025),
  }), {});
  assert.equal(tooLarge.status, 413);
  const post = await worker.fetch(new Request(route, { method: "POST" }), {});
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET, HEAD, QUERY");
});

test("listed work search reads a bounded literal phrase and quotes public metadata", async () => {
  const { env, project } = await setup();
  await publishedAsset(env, project, { id: "asset_phrase", slug: "page-phrase" });
  await env.DB.prepare("UPDATE publications SET title=?1,description=?2 WHERE slug='page-phrase'")
    .bind("Study 100%_ [detail]", "Visible <em>title</em>\n![nested](https://example.org/external)").run();
  const search = await worker.fetch(new Request(base + "/.well-known/search?scope=works", {
    method: "QUERY", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: "100%_" }),
  }), env);
  assert.equal(search.status, 200);
  assert.equal(search.headers.get("cache-control"), "no-store");
  const markdown = await search.text();
  assert.match(markdown, /Study 100%&#95; &#91;detail&#93;/);
  assert.match(markdown, /&#60;em&#62;title&#60;\/em&#62;/);
  assert.match(markdown, /Source: https:\/\/studio\.test\/p\/page-phrase/);
  assert.doesNotMatch(markdown, /example\.org|PRIVATE|PROMPT/);
  const literalMiss = await get(env, "/.well-known/search?scope=works&q=100__");
  assert.match(await literalMiss.text(), /No matching listed work/);
});

test("portfolio feed only counts listed work and dates eligible public films", async () => {
  const {env,project}=await setup();
  const path="/api/portfolio-analytics?from=2026-10-01&to=2026-10-07";
  for (const options of [{id:"poster"}, {id:"film"}, {id:"no_date"}, {id:"private",listed:0},{id:"hidden",hidden:1},{id:"gone",revoked:1},{id:"deleted",deleted:1}]) {
    await publishedAsset(env,project,{...options,slug:options.id});
  }
  await env.DB.prepare("UPDATE assets SET kind='video', mime='video/mp4' WHERE id!='poster'").run();
  await env.DB.prepare("UPDATE publications SET poster_asset_id=CASE WHEN asset_id='no_date' THEN NULL ELSE 'poster' END, created_at=?1 WHERE asset_id!='poster'").bind(Date.parse("2026-10-07")).run();
  const response=await get(env,path);
  assert.equal(response.status,200);
  const data=await response.json();
  assert.deepEqual(data.gallery,{image:1,video:2,audio:0});
  assert.deepEqual(data.metrics[0].daily.map(d=>d.value),[0,0,0,0,0,0,1]);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE|asset_id|project_id|slug|r2_key/);
  await env.DB.prepare("UPDATE publications SET listed=0 WHERE asset_id='film'").run();
  assert.equal((await (await get(env,path)).json()).metrics[0].value,0);
  for(const suffix of ["&to=2026-10-07","&days=7","&project=private"]) assert.equal((await get(env,path+suffix)).status,400);
});

test("signed-out Markdown uses the public guide and browser requests keep HTML", async () => {
  const { env, project } = await setup();
  await publishedAsset(env, project, { id: "asset_markdown", slug: "public-canary" });
  const read = (accept, method = "GET", path = "/") =>
    worker.fetch(new Request(base + path, { method, headers: { accept } }), env);
  const guide = await (await get(env, "/llms.txt")).text();
  for (const accept of ["text/markdown", "Text/Markdown; charset=utf-8, text/html;q=0.3"]) {
    const response = await read(accept);
    assert.match(response.headers.get("content-type"), /^text\/markdown/);
    assert.equal(response.headers.get("vary"), "Accept");
    assert.equal(response.headers.get("cache-control"), "public, max-age=60");
    assert.equal(response.headers.get("content-signal"), "search=yes, ai-input=yes, ai-train=no");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(await response.text(), guide);
  }
  assert.match(guide, /scope=works&q=cover/);
  assert.doesNotMatch(guide, /public-canary|PRIVATE|PROMPT|Pick\+the\+Original/);
  assert.equal(await (await read("text/markdown", "HEAD")).text(), "");
  for (const accept of ["*/*", "text/*", "text/markdown;q=0", "text/html, text/markdown;q=0.5", "text/html, text/markdown"]) {
    const response = await read(accept);
    assert.match(response.headers.get("content-type"), /^text\/html/);
    assert.equal(response.headers.get("vary"), "Accept");
  }
  assert.match((await read("text/markdown", "GET", "/studio")).headers.get("content-type"), /^text\/html/);
  for (const [query, target] of [
    ["How do I add music to a video?", "add-music"],
    ["strip image metadata", "images"],
    ["save a video frame", "video-clip"],
    ["trim a song", "audio-trim"],
    ["compare two WAVs", "audio-compare"],
  ]) {
    const path = "/tools/" + target;
    assert.ok(guide.includes(base + path));
    const response = await get(env, "/.well-known/search?" + new URLSearchParams({ q: query }));
    assert.ok((await response.text()).includes("Source: " + base + path), query);
    assert.equal((await get(env, path)).status, 200);
  }
});

test("Markdown requests keep signed-in workspace responses private", async () => {
  const { env } = await setup();
  const cookie = "studio_session=" + (await createSession(env));
  const response = await worker.fetch(new Request(base + "/", {
    headers: { cookie, accept: "text/markdown" },
  }), env);
  assert.match(response.headers.get("content-type"), /^text\/html/);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});

test("repeated gallery searches reflect live edits and every publication exclusion", async () => {
  const { env, project } = await setup();
  await publishedAsset(env, project, { id: "asset_refresh", slug: "refresh-canary" });
  const search = async (query) => {
    const route = base + "/.well-known/search?scope=works";
    const url = route + "&q=" + encodeURIComponent(query);
    const responses = await Promise.all([
      worker.fetch(new Request(url), env),
      worker.fetch(new Request(url, { headers: { "if-none-match": "*", "cache-control": "no-cache" } }), env),
      worker.fetch(new Request(route, { method: "QUERY", headers: { "content-type": "text/plain" }, body: query }), env),
      worker.fetch(new Request(route, { method: "QUERY", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: query }) }), env),
    ]);
    const replies = [];
    for (const response of responses) {
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("x-robots-tag"), "noindex, noarchive");
      replies.push(await response.text());
    }
    assert.equal(new Set(replies).size, 1);
    return replies[0];
  };
  assert.match(await search("Public title"), /refresh-canary/);
  await env.DB.prepare("UPDATE publications SET title='New title',description='New caption' WHERE slug='refresh-canary'").run();
  assert.doesNotMatch(await search("Public title"), /refresh-canary/);
  for (const [table, key, field, unavailable, available] of [
    ["publications", "asset_id", "listed", 0, 1],
    ["publications", "asset_id", "hidden", 1, 0],
    ["publications", "asset_id", "revoked_at", 1, null],
    ["assets", "id", "deleted_at", 1, null],
  ]) {
    const update = env.DB.prepare(`UPDATE ${table} SET ${field}=?1 WHERE ${key}='asset_refresh'`);
    assert.match(await search("New title"), /New caption/);
    await update.bind(unavailable).run();
    for (const phrase of ["New title", "New caption"]) {
      assert.doesNotMatch(await search(phrase), /refresh-canary|New title|New caption/);
    }
    await update.bind(available).run();
  }
});

test("gallery pause, failed reads and partial results never substitute stale matches or hide tool guides", async () => {
  const { env, project } = await setup();
  await publishedAsset(env, project, { id: "asset_outage", slug: "outage-canary" });
  const path = "/.well-known/search?scope=works&q=Public+title";
  assert.match(await (await get(env, path)).text(), /outage-canary/);
  let calls = 0;
  const down = { prepare() { calls++; throw new Error("PRIVATE"); } };
  const partial = { prepare: () => ({ bind: () => ({
    all: async () => ({ success: false, results: [{ slug: "stale", title: "cached", kind: "image" }] }),
  }) }) };
  for (const settings of [{ DB: down, PAUSE_WORK_SEARCH: "true" }, { DB: down }, { DB: partial }]) {
    for (const method of ["GET", "QUERY", "HEAD"]) {
      const init = method === "QUERY" ? { method, body: "Public title", headers: { "content-type": "text/plain" } } : { method };
      const response = await worker.fetch(new Request(base + path, init), settings);
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("x-robots-tag"), "noindex, noarchive");
      const text = await response.text();
      assert.doesNotMatch(text, /PRIVATE|Public title|outage-canary|Source:|No matching|cached/);
      if (method === "HEAD") assert.equal(text, "");
      else assert.match(text, /temporarily unavailable/);
    }
    assert.match(await (await get(settings, "/.well-known/search?q=audio+trim")).text(), /tools\/audio-trim/);
    if (settings.PAUSE_WORK_SEARCH) assert.equal(calls, 0);
  }
  await env.DB.prepare("UPDATE publications SET listed=0 WHERE slug='outage-canary'").run();
  assert.match(await (await get(env, path)).text(), /No matching listed work/);
});

test("workflow searches return matching local controls without mixing unrelated jobs", async () => {
  const { env } = await setup();
  for (const [q, path, steps] of [
    ["redact a screenshot", "images", "Solid cover"],
    ["hide private details in a photo", "images", "Make redacted PNG"],
    ["photos to PDF", "images", "open the file in Paperwork"],
    ["make a GIF from photos", "images", "Set frame delays"],
    ["animated GIF with captions", "images", "Processed images"],
    ["add text to a picture", "images", "Make this image"],
    ["meme", "images", "Meme outline"],
    ["extract photo colors", "images", "Extract palette"],
    ["editable swatches for LDraw", "images", ".excalidraw"],
    ["trace logo to SVG", "images", "Make a single-colour mark"],
    ["website favicon", "images", "Make icons in Launch Kit"],
    ["animated PNG", "images", "Use still"],
    ["extract APNG frame", "images", "drops the animation"],
    ["profile card for Launch Kit", "images", "Open saved card"],
    ["strip EXIF", "images", "Strip metadata and verify"],
    ["pixel effect for Phaser", "images", "effect.json"],
    ["sprite atlas", "images", "Phaser JSON"],
    ["make a contact sheet", "images", "contact sheet"],
    ["batch convert photos to WebP zip", "images", "Download ZIP"],
    ["extract wav from mp4", "video-clip", "Save clip WAV"],
    ["extract soundtrack", "video-clip", "Open in Audio Trim"],
    ["mix music", "add-music", "Original video sound to 0%"],
    ["video contact sheet", "video-clip", "Save contact sheet PNG"],
    ["SRT", "video-clip", "WebVTT"],
    ["LRC lyrics", "video-clip", "timed LRC lyrics"],
    ["edit WebVTT speakers", "video-clip", "speaker names"],
    ["grab original video still", "video-clip", "Save original frame PNG"],
    ["save a frame from MP4", "video-clip", "Capture paused frame"],
    ["album sleeve from a WAV", "audio-trim", "Select 10 seconds"],
    ["loop a song selection", "audio-trim", "Set start here"],
    ["fade out mp3", "audio-trim", "Make WAV"],
    ["remove low rumble", "audio-trim", "Low cut"],
    ["mix background music with video", "add-music", "preview the mix"],
    ["How do I compare two WAV files?", "audio-compare", "shorter file"]
  ]) {
    const body = await (await get(env, "/.well-known/search?" + new URLSearchParams({ q }))).text();
    assert.ok(body.includes(steps), q);
    assert.ok(body.includes("Source: " + base + "/tools/" + path), q);
  }
  for (const q of ["EXIF sprite", "WebVTT rumble", "poster speaker", "SRT password", "files"]) {
    const body = await (await get(env, "/.well-known/search?" + new URLSearchParams({ q }))).text();
    assert.match(body, /No matching public tool/);
  }
});

test("home and help reuse public task instructions and only link to browser tools", async () => {
  const { env } = await setup();
  env.WOODHOUSE_SHARE = "true";
  const agent = await (await get(env, "/.well-known/search?q=logo+watermark")).text();
  const steps = agent.split("\n\n")[2];
  assert.match(steps, /Choose a still PNG/);
  for (const path of ["/", "/help"]) {
    const page = await (await get(env, path)).text();
    const finder = page.split('id="task-finder"')[1].split('<script')[0];
    assert.ok(finder.includes(steps));
    const trim = [...finder.matchAll(/<details data-terms="([^"]+)">\s*<summary>([^<]+)/g)]
      .filter(([,words]) => words.split(" ").some(word => word.startsWith("trim")))
      .map(([, , title]) => title);
    assert.deepEqual(trim.slice(0, 2), ["Trim audio", "Trim a video"]);
    assert(!trim.some(name => /album sleeve/.test(name)));
    assert.match(finder, /href="\/tools\/audio-trim#album"/);
    assert.match(finder, /href="\/tools\/images#image-watermark"/);
    assert.doesNotMatch(finder, /<form|<img|href="(?!\/tools\/)/);
    assert.ok(finder.split("<summary>").length >= 23);
  }
});
