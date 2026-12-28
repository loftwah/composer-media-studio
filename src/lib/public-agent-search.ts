// MIT. Discover permanent public guides or search the current public gallery.
import { galleryDescription } from "./gallery-cards.ts";
import { searchListedPublications, type PublicCatalogueEnv } from "./public-catalogue.ts";
import { escapeHtml } from "./util.mjs";

export const agentSearchPath = "/.well-known/search";
const maxBodyBytes = 1024;
const maxQueryLength = 240;
const instructions = "Search Media Studio’s public tools and guides with a few topic keywords. Results include Markdown excerpts and source links. Use scope=works for listed gallery titles and descriptions.";

const resources = [
  ["Browser tools", [
    ["Image tools", "/tools/images", "Crop, resize and export image formats and social kits.", "photo pictures png jpeg jpg webp dimensions image convert batch metadata strip remove inspect rotate browser local"],
    ["Video clip", "/tools/video-clip", "Trim footage, add captions or save a frame.", "video cut subtitles screenshot still clip browser local frame caption"],
    ["Audio trim", "/tools/audio-trim", "Keep part of a track and export the result.", "audio cut music song mp3 wav browser local"],
    ["Add music to a video", "/tools/add-music", "Add music to video privately on your device.", "song soundtrack background track audio browser local"],
    ["Compare two WAVs", "/tools/audio-compare", "Switch between two local WAVs at the same playhead.", "audio wav a/b listen audition comparison original processed browser"],
  ]],
  ["Guides and published work", [
    ["Help", "/help", "Find supported workflows and their limits.", "getting started workflow documentation how to local browser studio guide"],
    ["Capabilities", "/capabilities.json", "Read the current machine-readable model and adapter manifest.", "ai cloudflare workers inference pricing limits models provider machine json"],
    ["Public gallery", "/gallery", "Browse deliberately published, listed work.", "art film music audio images videos gallery showcase browse discover"],
    ["Public sitemap", "/sitemap.xml", "Find currently eligible published URLs.", "sitemap crawl index public listed pages"],
  ]],
] as const;

export function publicAgentResourceSections(origin: string): string {
  return resources.map(([heading, pages]) =>
    [`## ${heading}`, "", ...pages.map(([title, path, description]) =>
      `- [${title}](${origin}${path}): ${description}`)].join("\n")
  ).join("\n\n");
}

export function publicAgentSearchMeta(origin: string): string {
  return Object.entries({
    instructions,
    endpoint: `${origin}${agentSearchPath}?q={query}`,
    method: "GET",
    documentation: `${origin}/llms.txt`,
  }).map(([key, value]) => `<meta name="agent:${key}" content="${escapeHtml(value)}">`).join("\n");
}

