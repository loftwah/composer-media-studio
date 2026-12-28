import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicGallery } from '../src/lib/ui.mjs';

test('public film cards make playback discoverable while preserving credit and publication links', () => {
  const html = publicGallery({ home: true, items: [
    { slug: 'film_one', kind: 'video', title: 'A film', description: 'Artwork credit', poster_asset_id: 'poster' },
    { slug: 'image_one', kind: 'image', title: 'A still' },
  ] });
  assert.match(html, /href="\/p\/film_one"/);
  assert.match(html, /src="\/p\/film_one\/poster"/);
  assert.match(html, /Watch film →/);
  assert.match(html, /Artwork credit/);
  assert.match(html, /href="\/p\/image_one"/);
  assert.match(html, /View image →/);
  assert.match(publicGallery({items:[{slug:"sound",kind:"audio",title:"A sound"}]}), /Listen →/);
});

test('gallery cards shorten source URLs while the published detail retains the full authored text', async () => {
  const { publicPage } = await import('../src/lib/ui.mjs');
  const description = 'A six-second study. Source: https://woodhouse.example/api/assets/new-074. Original by Woodhouse.';
  const card = publicGallery({items:[{slug:'film_source',kind:'video',title:'LDraw motion',description}]});
  assert.match(card, /Source: see the work page\. Original by Woodhouse\./);
  assert.doesNotMatch(card, /https:\/\/woodhouse\.example\/api\/assets\/new-074/);
  assert.match(card, /href="\/p\/film_source"/);
  const detail = publicPage({origin:'https://studio.example',slug:'film_source',title:'LDraw motion',description,kind:'video',mime:'video/mp4',media:'/film.mp4',download:'/film.mp4'});
  assert.match(detail, /Source: <a href="https:\/\/woodhouse\.example\/api\/assets\/new-074">https:\/\/woodhouse\.example\/api\/assets\/new-074<\/a>\. Original by Woodhouse\./);
});


test('public home offers configured next steps while standalone installations omit them', () => {
  const { buildUrl, storyUrl } = { buildUrl: 'https://composer.example/init', storyUrl: 'https://composer.example/story' };
  const connected = publicGallery({home: true, buildUrl, storyUrl});
  assert.match(connected, /href="https:\/\/composer\.example\/init">Build your own studio/);
  assert.match(connected, /href="https:\/\/composer\.example\/story">Read the story/);
  const standalone = publicGallery({home: true});
  assert.doesNotMatch(standalone, /Build your own studio|Read the story/);
});

test('public home links free Image Tools once without changing Owner sign-in or the catalogue', () => {
  const home = publicGallery({home: true});
  assert.match(home, /href="\/tools\/images"><strong>Edit an image<\/strong>/);
  assert.equal((home.match(/href="\/tools\/images"/g) ?? []).length, 1);
  assert.match(home, /class="button secondary" href="\/studio">Open Studio/);
  assert.doesNotMatch(publicGallery({}), /href="\/tools\/images"/);
});

test('home highlights an existing published preview without changing the gallery', () => {
  const items = [ { slug: 'still', kind: 'image', title: 'Still' }, { slug: 'film', kind: 'video', title: 'A <film>', poster_asset_id: 'poster' } ];
  const home = publicGallery({home:true, items});
  assert.match(home, /class="gallery-hero-art" href="\/p\/film"/);
  assert.match(home, /A &lt;film&gt;/);
  assert.match(home, /class="gallery-card" href="\/p\/still"/);
  assert.doesNotMatch(publicGallery({items}), /gallery-hero-art/);
  assert.doesNotMatch(publicGallery({home:true,items:[{slug:'audio',kind:'audio',title:'Sound'}]}), /gallery-hero-art/);
});

test('the hero asks for its bytes first while every gallery card stays lazy', () => {
  const items = [ { slug: 'film', kind: 'video', title: 'Film', poster_asset_id: 'poster' }, { slug: 'still', kind: 'image', title: 'Still' } ];
  const home = publicGallery({ home: true, items });
  assert.match(home, /class="gallery-hero-art"[^>]*><img src="\/p\/film\/poster" alt="" decoding="async" fetchpriority="high"/);
  const images = home.match(/<img src="\/p\/[^"]+" alt="" [^>]*>/g) ?? [];
  const gridCards = images.slice(1);
  assert.ok(gridCards.length >= 2, images.join('\n'));
  assert.ok(gridCards.every((tag) => /loading="lazy"/.test(tag) && !/fetchpriority="high"/.test(tag)), gridCards.join('\n'));
  assert.doesNotMatch(publicGallery({ items }), /fetchpriority="high"/);
});

test("the hosted home leads with the Studio film and retains the listed feature", () => {
  const items = [{ slug: "prints", kind: "video", title: "Pick the Original", poster_asset_id: "poster" }];
  const html = publicGallery({ home: true, woodhouseShare: true, items });
  assert.match(html, /class="gallery-hero-art" href="https:\/\/composer\.loftwah\.com\/media-studio\/films#studio-showcase-films"/);
  assert.match(html, /src="\/films\/artwork-to-motion-poster\.webp" width="1280" height="720"/);
  assert.match(html, /class="studio-showcase-feature" href="\/p\/prints">Pick the Original/);
  assert.match(html, /class="gallery-card" href="\/p\/prints"/);
  assert.doesNotMatch(publicGallery({ home: true, woodhouseShare: true }), /class="studio-showcase-feature"/);
  assert.doesNotMatch(publicGallery({ home: true, items }), /artwork-to-motion-poster/);
});

test("only the signed-out home loads the private Studio link entry", () => {
  assert.match(publicGallery({ home: true }), /<script type="module" src="\/studio-entry\.js"><\/script>/);
  assert.doesNotMatch(publicGallery({}), /studio-entry\.js/);
});

