// MIT. Private lab intake. Node 22.23+/24.22+ and Python 3 standard library.
import { spawnSync } from 'node:child_process';
import { readFileSync, openSync, closeSync, constants, fstatSync, writeFileSync, unlinkSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { digestPattern, getCatalogue, insertCatalogue, listCatalogues, maxSnapshotBytes, prepareCatalogue, searchCatalogue } from '../src/lib/reference-catalogues.mjs';

const usage = `node scripts/reference-catalogue.mjs COMMAND OPTIONS
  direct --project ID --brief JSON_FILE [--directions JSON_FILE] --out NEW_FILE
  import --db FILE --playlist CSV --studies CSV --observed YYYY-MM-DD --expect-members N --expect-studies N
  list   --db FILE
  search --db FILE --snapshot SHA256 [--scope members|studies] [--query WORDS] [--after N] [--limit 1..100]
  export-json --db FILE --snapshot SHA256 --out NEW_FILE
  upload --db FILE --snapshot SHA256 --studio https://your-studio --project prj_...
  remote-list --studio URL --project ID
  remote-search --studio URL --project ID --snapshot SHA256 [search options]
Remote actions use STUDIO_SESSION_COOKIE from the standalone owner session.`;
const flags = ['brief','directions','db','playlist','studies','observed','expect-members','expect-studies','snapshot','scope','query','after','limit','studio','project','out'];
const { values: args, positionals } = parseArgs({ options: Object.fromEntries(flags.map(flag => [flag,{ type: 'string' }])), allowPositionals: true });
const command = positionals[0];
const project = 'local_owner';
function need(key) {
  if (!args[key]) throw new Error(`Supply --${key}.`);
  return args[key];
}

function openLocal(create) {
  const path = need('db');
  const flags = (create ? constants.O_RDWR | constants.O_CREAT : constants.O_RDONLY) | constants.O_NOFOLLOW;
  const fd = openSync(path, flags, 0o600);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || (info.mode & 0o077)) throw new Error('Choose a private regular database file with mode 0600.');
  } finally { closeSync(fd); }
  const db = new DatabaseSync(path, { readOnly: !create });
  db.exec('PRAGMA busy_timeout=5000');
  if (create) {
    db.exec('PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY)');
    db.prepare('INSERT OR IGNORE INTO projects(id) VALUES(?)').run(project);
    db.exec(readFileSync(new URL('../migrations/0026_reference_catalogues.sql', import.meta.url), 'utf8'));
  }
  return db;
}

