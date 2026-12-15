import { normalizeSpeaker } from "./caption-speaker.ts";

/** Bounded, plain-text SRT/WebVTT import. Times are relative to the chosen song segment. */
export type ImportedCue = { startMs:number;endMs:number;text:string;speaker:string };
/**
 * Voice annotations are a Video Clip opt-in. The default stays strict plain
 * text so the shared saved-song import, SRT ingestion and every earlier caller
 * keep rejecting all WebVTT markup, including voice tags.
 */
export type CaptionImportOptions = Readonly<{ voices?: boolean; clipFile?: boolean }>;
const fail = (message:string):never => {throw new Error(message);};
// Windows subtitle exports often carry an explicit UTF-16 byte order mark.
// Never guess a legacy encoding or silently substitute damaged characters.
export function decodeClipCaptions(bytes: Uint8Array): string {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
    : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return fail("Save captions as UTF-8 or UTF-16 with a byte order mark and try again.");
  }
}

function timestamp(value:string, format:'srt'|'vtt'):number {
  const match = format === 'srt' ? /^(\d{2,}):(\d{2}):(\d{2}),(\d{3})$/.exec(value) : /^(?:(\d{2,}):)?(\d{2}):(\d{2})\.(\d{3})$/.exec(value);
  if (!match) return fail('Use standard SRT or WebVTT timestamps with milliseconds.');
  const hours=Number(match[1] ?? 0),minutes=Number(match[2]),seconds=Number(match[3]),ms=Number(match[4]);
  if (minutes>59 || seconds>59) return fail('A caption timestamp is invalid.');
  const valueMs=((hours*60+minutes)*60+seconds)*1000+ms;
  if (!Number.isSafeInteger(valueMs)) return fail('A caption timestamp is too large.');
  return valueMs;
}
const basicEntities = new Map([['amp', '&'], ['lt', '<'], ['gt', '>']]);
const clipEntities = new Map([...basicEntities, ['nbsp', '\u00a0'], ['lrm', '\u200e'], ['rlm', '\u200f'], ['quot', '"'], ['apos', "'"]]);

// Decode once, after parsing cue structure. Escaped words stay text even if
// they look like a voice tag. Saved tracks retain their smaller vocabulary.
function vttEntities(value:string, clipFile:boolean):string {
  return value.replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (_, key:string) => {
    const named = (clipFile ? clipEntities : basicEntities).get(key);
    if (named !== undefined) return named;
    if (clipFile && key.startsWith('#')) {
      const code = key[1].toLowerCase() === "x" ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
      if (code >= 32 && code <= 0x10ffff && !(code >= 0x7f && code <= 0x9f)
        && !(code >= 0xd800 && code <= 0xdfff) && code !== 0xfffd && code !== 0x2028 && code !== 0x2029)
        return String.fromCodePoint(code);
    }
    return fail('This WebVTT uses unsupported character entities.');
  });
}
function plainText(value:string, format:'srt'|'vtt', clipFile:boolean):string {
  let result=value.split('\n').map(line=>line.trim()).join(' ').trim();
  if (format === 'srt') result=result.replace(/&(?:lt|gt);/g,entity=>({'&lt;':'<','&gt;':'>'}[entity]!));
  if (format === 'vtt') result=vttEntities(result, clipFile).trim();
  if (!result || result.length>300 || /[\u0000-\u001f\u007f\ufffd]/.test(result)) return fail('Each caption needs plain text of at most 300 characters.');
  return result;
}
// One WebVTT voice annotation may wrap the whole cue. The opening tag must be
// the first thing in the cue; the closing tag is optional only when it ends the
// cue. Names are bounded plain text and native output escapes them.
function voiceCue(value:string, format:'srt'|'vtt', enabled:boolean, clipFile:boolean):Readonly<{speaker:string;text:string}> {
  if (!enabled || format !== 'vtt' || !value.startsWith('<v')) return {speaker:'',text:value};
  const opening=/^<v(?:\.([^<>\s]+))?(?:[ \t]+([^<>\n]*))?>/.exec(value);
  if (!opening) return fail('Use one plain <v Speaker> voice annotation around the whole cue.');
  if (opening[1] !== undefined) return fail('Remove voice annotation classes and styling before import.');
  const name=(opening[2] ?? '').trim();
  if (!name) return fail('Name the speaker in the voice annotation.');
  const speaker=normalizeSpeaker(vttEntities(name, clipFile));
  if (!speaker) return fail('A speaker name needs one line of up to 80 plain characters.');
  let text=value.slice(opening[0].length);
  const closing=text.lastIndexOf('</v>');
  if (closing >= 0) {
    if (closing !== text.length-4) return fail('A closing </v> must end the whole cue.');
    text=text.slice(0,closing);
  }
  // Reject a second annotation, a nested tag, a WebVTT timestamp, or an opening
  // voice tag that was left in the words instead of wrapping the cue.
  if (/<\/?v(?:\s|\.|>)/i.test(text) || /<\d{2,}:\d{2}(?::\d{2})?[.,]\d{3}>/.test(text)) return fail('Use one plain <v Speaker> voice annotation around the whole cue.');
  return {speaker,text};
}
// The Video Clip file picker and paste box import words and timestamps only.
// Accept common positioning hints without passing CSS, regions or arbitrary
// markup through to the generated track. Saved drafts retain stricter parsing.
function validLayout(settings: string): boolean {
  const seen = new Set<string>();
  for (const field of settings.split(/[ \t]+/)) {
    const [key, value, ...rest] = field.split(':');
    if (!value || rest.length || seen.has(key)) return false;
    seen.add(key);
    const [position, align, ...extra] = value.split(',');
    if (extra.length) return false;
    const percent = /^\d+(?:\.\d+)?%$/.test(position) && Number(position.slice(0, -1)) <= 100;
    switch (key) {
      case 'align':
        if (!/^(start|end|center|left|right)$/.test(value)) return false;
        break;
      case 'size':
        if (!percent || align !== undefined) return false;
        break;
      case 'line':
        if (!percent && !/^-?\d+$/.test(position)) return false;
        if (align !== undefined && !/^(start|center|end)$/.test(align)) return false;
        break;
      case 'position':
        if (!percent || (align !== undefined && !/^(line-left|center|line-right)$/.test(align))) return false;
        break;
      default: return false;
    }
  }
  return true;
}

