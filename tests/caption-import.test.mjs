import {test} from 'node:test';import assert from 'node:assert/strict';import {decodeClipCaptions,parseCaptionFile} from '../src/frontend/caption-import.ts';
import {reviewedCaptionFor} from '../src/lib/public-captions.ts';
import {setup,addAsset} from './harness.mjs';import {createSongPlan,updateSongCaptions,exportSongCaptions} from '../src/lib/song-plans.ts';

const SLUG='PbvQYtyGG-YlF0Dh',SHA='187134b76dc0687d95e263d7b3bb2b7cf6507affb4204e61c2badaeff567d046';
test('parses SRT and WebVTT relative to the selected song segment without guessing speakers',()=>{ const srt='1\r\n00:00:00,500 --> 00:00:01,500\r\nDean: Hello\r\nworld\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\nA &lt; B';
 const result=parseCaptionFile(srt,10000,20000);assert.deepEqual(result,[{startMs:10500,endMs:11500,text:'Dean: Hello world',speaker:''},{startMs:12000,endMs:13000,text:'A < B',speaker:''}]);
 const vtt='WEBVTT\n\ncue-a\n00:00.500 --> 00:01.500\nA &amp; B &lt; C\n\n00:02.000 --> 00:03.000\nNext';
 assert.deepEqual(parseCaptionFile(vtt,10000,20000).map(c=>c.text),['A & B < C','Next']);
 // The real published English VTT carries one line:12% hint on every cue. Import drops
 // that placement hint but keeps the same plain-text cue timings and text.
 const published=reviewedCaptionFor(SLUG,SHA);assert.ok(published);
 assert.deepEqual(parseCaptionFile(published,0,180000),[
  {startMs:0,endMs:600,text:'[A sharp click]',speaker:''},
  {startMs:600,endMs:2050,text:'Bring your AI agent.',speaker:''},
  {startMs:2050,endMs:3650,text:'Build an app.',speaker:''},
  {startMs:3850,endMs:7700,text:'[Power-up chime] Take it with you.',speaker:''},
 ]);
 // One standalone in-range percentage, including fractional values and both bounds, is accepted.
 for(const hint of [' line:0%',' line:100%',' line:12.5%'])
  assert.equal(parseCaptionFile(`WEBVTT\n\n00:00.000 --> 00:01.000${hint}\nA`,0,10000)[0].text,'A');
});
test('rejects malformed, overlapping, styled, out-of-segment and oversized input',()=>{
 const cases=['','1\n00:00:00,000 --> 00:00:01,000\n<i>style</i>','1\n00:00:00,000 --> 00:00:02,000\nA\n\n2\n00:00:01,000 --> 00:00:03,000\nB','WEBVTT\n\n00:00.000 --> 00:01.000 align:center\nA','1\n00:00:00,000 --> 00:00:11,000\nA','1\n00:00:00,000 --> 00:00:01,000\nA\u0000B','x'.repeat(65537),
  // Rejection boundaries around the one accepted WebVTT line percentage.
  'WEBVTT\n\n00:00.000 --> 00:01.000 line:101%\nA',
  'WEBVTT\n\n00:00.000 --> 00:01.000 line:-1%\nA',
  'WEBVTT\n\n00:00.000 --> 00:01.000 line:12\nA',
  'WEBVTT\n\n00:00.000 --> 00:01.000 line:12% align:center\nA',
  'WEBVTT\n\n00:00.000 --> 00:01.000 line:12% line:13%\nA',
  '1\n00:00:00,000 --> 00:00:01,000 line:12%\nA'];
 for(const text of cases)assert.throws(()=>parseCaptionFile(text,0,10000));
});
test('imports Studio-exported SRT and VTT cue timings into their original source-song positions',async()=>{
 const {env,project}=await setup();await addAsset(env,project,{id:'asset_song1',kind:'audio',durationMs:30000});const plan=await createSongPlan(env,project,{songAssetId:'asset_song1',rightsConfirmed:true,title:'Example',aspect:'16:9',startMs:10000,endMs:20000,sceneCount:2});await updateSongCaptions(env,project,plan.id,{expectedRevision:1,rightsConfirmed:true,cues:[{id:'cue_a001',startMs:10500,endMs:11500,text:'A & B < C',speaker:''}]});
 for(const format of ['srt','vtt']){const out=await exportSongCaptions(env,project,plan.id,format);const cues=parseCaptionFile(out.content,10000,20000);assert.equal(cues[0].startMs,10500);assert.equal(cues[0].endMs,11500);assert.equal(cues[0].text,'A & B < C');}
});
test('Video Clip opts into one bounded WebVTT voice annotation; every other caller stays strict',()=>{
 const vtt='WEBVTT\n\n00:00.500 --> 00:01.500\n<v Dean &amp; Jane>Hello &amp; welcome</v>\n\n00:02.000 --> 00:03.000\n<v Sam>No closing tag\n\n00:03.000 --> 00:04.000\nPlain';
 // The shared saved-song import and SRT ingestion never pass the option.
 assert.throws(()=>parseCaptionFile(vtt,0,10000),/markup and styling/);
 assert.deepEqual(parseCaptionFile(vtt,10000,20000,{voices:true}),[
  {startMs:10500,endMs:11500,text:'Hello & welcome',speaker:'Dean & Jane'},
  {startMs:12000,endMs:13000,text:'No closing tag',speaker:'Sam'},
  {startMs:13000,endMs:14000,text:'Plain',speaker:''},
 ]);
 // SRT has no voice annotation, so the option cannot make one valid.
 assert.throws(()=>parseCaptionFile('1\n00:00:00,000 --> 00:00:01,000\n<v Dean>Hi</v>',0,10000,{voices:true}),/markup and styling/);
});
test('voice annotations reject nesting, mixed content, styling and unbounded names',()=>{
 for(const raw of [
  '<v Dean><i>Hello</i></v>',
  '<v Dean>Hello</v> trailing',
  'Hello <v Dean>there',
  '<v Dean>one</v><v Sam>two</v>',
  '<v>Unnamed</v>',
  '<v.loud Dean>Loud</v>',
  `<v ${'x'.repeat(81)}>Long</v>`,
  '<v Dean>Hello</v></v>',
  '<v Dean>Hello</v><v Sam>there</v>',
  '<v Dean>Hello <00:00:00.500></v>',
 ])assert.throws(()=>parseCaptionFile(`WEBVTT\n\n00:00.000 --> 00:01.000\n${raw}`,0,10000,{voices:true}));
});