function readCsv(path) {
  // csv.DictReader handles quoted CRLF, embedded commas and UTF-8 BOMs.
  const py = `import csv, io, json, hashlib, pathlib, sys
with pathlib.Path(sys.argv[1]).open("rb") as handle:
    data = handle.read(921601)
if len(data) > 921600:
    raise ValueError("CSV exceeds the supported byte limit")
reader = csv.reader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
header = next(reader)
if len(set(header)) != len(header):
    raise ValueError("duplicate CSV column")
rows = []
for row in reader:
    if len(row) != len(header):
        raise ValueError("CSV row has a different number of fields")
    rows.append(dict(zip(header, row)))
print(json.dumps({"sha": hashlib.sha256(data).hexdigest(), "rows": rows}, ensure_ascii=False))
`;
  const result = spawnSync('python3', ['-I','-c',py,path], { encoding: 'utf8', maxBuffer: maxSnapshotBytes * 3 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Could not parse the CSV. Check UTF-8, field counts, quoting and input size.');
  return JSON.parse(result.stdout);
}

function digestArg() {
  const digest = need('snapshot');
  if (!digestPattern.test(digest)) throw new Error('Invalid snapshot digest.');
  return digest;
}

function params() {
  const result = new URLSearchParams();
  for (const [key, value] of [['scope',args.scope],['q',args.query],['after',args.after],['limit',args.limit]])
    if (value !== undefined) result.set(key,value);
  return result;
}

async function remote(suffix, init = {}) {
  const origin = new URL(need('studio'));
  if (origin.protocol !== 'https:' || origin.origin + '/' !== origin.href)
    throw new Error('Use only the HTTPS origin of the owner-controlled installation.');
  const id = need('project');
  if (!/^prj_[a-z0-9_]+$/.test(id)) throw new Error('Invalid Studio project ID.');
  const cookie = process.env.STUDIO_SESSION_COOKIE;
  if (!cookie || !/^studio_session=[^;\s]+$/.test(cookie)) throw new Error('Set STUDIO_SESSION_COOKIE to the standalone owner session cookie.');
  const response = await fetch(`${origin.origin}/api/projects/${id}/reference-catalogues${suffix}`, {
    ...init, redirect: 'manual', headers: { cookie, origin: origin.origin, 'content-type': 'application/json' },
  });
  if (!response.ok) throw new Error(`Studio returned HTTP ${response.status}. Verify the deployed route, project and owner session.`);
  return response.json();
}

async function run() {
  if (!command || command === 'help') return usage;
  if (command === 'direct') {
    const {readLibrary,planDirection}=await import('../src/lib/reference-direction.ts');
    function local(key){
      const fd=openSync(need(key),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=fstatSync(fd);
        if(!stat.isFile()||stat.size>262144)throw Error('Choose a local file under 256 KiB.');
        return readFileSync(fd,'utf8');
      }finally{closeSync(fd)}
    }
    let brief;
    try{brief=JSON.parse(local('brief'))}catch{throw Error('Check the local brief file.')}
    if(brief?.projectId!==need('project'))throw Error('Check the project on your brief.');
    const plan=planDirection(args.directions?readLibrary(local('directions'),args.project):null,brief);
    writeFileSync(need('out'),JSON.stringify(plan,null,2)+'\n',{flag:'wx',mode:0o600});
    return {saved:true,scenes:plan.timeline.length,works:plan.distinctWorks};
  }
  if (command === 'remote-list') return remote('');
  if (command === 'remote-search') return remote(`/${digestArg()}?${params()}`);
  if (!['list','import','search','upload','export-json'].includes(command) || positionals.length !== 1) throw new Error(usage);
  const db = openLocal(command === 'import');
  try {
    if (command === 'list') return { snapshots: db.prepare(listCatalogues).all(project) };
    if (command === 'import') {
      const members = readCsv(need('playlist'));
      const studies = readCsv(need('studies'));
      const record = await prepareCatalogue({
        format: 'studio-reference-catalogue/v1', observedOn: need('observed'), playlistSha256: members.sha,
        studiesSha256: studies.sha, expectedMembers: Number(need('expect-members')), expectedStudies: Number(need('expect-studies')),
        members: members.rows, studies: studies.rows,
      });
      const write = db.prepare(insertCatalogue).run(project, record.digest, record.observedOn, record.expectedMembers, record.expectedStudies, record.linked, record.json);
      return { digest: record.digest, members: record.expectedMembers, studies: record.expectedStudies,
        linked: record.linked, external: record.expectedStudies - record.linked, created: write.changes === 1 };
    }
    const digest = digestArg();
    const row = db.prepare(getCatalogue).get(project,digest);
    if (!row) throw new Error('Snapshot does not exist in this local database.');
    if (command === 'export-json') {
      const path = need('out');
      const fd = openSync(path, 'wx', 0o600);
      try { writeFileSync(fd, row.snapshot_json); }
      catch (error) { unlinkSync(path); throw error; }
      finally { closeSync(fd); }
      return { digest, exported: true };
    }
    if (command === 'upload') {
      const receipt = await remote('', { method: 'POST', body: row.snapshot_json });
      if (receipt.digest !== digest) throw new Error('Studio returned a different snapshot digest.');
      return receipt;
    }
    return searchCatalogue(JSON.parse(row.snapshot_json),params());
  } finally { db.close(); }
}

try {
  process.umask(0o077);
  const result = await run();
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