export function parseCaptionFile(source:string, segmentStartMs:number, segmentEndMs:number, options:CaptionImportOptions = {}):ImportedCue[] {
  if (typeof source !== 'string' || source.length>65536 || !Number.isSafeInteger(segmentStartMs) || !Number.isSafeInteger(segmentEndMs) || segmentStartMs<0 || segmentEndMs<=segmentStartMs) return fail('The file or selected segment is invalid.');
  let content=source.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n').trim();
  const format = /^WEBVTT(?:\s|$)/.test(content) ? 'vtt' : 'srt';
  const clipSrt = format === 'srt' && options.clipFile === true;
  const clipVtt = format === 'vtt' && options.clipFile === true;
  if (format === 'vtt') {
    const first = content.indexOf('\n');
    const header = content.slice(0, first);
    const valid = clipVtt ? /^WEBVTT(?:[ \t]+.*)?$/.test(header) && !header.includes('-->') : /^WEBVTT[ \t]*$/.test(header);
    if (first < 0 || !valid) return fail('Use a plain WebVTT file without header metadata.');
    content = content.slice(first + 1).trim();
  }
  const blocks = content.split(options.clipFile ? /\n(?:[ \t]*\n)+/ : /\n[ \t]*\n/).filter(block => {
    if (!clipVtt || !/^NOTE(?:[ \t\n]|$)/.test(block)) return true;
    // Missing separators must not turn a timed cue into a discarded comment.
    if (block.includes('-->')) return fail('Separate each WebVTT note from the next caption with a blank line.');
    return false;
  });
  if (!content || !blocks.length) return fail('The file has no captions.');
  if (blocks.length > 100) return fail('Import at most 100 captions.');
  let previousEnd=0;const cues:ImportedCue[]=[];
  for(const [index,block] of blocks.entries()) {
    const lines=block.split('\n');let timing=lines.shift()?.trim() ?? '';
    if(!timing.includes('-->')) {if(format==='srt' && !/^\d+$/.test(timing))return fail(`Caption ${index+1} has an invalid identifier.`);if(format==='vtt' && (!timing || timing.length>120))return fail(`Caption ${index+1} has an invalid identifier.`);timing=lines.shift()?.trim() ?? '';}
    if (clipSrt) {
      // Normalize only a timestamp pair, never punctuation in the cue text.
      timing = timing.replace(/^(\d+:\d{2}:\d{2})[.,](\d{3})[ \t]*-->[ \t]*(\d+:\d{2}:\d{2})[.,](\d{3})$/,
        (_, start: string, ms: string, end: string, endMs: string) =>
          start.padStart(8, '0') + ',' + ms + ' --> ' + end.padStart(8, '0') + ',' + endMs);
      if (lines.some(line => /^\s*\d+:\d{2}:\d{2}[.,]\d+\s*-->/.test(line)))
        return fail('Separate SRT captions with a blank line.');
    }
    const parts = /^(\S+)[ \t]+-->[ \t]+(\S+)(?:[ \t]+(.+))?$/.exec(timing);
    if (!parts || (parts[3] && (format !== 'vtt' ||
        (!clipVtt && !/^line:\d+(?:\.\d+)?%$/.test(parts[3])) || !validLayout(parts[3]))))
      return fail(`Caption ${index+1} has unsupported timing or settings.`);
    const from=timestamp(parts[1],format),to=timestamp(parts[2],format);
    if(from<previousEnd || to<=from || to>segmentEndMs-segmentStartMs)return fail(`Caption ${index+1} overlaps another or lies outside the selected segment.`);
    if (clipVtt && lines.some(line => line.includes('-->')))
      return fail('Separate WebVTT captions with a blank line.');
    const raw=lines.join('\n').trim(),voice=voiceCue(raw,format,options.voices===true,clipVtt);
    if(/<\/?[a-z][^>]*>/i.test(voice.text))return fail('Remove caption markup and styling before import.');
    cues.push({startMs:segmentStartMs+from,endMs:segmentStartMs+to,text:plainText(voice.text,format,clipVtt),speaker:voice.speaker});previousEnd=to;
  }
  return cues;
}