const stopWords = new Set("file files it a an and are can do for from how i in is me my of on or please the to use what where with you your".split(" "));
const terms = (text: string): Set<string> => new Set(
  (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(word => !stopWords.has(word)),
);
const index = resources.flatMap(([, pages]) => pages.map(([title, path, description, keywords]) => ({
  title, path, description, titleWords: terms(title), words: terms(`${title} ${description} ${keywords}`),
})));

// Require every meaningful word to match the same task. Only explicit
// trigger words select a recipe, so "image" keeps the general tool overview.
const tasks = [
  ["/tools/audio-trim", "Trim audio", "", "trim trimmer", "cut song music recording wav mp3 track",
    "Choose a recording, set the start and end, then choose Make WAV. Listen to the cut before you save it."],
  ["/tools/video-clip", "Trim a video", "", "trim trimmer", "cut footage mp4 webm",
    "Choose a video and set the start and end. Check the framing, then choose Make MP4."],
  ["/tools/images", "Cover private details in a screenshot", "#image-cover", "redact redaction hide conceal", "private information sensitive black out photo names address screenshot pdf personal details",
    "Choose Make this image. Open Cover, mosaic or blur an area and choose Solid cover. Draw over the private details, choose Make redacted PNG and check every area. Open PDF from this redacted PNG for a single page in Paperwork. Adding the PNG to the batch keeps the original too."],
  ["/tools/images", "Animate photos as a GIF", "#image-gif", "gif", "animation animate photos pictures create captions delay looping speed reverse bounce",
    "Add 2–8 still images. In Find an image tool choose Animated GIF, then Open tool. Set frame delays and choose a playback order. Reverse plays from the end. Back and forth returns through the middle frames. Choose Make GIF. To include captions, process the batch first and choose Processed images."],
  ["/tools/images", "Add a logo watermark", "#image-watermark", "watermark watermarks", "add logo png photo image batch corner transparent pictures",
    "Add photos. In Find an image tool choose Logo watermark, then Open tool. Choose a still PNG up to 1024 px and 4 MiB. Set the corner, size and opacity. Choose Make this image. For a batch, copy the logo to all images and choose Process all."],
  ["/tools/images", "Make a meme or caption a photo", "#image-lettering", "meme memes label text caption captions", "add photo picture write overlay top bottom",
    "Add a photo. In Find an image tool choose Meme or caption, then Open tool. Enter top or bottom text and choose Meme outline or Dark label. Choose Make this image to see the result."],
  ["/tools/images", "Save a colour palette for LDraw", "#image-palette", "palette colours colors swatches ldraw excalidraw", "extract dominant image photo drawing editable export",
    "Add a photo. In Find an image tool choose Palette for LDraw, then Open tool. Choose Extract palette and Download editable swatches. Save any open LDraw work before opening the .excalidraw file."],
  ["/tools/images", "Prepare a profile card for Launch Kit", "#image-profile", "profile avatar", "portrait photo picture image card crop banner cover",
    "Choose an image and select Make this image. Open Prepare a profile card for Launch Kit, choose a crop and enter a name. Save the artwork and recipe. In Launch Kit profiles choose Open saved card and select both files."],
  ["/tools/images", "Trace a logo as SVG", "#image-mark", "silhouette vector wordmark logo monochrome", "trace export convert png svg single colour color",
    "Choose Make this image. Open Make a single-colour mark. Choose an ink source, adjust the threshold and choose Make mark. Download the mark ZIP for colour, black and white SVG and PNG copies. Use the PNG in Launch Kit. Studio cannot open SVG input."],
  ["/tools/images", "Make app icons in Launch Kit", "#image-icon-kit-heading", "favicon favicons icons icon", "app web website browser site touch",
    "Download your finished image. In Find an image tool choose Icons for Launch Kit, then Open tool. Choose Make icons in Launch Kit and select the saved file there."],
  ["/tools/images", "Keep a still from an animated PNG or WebP", "", "apng animated", "png webp still frame extract save convert",
    "Add the animated PNG or WebP. Choose Use still to keep the default image your browser displays. This drops the animation."],
  ["/tools/images", "Make a PDF from photos", "#pdf", "pdf paperwork", "photo photos jpeg png image images pages scans margins",
    "Add images and open Make a PDF from images. Choose paper size and margins, arrange the pages, then choose Make PDF. Download it and open the file in Paperwork to add text or a signature."],
  ["/tools/images", "Remove GPS and EXIF data", "#image-metadata-heading", "exif gps metadata", "delete erase remove location camera data jpeg jpg lossless",
    "Choose Strip metadata and verify. Check the verification result before you share the new copy."],
  ["/tools/images", "Animate a pixel effect for a game", "#pixel-effects", "pixel effects effect pickup crystal", "game loop animation seeded sprites sprite phaser atlas",
    "Open Make a pixel effect for a game. Choose a crystal, pickup burst or ready check. Change the seed and colour, play the effect and prepare the ZIP. It includes a transparent sheet, Phaser JSON and an editable effect.json recipe."],
  ["/tools/images", "Pack sprites into a Phaser atlas", "", "atlas sprite sprites phaser spritesheet", "game animations sheet pack frames transparency transparent",
    "In Batch, process at least two images as PNGs. Choose Make sprite atlas, then download the atlas PNG and Phaser JSON together."],
  ["/tools/images", "Make a photo contact sheet", "", "contact thumbnails", "sheet grid pictures proof",
    "Process the images in Batch. Arrange the finished images in list order, then choose Make contact sheet and download the PNG."],
  ["/tools/images", "Convert a batch of images to a ZIP", "", "zip batch", "convert photos images multiple jpg jpeg webp",
    "In Batch, choose the output format and process the images. Download ZIP collects the completed files in list order."],
  ["/tools/video-clip", "Extract audio from a video", "", "extract soundtrack wav", "audio sound separate mp4 webm convert music save clip cut",
    "Select up to 60 seconds of video. Choose Extract clip audio, then Save clip WAV or Open in Audio Trim to add fades. You get the original soundtrack even if you mute the MP4."],
  ["/tools/video-clip", "Make a video contact sheet", "", "filmstrip storyboard contact", "video clip sheet timestamps timecode frame frames mp4",
    "Choose a video and set the clip range. Under Video contact sheet choose 4 frames or 8 frames. Select a frame to jump there, or Save contact sheet PNG for a timecoded copy."],
  ["/tools/video-clip", "Time a script as captions", "", "script untimed tap", "text captions subtitle subtitles video timing convert paste sync dialogue speaker speakers lyrics",
    "Choose Try script captions or open your video. Under Turn a script into captions, paste one line per caption. For dialogue, turn on Read [names] as speakers and start each line with a name in brackets. Preview timings shows estimates based on line length. To mark your own, choose Time lines by ear, play the clip and tap Start line as you hear each line. Choose Use my timings and save WebVTT for editable names."],
  ["/tools/video-clip", "Edit subtitles or timed lyrics", "", "srt vtt webvtt lrc lyrics song subtitles captions subtitle speaker speakers", "edit mp4 webm convert import export download save timing utf 16",
    "Open the video, then import or paste SRT or WebVTT captions or timed LRC lyrics. Times refer to the original video. Save WebVTT to keep editable speaker names. Save trimmed lyrics (LRC) applies the timing offset. Save full-source lyrics (LRC) keeps the original times."],
  ["/tools/video-clip", "Save a still from a video", "", "poster frame still screenshot thumbnail", "extract mp4 webm image grab",
    "Choose Save original frame PNG below the source video to pause and download a still without added captions or cropping. For the exported MP4, open Make a poster from this clip, pause the finished video, then choose Capture paused frame and Save poster PNG."],
  ["/tools/audio-trim", "Make an album sleeve from a recording", "#album", "album sleeve cover", "art artwork composer song music sound waveform recording generate create make image",
    "Choose audio and move the playhead. Choose Select 10 seconds, then Make WAV and Save WAV. Open Make an album sleeve in Composer and choose the saved WAV under Add a recording."],
  ["/tools/audio-trim", "Loop a selection before trimming audio", "", "loop playhead waveform", "range selection preview try audio listen cut song music track clip wav mp3",
    "Choose audio. Tap the waveform or use the arrow keys, then choose Set start here. Move the playhead and choose Set end here. Loop selection plays the cut with fades and low cut. Make WAV renders one pass. For clips up to 16 MiB, choose Use this WAV in a video to open Add Music and select your video there."],
  ["/tools/audio-trim", "Fade music in or out", "", "fade fades", "in out mp3 wav clip",
    "Set the start and end, then enter fade lengths in seconds. Make WAV applies the fades. Listen before choosing Save WAV."],
  ["/tools/audio-trim", "Reduce low rumble in audio", "", "low rumble highpass", "filter remove high pass",
    "Select Low cut, then choose Make WAV. Play the finished clip to hear the filtered audio."],
  ["/tools/add-music", "Mix music with a video", "", "mix soundtrack volume background", "mp4 mp3 timing delay",
    "Choose the video and music, set the start time and volumes, then preview the mix. Mute previews only silences the players. To replace the original soundtrack, set Original video sound to 0% before making the MP4."],
  ["/tools/audio-compare", "Compare two WAV files", "", "compare comparison playhead audition", "tracks versions wave",
    "Choose two WAVs. Press Play and switch between them at the same playhead. Playback stops at the end of the shorter file."],
] as const;
const taskIndex = tasks.map(([path, title, fragment, triggers, keywords, steps]) => ({
  title, fragment, filters: [...terms([title, path.replace("audio-trim", "audio"), triggers, keywords].join(" "))].join(" "),
  path, triggers: terms(triggers), words: terms(title + " " + triggers + " " + keywords + " " + steps), steps,
}));

export function publicTaskFinder() {
  const rows = taskIndex.map(({ path, title, fragment, filters, steps }) => {
    const tool = index.find(page => page.path === path)!;
    return `<details data-terms="${escapeHtml(filters)}">
      <summary>${escapeHtml(title)}</summary>
      <p>${escapeHtml(steps)}</p>
      <a href="${escapeHtml(path + fragment)}">Open ${escapeHtml(tool.title)} <span aria-hidden="true">→</span></a>
    </details>`;
  });
  return `<details id="task-finder" data-ignore="${[...stopWords].join(" ")}">
    <summary>Find a tool by task</summary>
    <div data-filter hidden>
      <label>What do you want to do?<input type="search" autocomplete="off" maxlength="120" placeholder="Try watermark, GIF or subtitles"></label>
      <button class="secondary" type="button">Clear</button>
    </div>
    <p class="small" role="status"></p>
    ${rows.join("\n")}
  </details><script type="module" src="/task-finder.js"></script>`;
}

// Markdown is opt-in. Keep HTML for browser wildcards and equal preferences.
export function prefersMarkdown(request: Request): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const weights = new Map<string, number>();
  for (const range of (request.headers.get("accept") ?? "").toLowerCase().split(",")) {
    const [type, ...params] = range.split(";").map(value => value.trim());
    const quality = params.find(value => /^q\s*=/.test(value));
    const weight = quality === undefined ? 1 : Number(quality.split("=")[1]);
    if (weight >= 0 && weight <= 1) weights.set(type, Math.max(weights.get(type) ?? 0, weight));
  }
  const html = weights.get("text/html") ?? weights.get("text/*") ?? weights.get("*/*") ?? 0;
  return (weights.get("text/markdown") ?? 0) > html;
}

