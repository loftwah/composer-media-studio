// MIT. Focused checks for the public next-step contract and media-aware reuse:
// optional HTTPS destinations, stored still relationships and share metadata.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { helpPage, publicPage } from "../src/lib/ui.mjs";
import { escapeHtml } from "../src/lib/util.mjs";
import {
  extensionForMime,
  createStillResolver,
  publicDestination,
  reuseStillFor,
  sharingDestinations,
} from "../src/lib/sharing.ts";

const origin = "https://media.loftwah.com";
const slug = "JYCl_dWcb2yqya6h";

function still(overrides = {}) {
  return {
    id: "asset_still",
    kind: "image",
    mime: "image/jpeg",
    title: "The wheel, late light",
    deleted_at: null,
    ...overrides,
  };
}

function video(overrides = {}) {
  return {
    id: "asset_video",
    kind: "video",
    mime: "video/mp4",
    title: "The wheel, in motion",
    parentAssetId: null,
    generationId: null,
    ...overrides,
  };
}

function published(overrides = {}) {
  return publicPage({
    title: "The wheel, <late> light",
    description: "A paper-cut editorial still.",
    kind: "image",
    mime: "image/jpeg",
    width: 1024,
    height: 1280,
    durationMs: null,
    bytes: 700_000,
    media: `/p/${slug}/media`,
    download: `/p/${slug}/download`,
    poster: null,
    origin,
    slug,
    ...overrides,
  });
}