test('clip imports keep timing and speakers while dropping WebVTT notes and layout', () => {
  const options = { voices: true, clipFile: true };
  const vtt = [
    'WEBVTT - English', '', 'NOTE Keep this out of exports', 'Editor comment', '', '',
    'cue-a', '00:00.500 --> 00:02.500 align:start position:5%,line-left line:80%,end',
    '<v Editor>Cut one &amp; two</v>', '', 'NOTE', 'Another note', '',
    '00:03.000 --> 00:04.500 line:-1 size:80%', 'Second line',
  ].join('\r\n');
  const cues = parseCaptionFile(vtt, 0, 6000, options);
  assert.deepEqual(cues, [
    { startMs: 500, endMs: 2500, speaker: 'Editor', text: 'Cut one & two' },
    { startMs: 3000, endMs: 4500, speaker: '', text: 'Second line' },
  ]);
  assert.throws(() => parseCaptionFile(vtt, 0, 6000, { voices: true }));
  const timing = '00:00.000 --> 00:01.000';
  for (const setting of ['size:101%', 'line:1% line:2%', 'align:unknown', 'line:-1%',
    'position:7%,bad', 'size:5%,', 'vertical:rl', 'region:demo', 'style:test']) {
    assert.throws(() => parseCaptionFile(`WEBVTT\n\n${timing} ${setting}\nText`, 0, 6000, options));
  }
  for (const source of ['NOTE only', 'NOTE comment\n' + timing + '\nText', 'STYLE\n::cue {}\n\n' + timing + '\nText',
    timing + '\n<i>Styled</i>', Array(101).fill(timing + '\nText').join('\n\n')]) {
    assert.throws(() => parseCaptionFile('WEBVTT\n\n' + source, 0, 6000, options));
  }
  assert.throws(() => parseCaptionFile('1\n00:00:00,000 --> 00:00:01,000 line:-1\nText', 0, 6000, options));
});

test('Video Clip reads marked UTF-16 in either byte order and keeps SRT text and timing', () => {
  const source = '1\r\n0:00:00.100-->00:00:01.000\r\nCafé 🎬\r\n\r\n\r\n2\r\n00:00:01,500 --> 00:00:02,750\r\n東京';
  const bytes = Buffer.from('\ufeff' + source, 'utf16le');
  for (const input of [bytes, Buffer.from(bytes).swap16(), Buffer.from(source)]) {
    assert.deepEqual(parseCaptionFile(decodeClipCaptions(input), 0, 3000, { clipFile: true }), [
      { startMs: 100, endMs: 1000, text: 'Café 🎬', speaker: '' },
      { startMs: 1500, endMs: 2750, text: '東京', speaker: '' },
    ]);
  }
  assert.throws(() => parseCaptionFile(source, 0, 3000));
  for (const data of [[0xff, 0xfe, 0], [0xc0, 0x80], [0xfe, 0xff, 0xd8, 0]]) {
    assert.throws(() => decodeClipCaptions(Uint8Array.from(data)), /UTF-8/);
  }
});

test('a missing SRT separator cannot collapse two cues into one in Video Clip', () => {
  const first = '1\n00:00:00,000 --> 00:00:01,000\nA --> B';
  const next = '2\n00:00:01,000 --> 00:00:02,000\nC';
  const parse = source => parseCaptionFile(source, 0, 3000, { clipFile: true });
  assert.equal(parse(first)[0].text, 'A --> B');
  assert.throws(() => parse(first + '\n' + next), /blank line/);
  assert.throws(() => parse(first + '\n\n' + next.replace('01,000', '00.990')), /overlaps/);
  assert.throws(() => parse(first.replace('01,000', '01.0000')));
});

test('Video Clip reads escaped speaker names, lyrics and musical symbols once', () => {
  const source = 'WEBVTT\n\n00:00.100 --> 00:00.750\n<v O&#39;Neil>Ready&nbsp;&amp; set &#x1F3B5; &amp;lt; &quot;go&quot;</v>';
  const options = { voices:true, clipFile:true };
  const cues = parseCaptionFile(source, 0, 1000, options);
  assert.deepEqual(cues, [{ startMs:100, endMs:750, speaker:"O'Neil", text:'Ready\u00a0& set 🎵 &lt; "go"' }]);
  assert.throws(() => parseCaptionFile(source, 0, 1000, {voices:true}), /unsupported character/);
  for (const entity of ['&#0;', '&#10;', '&#xD800;', '&#x110000;', '&#x2028;', '&copy;']) {
    assert.throws(() => parseCaptionFile(source.replace('&#39;',entity), 0, 1000, options), /unsupported character/);
  }
});