export function markdown(request: Request, body: string, status = 200, extra?: HeadersInit): Response {
  const headers = new Headers(extra);
  headers.set("Content-Type", "text/markdown; charset=utf-8");
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", status === 200 && request.method !== "QUERY" ? "public, max-age=60" : "no-store");
  headers.set("Content-Signal", "search=yes, ai-input=yes, ai-train=no");
  return new Response(request.method === "HEAD" ? null : body, { status, headers });
}

async function queryBody(request: Request): Promise<{ query?: unknown; status?: number }> {
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "text/plain" && type !== "application/json") return { status: 415 };
  const reader = request.body?.getReader();
  if (!reader) return { status: 400 };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) return { status: 413 };
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    return { query: type === "application/json" ? JSON.parse(body)?.q : body };
  } catch {
    return { status: 400 };
  } finally {
    void reader.cancel().catch(() => {});
  }
}

const workSearchHeaders = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, noarchive" };

function quotedWorkText(value: string): string {
  return galleryDescription(value)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .trim()
    .replace(/[&<>*_`!#|\[\]()~:]/g, symbol => `&#${symbol.charCodeAt(0)};`)
    .replaceAll("\\", "&#92;");
}

async function publicWorksResponse(request: Request, env: PublicCatalogueEnv, query: string, origin: string): Promise<Response> {
  const rows = await searchListedPublications(env, query.trim());
  const results = rows.map(({ title, description, kind, slug }) => [
    `## ${quotedWorkText(title)}`,
    "",
    `${kind}: ${quotedWorkText(description ?? "").trim()}`.trimEnd(),
    "",
    `Source: ${origin}/p/${encodeURIComponent(slug)}`,
  ].join("\n"));
  const content = results.join("\n\n") || "No matching listed work.";
  return markdown(request, "# Media Studio gallery search\n\n" + content + "\n", 200, workSearchHeaders);
}

export async function publicAgentSearch(request: Request, url: URL, origin: string, env: PublicCatalogueEnv & { PAUSE_WORK_SEARCH?: string }): Promise<Response> {
  if (!["GET", "HEAD", "QUERY"].includes(request.method)) {
    return markdown(request, "", 405, { Allow: "GET, HEAD, QUERY" });
  }
  const scopes = url.searchParams.getAll("scope");
  if (scopes.length && (scopes.length !== 1 || scopes[0] !== "works"))
    return markdown(request, "Use scope=works to search the public gallery.\n", 400, workSearchHeaders);
  const works = scopes.length === 1;
  const headers = works ? workSearchHeaders : undefined;
  const { query, status } = request.method === "QUERY" ? await queryBody(request) : { query: url.searchParams.get("q"), status: undefined };
  if (status === 413) return markdown(request, "Search body exceeds 1024 bytes.\n", status, headers);
  if (status === 415) return markdown(request, "Use text/plain or application/json for QUERY.\n", status, headers);
  if (typeof query !== "string" || !query.trim() || query.length > maxQueryLength) {
    return markdown(request, "Supply a search query of 1 to 240 characters.\n", 400, headers);
  }

  if (works) {
    // Never replay an earlier match or report a successful empty search when
    // we cannot establish current listing eligibility.
    if (env.PAUSE_WORK_SEARCH !== "true") {
      try {
        return await publicWorksResponse(request, env, query, origin);
      } catch {
        console.error("Public gallery search unavailable");
      }
    }
    return markdown(request, "Gallery search is temporarily unavailable. Try again later.\n", 503, workSearchHeaders);
  }

  const keywords = [...terms(query)];
  const results = index.flatMap(page => {
    if (!keywords.length) return [];
    const task = taskIndex.find(item => item.path === page.path &&
      keywords.some(word => item.triggers.has(word)) &&
      keywords.every(word => page.words.has(word) || item.words.has(word)));
    if (!task && !keywords.every(word => page.words.has(word))) return [];
    const rank = keywords.filter(word => page.titleWords.has(word)).length + (task ? 1 : 0);
    return [{ ...page, rank, description: task?.steps ?? page.description }];
  })
    .sort((first, second) => second.rank - first.rank)
    .slice(0, 3)
    .map(({ title, path, description }) => `## ${title}\n\n${description}\n\nSource: ${origin}${path}\n`);
  const body = results.join("\n") || "No matching public tool or guide. Try fewer keywords or browse the public guide at /llms.txt.\n";
  return markdown(request, "# Media Studio public search\n\n" + body);
}