test("public descriptions link safe explicit web URLs while escaping authored text", () => {
  const description = 'Credit <img src=x onerror=alert(1)> (https://example.test/a_(b)?x=1&y=2). Also http://example.test/path! javascript:https://evil.test and https://user:pass@example.test/';
  const html = published({ description });
  const lede = html.match(/<p class="lede">(.*?)<\/p>/s)[1];
  assert.match(lede, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(lede, /\(<a href="https:\/\/example\.test\/a_\(b\)\?x=1&amp;y=2">https:\/\/example\.test\/a_\(b\)\?x=1&amp;y=2<\/a>\)\./);
  assert.match(lede, /<a href="http:\/\/example\.test\/path">http:\/\/example\.test\/path<\/a>!/);
  assert.match(lede, /javascript:https:\/\/evil\.test/);
  assert.doesNotMatch(lede, /href="(?:javascript:|https:\/\/(?:evil|user:pass))/);
  assert.match(lede, /https:\/\/user:pass@example\.test\//);
});

test("public video reserves its known frame without applying it to audio or unknown dimensions", () => {
  const video = published({ kind: "video", mime: "video/mp4", width: 768, height: 1344 });
  assert.match(video, /class="media media-video" style="width:min\(100%,[\d.]+vh\)"/);
  assert.match(video, /<video controls playsinline preload="metadata" width="768" height="1344" style="aspect-ratio:auto 768 \/ 1344"/);
  const unknown = published({ kind: "video", mime: "video/mp4", width: null, height: null });
  assert.match(unknown, /class="media media-video">/);
  assert.doesNotMatch(unknown, /aspect-ratio:auto/);
  const audio = published({ kind: "audio", mime: "audio/mpeg" });
  assert.match(audio, /<div class="media">/);
  assert.doesNotMatch(audio, /media-video|aspect-ratio:auto/);
});

test("only a published video exposes a local moment-copy control", () => {
  const html = published({ kind: "video", mime: "video/mp4" });
  assert.match(html, /<button [^>]+ data-copy-moment hidden>Copy moment link<\/button>/);
  assert.match(html, /role="status" data-moment-status hidden/);
  assert.doesNotMatch(published(), /data-copy-moment|data-moment-status/);
  assert.doesNotMatch(published({ kind: "audio", mime: "audio/mpeg" }), /data-copy-moment|data-moment-status/);
});

test("public work detail starts with the shared skip link and focuses the existing main", () => {
  const html = published();
  assert.match(html, /<body>\s*<a class="skip" href="#main">Skip to content<\/a>\s*<header class="site-header public-piece-header">/);
  assert.ok(html.includes('<main class="public-page" id="main" data-public-piece tabindex="-1">'), "the skip target is the existing main and natively focusable");
});

test("public work detail exposes a keyboard-reachable Copy link bound to the canonical URL with an honest fallback", () => {
  const canonical = `${origin}/p/${slug}`;
  const html = published();
  assert.ok(html.includes('<button type="button" class="button secondary" data-copy-link'), "Copy link is a native, focusable button");
  assert.ok(html.includes(`data-copy-url="${canonical}"`), "Copy link carries the canonical URL");
  assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`), "the copied value is the canonical URL");
  assert.ok(html.includes(`<meta property="og:url" content="${canonical}">`), "og:url matches the copied value");
  assert.ok(html.includes('role="status" data-copy-status></span>'), "status region exists before an announcement");
  assert.ok(html.includes(`aria-label="Link to this page" value="${canonical}" data-copy-field hidden`), "manual-copy field holds the canonical URL");
  assert.ok(html.includes('src="/public-piece.js" defer'), "the local, no-network handler is loaded");
  assert.doesNotMatch(html, /onclick=|navigator\./, "no inline scripting or network calls in the page");
});

function postField(html) {
  const match = html.match(/<textarea[^>]*data-post-field[^>]*>([\s\S]*?)<\/textarea>/);
  assert.ok(match, "the post-text manual-copy field exists");
  return match[1];
}

// Single pass, mirroring escapeHtml's five entities so double-encoded text is
// never decoded twice.
function htmlDecode(value) {
  return value.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ({
    "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'",
  })[entity]);
}

const POST_TEXT_PREFIX = "data:text/plain;charset=utf-8,";

function downloadedPostText(html) {
  const match = html.match(/<a href="(data:text\/plain;charset=utf-8,[^"]*)" download="([^"]+)">Download post text \(TXT\)<\/a>/);
  assert.ok(match, "Download post text (TXT) is a native, JS-off download anchor in the existing action row");
  assert.equal(match[2], `${slug}-post-text.txt`);
  return decodeURIComponent(htmlDecode(match[1]).slice(POST_TEXT_PREFIX.length));
}

test("public work detail copies a plain-text handoff of only already public fields", () => {
  const canonical = `${origin}/p/${slug}`;
  const html = published();
  assert.ok(html.includes('<button type="button" class="button secondary" data-copy-post hidden>Copy post text</button>'), "Copy post text is a native, focusable button revealed by local script");
  assert.equal(
    postField(html),
    escapeHtml(`The wheel, <late> light\n\nA paper-cut editorial still.\n\n${canonical}`),
    "the handoff is exactly the public title, caption and canonical URL",
  );
  const text = postField(html);
  for (const privateToken of [`/p/${slug}/media`, `/p/${slug}/download`, "back=", "project", "prompt"]) {
    assert.doesNotMatch(text, new RegExp(privateToken), `no ${privateToken} in the handoff`);
  }
  assert.ok(html.includes('role="status" data-copy-status></span>'), "the shared status region announces the result");
});

test("public work detail offers a JS-off TXT download of the exact post text bytes", () => {
  const html = published();
  const canonical = `${origin}/p/${slug}`;
  assert.equal(
    downloadedPostText(html),
    htmlDecode(postField(html)),
    "the saved TXT is byte-for-byte the same post text the copy button exposes",
  );
  assert.equal(downloadedPostText(html), `The wheel, <late> light\n\nA paper-cut editorial still.\n\n${canonical}`);
});

test("post text download keeps exact bytes with credits, escaping and a clean canonical URL", () => {
  const publicSource = "https://woodhouse.loftwah.com/api/v1/assets/example";
  const html = published({
    title: 'A "quoted" & <tagged> post',
    description: "A caption with 'apostrophe' & a\nnewline.",
    attribution: [
      { credit: "Woodhouse source", sourceUrl: publicSource, reuse: "unconfirmed" },
      { credit: "Hidden source", sourceUrl: "https://example.test/private" },
    ],
    galleryBack: "/gallery?q=paper&kind=video&page=2#gallery-results",
  });
  const text = downloadedPostText(html);
  assert.equal(text, htmlDecode(postField(html)), "download and copy still share one byte-exact text");
  assert.ok(text.includes('A "quoted" & <tagged> post'), "HTML-significant characters survive the data URL");
  assert.ok(text.includes("A caption with 'apostrophe' & a\nnewline."), "apostrophes and newlines survive HTML and URI escaping");
  assert.ok(text.includes(`Woodhouse source · ${publicSource} · Reuse status unconfirmed`));
  assert.doesNotMatch(text, /Hidden source|example\.test|\?|back=|q=paper|gallery-results/);
  assert.ok(text.endsWith(`${origin}/p/${slug}`), "the canonical URL stays free of gallery filter state");
});

test("post text preserves publicly rendered attribution and its reuse status", () => {
  const publicSource = "https://woodhouse.loftwah.com/api/v1/assets/example";
  const html = published({
    attribution: [
      { credit: "Woodhouse source", sourceUrl: publicSource, reuse: "unconfirmed" },
      { credit: "Hidden source", sourceUrl: "https://example.test/private" },
    ],
  });
  const text = postField(html);
  assert.match(text, /A paper-cut editorial still/);
  assert.ok(text.includes(`Woodhouse source · ${publicSource} · Reuse status unconfirmed`));
  assert.doesNotMatch(text, /Hidden source|example\.test/);
});

test("post text keeps the canonical URL free of incoming gallery filter state", () => {
  const html = published({ galleryBack: "/gallery?q=paper&kind=video&page=2#gallery-results" });
  const text = postField(html);
  assert.ok(text.includes(`${origin}/p/${slug}`));
  assert.doesNotMatch(text, /\?|back=|q=paper|kind=video|page=2|gallery-results/);
});

test("the local handler copies post text and falls back to an honest manual copy", () => {
  const source = readFileSync(new URL("../public/public-piece.js", import.meta.url), "utf8");
  assert.match(source, /\[data-copy-post\]/);
  assert.match(source, /\[data-post-field\]/);
  assert.match(source, /copyText\(postField\.value, postField, "Post text copied\.", "Copy the selected post text\."\)/);
  assert.match(source, /field\.select\(\)/);
  assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|navigator\.share|\/api\//, "no network, share sheet or app write");
});

test("unlisted work keeps noindex while its Copy link still uses the canonical URL", () => {
  const canonical = `${origin}/p/${slug}`;
  const unlisted = published({ listed: false });
  assert.match(unlisted, /<meta name="robots" content="noindex">/);
  assert.ok(unlisted.includes(`data-copy-url="${canonical}"`));
  const listed = published({ listed: true });
  assert.doesNotMatch(listed, /<meta name="robots" content="noindex">/);
  assert.ok(listed.includes(`data-copy-url="${canonical}"`));
});

test("public destinations accept plain HTTPS links and fail closed", () => {
  assert.equal(
    publicDestination("https://composer.loftwah.com/init?start=media-studio"),
    "https://composer.loftwah.com/init?start=media-studio",
  );
  assert.equal(publicDestination(" https://example.com/example "), "https://example.com/example");
  assert.equal(publicDestination("http://example.com/"), null);
  assert.equal(publicDestination("javascript:alert(1)"), null);
  assert.equal(publicDestination("data:text/html,<h1>x</h1>"), null);
  assert.equal(publicDestination("https://owner:secret@example.com/"), null);
  assert.equal(publicDestination("https://example.com/has space"), null);
  assert.equal(publicDestination(""), null);
  assert.equal(publicDestination(undefined), null);
  assert.equal(publicDestination(`https://example.com/${"a".repeat(2048)}`), null);
});

test("installation destinations are optional and invalid values are ignored", () => {
  assert.deepEqual(sharingDestinations({}), {
    buildUrl: null,
    storyUrl: null,
    launchKitUrl: null,
  });
  assert.deepEqual(
    sharingDestinations({
      PUBLIC_BUILD_URL: "https://composer.loftwah.com/init?start=media-studio",
      PUBLIC_STORY_URL: "http://composer.loftwah.com/media-studio",
      LAUNCH_KIT_URL: "https://composer-launch-kit.loftwah.workers.dev/",
    }),
    {
      buildUrl: "https://composer.loftwah.com/init?start=media-studio",
      storyUrl: null,
      launchKitUrl: "https://composer-launch-kit.loftwah.workers.dev/",
    },
  );
});

test("a still reuses itself only when it is an importable, live still", () => {
  const asset = still();
  assert.equal(
    reuseStillFor({ asset, assets: [asset] })?.id,
    asset.id,
  );
  assert.equal(reuseStillFor({ asset, assets: [] }), null);
  assert.equal(
    reuseStillFor({ asset: still({ deleted_at: 123 }), assets: [still({ deleted_at: 123 })] }),
    null,
  );
  assert.equal(
    reuseStillFor({ asset: still({ mime: "image/gif" }), assets: [still({ mime: "image/gif" })] }),
    null,
  );
  assert.equal(reuseStillFor({ asset: still({ kind: "video" }), assets: [still({ kind: "video" })] }), null);
});

test("video reuse resolves stored parent, generation reference and published poster in order", () => {
  const parent = still({ id: "asset_parent", title: "Source still" });
  const later = still({ id: "asset_later", title: "Other still" });
  const clip = video({ parentAssetId: parent.id });

  assert.equal(
    reuseStillFor({
      asset: clip,
      assets: [clip, parent, later],
      publications: [{ assetId: clip.id, posterAssetId: later.id }],
    })?.id,
    parent.id,
  );

  const generated = video({
    id: "asset_generated",
    generationId: "gen_1",
  });
  assert.equal(
    reuseStillFor({
      asset: generated,
      assets: [generated, later],
      generations: [{ id: "gen_1", referenceAssetId: later.id }],
    })?.id,
    later.id,
  );

  const publishedClip = video({ id: "asset_published" });
  assert.equal(
    reuseStillFor({
      asset: publishedClip,
      assets: [publishedClip, parent],
      publications: [{ assetId: publishedClip.id, posterAssetId: parent.id }],
    })?.id,
    parent.id,
  );
});

test("video reuse falls through missing, deleted, wrong-kind and cross-project candidates", () => {
  const importable = still({ id: "asset_ok" });
  const deleted = still({ id: "asset_deleted", deleted_at: 123 });
  const wrongKind = video({ id: "asset_wrong" });
  const unsupported = still({ id: "asset_gif", mime: "image/gif" });
  const otherProject = still({ id: "asset_elsewhere" });
  const clip = video({ parentAssetId: "asset_missing" });

  assert.equal(
    reuseStillFor({
      asset: clip,
      assets: [clip, importable, deleted, wrongKind, unsupported],
      publications: [{ assetId: clip.id, posterAssetId: importable.id }],
    })?.id,
    importable.id,
  );
  assert.equal(
    reuseStillFor({
      asset: video({ parentAssetId: otherProject.id }),
      assets: [importable],
    }),
    null,
  );
  assert.equal(
    reuseStillFor({
      asset: video({ id: "asset_other_pub" }),
      assets: [importable],
      publications: [{ assetId: "asset_a_different_video", posterAssetId: otherProject.id }],
    }),
    null,
  );
  assert.equal(
    reuseStillFor({
      asset: video({ parentAssetId: wrongKind.id }),
      assets: [wrongKind, unsupported, deleted],
    }),
    null,
  );
});

test("a published still gives a signed-out visitor the build journey", () => {
  const html = published({
    buildUrl: "https://composer.loftwah.com/init?start=media-studio&ref=public",
    storyUrl: "https://composer.loftwah.com/media-studio",
  });
  assert.match(html, />Build your own Media Studio<\/a>/);
  assert.match(html, /href="https:\/\/composer\.loftwah\.com\/init\?start=media-studio&amp;ref=public"/);
  assert.match(html, />Read how this was made<\/a>/);
  assert.match(html, /href="https:\/\/composer\.loftwah\.com\/media-studio"/);
  assert.match(html, /href="https:\/\/media\.loftwah\.com\/studio">Owner sign-in<\/a>/);
  assert.match(html, /href="https:\/\/media\.loftwah\.com\/gallery" data-gallery-back="\/gallery">← Back to gallery<\/a>/);
  assert.doesNotMatch(html, /visit the studio/);
  assert.match(html, /<script src="\/theme\.js" defer><\/script>/);
  assert.match(html, /<script src="\/public-piece\.js" defer><\/script>/);
  assert.doesNotMatch(html, /<script(?! src="\/(?:theme|public-piece)\.js" defer><\/script>)/);
  assert.match(html, /class="quiet theme-toggle"[^>]* hidden>/);
  assert.match(html, /Download image/);
});

test("an installation without destinations still has a useful page and no dead end", () => {
  const html = published();
  assert.doesNotMatch(html, /Build your own Media Studio/);
  assert.doesNotMatch(html, /Read how this was made/);
  assert.match(html, /href="https:\/\/media\.loftwah\.com\/studio">Owner sign-in<\/a>/);
  assert.match(html, /Download image/);
});

test("share metadata names the poster and never uses video frame dimensions for it", () => {
  const html = published({
    kind: "video",
    mime: "video/mp4",
    width: 1080,
    height: 1920,
    durationMs: 5000,
    poster: `/p/${slug}/poster`,
    posterMime: "image/jpeg",
    posterWidth: 768,
    posterHeight: 960,
  });
  assert.match(html, /property="og:image" content="https:\/\/media\.loftwah\.com\/p\/JYCl_dWcb2yqya6h\/poster"/);
  assert.match(html, /property="og:image:type" content="image\/jpeg"/);
  assert.match(html, /property="og:image:width" content="768"/);
  assert.match(html, /property="og:image:height" content="960"/);
  assert.match(html, /property="og:image:alt" content="The wheel, &lt;late&gt; light"/);
  assert.match(html, /name="twitter:title" content="The wheel, &lt;late&gt; light"/);
  assert.match(html, /name="twitter:image" content="https:\/\/media\.loftwah\.com\/p\/JYCl_dWcb2yqya6h\/poster"/);
  assert.match(html, /name="twitter:image:alt" content="The wheel, &lt;late&gt; light"/);
  assert.match(html, /property="og:video" content="https:\/\/media\.loftwah\.com\/p\/JYCl_dWcb2yqya6h\/media"/);
  assert.match(html, /property="video:duration" content="5"/);
  assert.doesNotMatch(html, /artwork-to-motion-poster|20261125-og1/, "the discovery case-study image never replaces published-piece metadata");
});

test("a video without a poster has explicit text-only share metadata", () => {
  const html = published({
    kind: "video",
    mime: "video/mp4",
    width: 768,
    height: 960,
    poster: null,
  });
  assert.doesNotMatch(html, /property="og:image"/);
  assert.doesNotMatch(html, /name="twitter:image"/);
  assert.match(html, /name="twitter:card" content="summary"/);
  assert.match(html, /name="twitter:title"/);
  assert.match(html, /name="twitter:description"/);
});

test("a published film with its own poster offers a native download of the exact displayed poster", () => {
  const html = published({
    kind: "video",
    mime: "video/mp4",
    width: 1080,
    height: 1920,
    durationMs: 5000,
    poster: `/p/${slug}/poster`,
    posterMime: "image/jpeg",
    posterWidth: 768,
    posterHeight: 960,
  });
  assert.ok(html.includes(`<a href="/p/${slug}/poster" download>Download poster</a>`), "the compact action is a native download of the same public poster the page shares");
  assert.ok(html.includes(`property="og:image" content="${origin}/p/${slug}/poster"`));
  assert.match(html, /Download video<\/a>/, "the existing video download stays");
  assert.match(html, /data-copy-link/);
  assert.match(html, /data-copy-post/);
  assert.doesNotMatch(html, /onclick=|navigator\./, "no inline scripting or new network action");
});

test("a film whose displayed poster is its stored thumb downloads that thumb, not a generated still", () => {
  const html = published({
    kind: "video",
    mime: "video/mp4",
    videoPoster: `/p/${slug}/thumb`,
    poster: `/p/${slug}/thumb`,
    posterMime: "image/webp",
  });
  assert.ok(html.includes(`<a href="/p/${slug}/thumb" download>Download poster</a>`));
  assert.doesNotMatch(html, /href="\/p\/[^"]*\/poster" download>Download poster/);
  assert.match(html, new RegExp(`poster="/p/${slug}/thumb"`));
});

test("no poster download is offered where the work has no own displayed poster", () => {
  const film = published({ kind: "video", mime: "video/mp4", poster: null });
  const still = published();
  const audio = published({ kind: "audio", mime: "audio/mpeg" });
  for (const [name, html] of [["film without a poster", film], ["still", still], ["audio", audio]]) {
    assert.doesNotMatch(html, /Download poster/, `${name} has no poster download`);
  }
  assert.match(film, /Download video<\/a>/);
  assert.match(still, /Download image<\/a>/);
  assert.match(audio, /Download audio<\/a>/);
});

test("Launch Kit download filenames match the supported still MIME", () => {
  assert.equal(extensionForMime("image/jpeg"), "jpg");
  assert.equal(extensionForMime("image/png"), "png");
  assert.equal(extensionForMime("image/webp"), "webp");
  assert.equal(extensionForMime("video/mp4"), "bin");
});


test("publication guidance acknowledges public source credits", () => {
  const page = published({ attribution: [{ credit: "Example artist", sourceUrl: "https://woodhouse.loftwah.com/api/v1/assets/example", reuse: "unconfirmed" }] });
  assert.match(page, /Example artist/);
  assert.match(page, /Public source and provenance/);
  assert.match(helpPage(), /eligible public source credits and links/);
});

test("project still lookups preserve relationship priority and stay inside one library", () => {
  const assets = ["parent", "reference", "fallback", "poster"].map(id => still({ id }));
  assets.push(still({ id: "removed", deleted_at: 1 }));
  const video = { id: "clip", kind: "video", mime: "video/mp4" };
  const generations = [
    { id: "first", outputAssetId: "clip", referenceAssetId: "poster" },
    { id: "second", assetId: "clip", referenceAssetId: "fallback" },
    { id: "third", assetId: "clip", referenceAssetId: "parent" },
    { id: "direct", referenceAssetId: "reference" },
    { id: "direct", referenceAssetId: "poster" },
    { id: "missing", referenceAssetId: "removed" },
  ];
  const publications = [
    { asset_id: "clip", poster_asset_id: "removed" },
    { assetId: "clip", posterAssetId: "poster" },
    { asset_id: "clip", poster_asset_id: "parent" },
  ];
  const lookup = createStillResolver({ assets, generations, publications });
  assert.equal(lookup({ ...video, generation_id: "direct", parent_asset_id: "parent" })?.id, "parent");
  assert.equal(lookup({ ...video, generation_id: "direct", generationId: "second" })?.id, "reference");
  assert.equal(lookup(video)?.id, "fallback");
  assert.equal(lookup({ ...video, generationId: "missing" })?.id, "poster");
  assert.equal(lookup(assets[4]), null);
  assert.equal(createStillResolver({ assets: [], generations, publications })(video), null);
  assert.equal(createStillResolver({ assets: [still({ id: "unrelated" })], generations, publications })(video), null);
});

test("resolving more clips does not rescan the library", () => {
  let reads = 0;
  const image = { ...still(), get mime() { reads++; return "image/png"; } };
  const lookup = createStillResolver({ assets: [image] });
  for (let i = 0; i < 100; i++) {
    const clip = { id: String(i), kind: "video", mime: "video/mp4", parentAssetId: image.id };
    assert.equal(lookup(clip), image);
  }
  assert.equal(reads, 1);
});