test("only the catalogue results opt into keyboard return focus", () => {
  const items = [{ slug: "abyssjaw", kind: "image", title: "Abyssjaw" }];
  const catalogue = publicGallery({ items });
  assert.match(catalogue, /<ul class="gallery-grid" data-gallery-cards>/);
  assert.ok(catalogue.includes('<script src="/gallery-focus.js" defer></script>'), "the focus handler is local and deferred");
  assert.doesNotMatch(publicGallery({ home: true, items }), /data-gallery-cards|gallery-focus\.js/);
  assert.doesNotMatch(publicGallery({ items: [] }), /data-gallery-cards|gallery-focus\.js/);
});

test("the gallery leads with a curated film and keeps its full browse path", () => {
  const html = publicGallery({
    items: [{ slug: "image", kind: "image", title: "An image" }],
    featured: [{ slug: "film", title: "A finished film", hasPoster: true }],
    woodhouseShare: true,
  });
  assert.match(html, /href="\/gallery" aria-current="page">Gallery/);
  assert.match(html, /href="https:\/\/composer\.loftwah\.com\/share">Source artwork/);
  assert.match(html, /class="gallery-hero-art" href="\/p\/film"/);
  assert.match(html, /Watch film →/);
  assert.ok(html.indexOf("A finished film") < html.indexOf("An image"));
  assert.match(html, /id="gallery-results"/);
});

test("discovery pages declare their canonical URL and versioned editing card", () => {
  const origin = "https://independent.example";
  const image = `${origin}/media-studio-next-cut-20261128.png`;
  for (const options of [{ home: true }, {}]) {
    const html = publicGallery({ ...options, origin });
    const canonical = `${origin}${options.home ? "/" : "/gallery"}`;
    assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`));
    assert.ok(html.includes(`<meta property="og:url" content="${canonical}">`));
    assert.ok(html.includes(`<meta property="og:image" content="${image}">`), "absolute and explicit version");
    assert.match(html, /<meta property="og:image:type" content="image\/png">/);
    assert.match(html, /<meta property="og:image:width" content="1200">/);
    assert.match(html, /<meta property="og:image:height" content="630">/);
    assert.match(html, /<meta property="og:image:alt" content="[^"]*Make the next cut[^"]*">/);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
    assert.ok(html.includes(`<meta name="twitter:image" content="${image}">`));
    assert.match(html, /<meta name="twitter:image:alt" content="[^"]*Make the next cut[^"]*">/);
    assert.doesNotMatch(html, /screenshot|media\.loftwah\.com/i, "honest alt, no hard-coded owner origin");
  }
  const bare = publicGallery({ home: true });
  assert.match(bare, /<meta name="twitter:card" content="summary">/);
  assert.doesNotMatch(bare, /og:image|twitter:image|og:url|rel="canonical"/);
  const filtered = publicGallery({ origin, query: "clip", page: 2 });
  assert.doesNotMatch(filtered, /og:url|rel="canonical"/);
});

test('catalogue puts results first and exposes filters for refinement or recovery', () => {
  const items = [{slug: 'night', kind: 'image', title: 'Night'}];
  assert.match(publicGallery({items}), /<details class="gallery-filters"><summary>Search and filter<\/summary><form/);
  for (const options of [{items, query:'night'}, {items, order:'oldest'}, {items:[]}]) {
    assert.match(publicGallery(options), /<details class="gallery-filters" open>/);
  }
  assert.doesNotMatch(publicGallery({items, home:true}), /gallery-filters/);
});

test('the portfolio home offers local editing examples without preloading media or changing standalone galleries', () => {
  const home = publicGallery({home:true,woodhouseShare:true});
  for (const url of ['/tools/images#pixel-effects','/tools/video-clip#frames','/tools/video-clip#script','/tools/audio-trim#example=after-hours']) {
    assert.ok(home.includes(`href="${url}"`));
    assert.ok(!publicGallery({home:true}).includes(url));
    assert.ok(!publicGallery({woodhouseShare:true}).includes(url));
  }
  assert.doesNotMatch(home, /<video|<audio/);
});

test("comparison is scoped to valid image rows in one public result page", () => {
  const items = [{slug:"a",title:"A <title>",kind:"image"}, {slug:"b",title:"B",kind:"image"}];
  assert.doesNotMatch(publicGallery({home:true,items}), /id="art-compare"/);
  assert.doesNotMatch(publicGallery({items:[items[0],{...items[1],kind:"video"}]}), /id="art-compare"/);
  const panel = publicGallery({items:[...items,{slug:"../other",title:"hidden",kind:"image"}]}).split('id="art-compare"')[1].split("</details>")[0];
  assert.match(panel,/A &lt;title&gt;/);
  assert.doesNotMatch(panel,/other|<title>/);
});

test("public entry separates all five local tools from one private Studio link", async () => {
  const home = publicGallery({ home: true });
  assert.equal(home.match(/href="\/studio"/g)?.length, 1);
  const tools = await import("../src/lib/public-tool-pages.ts");
  for (const [path, render] of [
    ["images", tools.imagesPage], ["video-clip", tools.videoClipPage],
    ["add-music", tools.addMusicPage], ["audio-trim", tools.audioTrimPage],
    ["audio-compare", tools.audioComparePage],
  ]) {
    assert.ok(home.includes(`href="/tools/${path}"`));
    const shell = render();
    assert.match(shell, /<noscript><p>JavaScript is required/);
    assert.doesNotMatch(shell.replace(/<noscript>.*?<\/noscript>/g, ""), /JavaScript is required/);
    assert.match(shell, /role="status".*Opening on this device/);
  }
});
