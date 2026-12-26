// Local owner handoff. Never send private paths, prompts, publication links or
// archive bytes to the comparison UI. The release supplies its own credits.
import { readFile, stat } from 'node:fs/promises';
import { readRelease } from '../src/frontend/release-files.ts';
import { decodePortableBundle, MAX_PORTABLE_BUNDLE_BYTES, MAX_PORTABLE_MANIFEST_BYTES } from '../src/lib/portable-bundle.mjs';
import { extensionFor } from '../src/lib/util.mjs';

async function local(path, limit) {
  if (typeof path !== 'string' || !path) throw Error('Choose a local file.');
  const info = await stat(path);
  if (!info.isFile() || info.size > limit) throw Error('Choose a supported local file within the size limit.');
  return readFile(path);
}

async function snapshot(file, byDigest) {
  const bytes = await local(file, MAX_PORTABLE_BUNDLE_BYTES + MAX_PORTABLE_MANIFEST_BYTES + 1024);
  // Validates the sealed manifest and every stored blob, including byte sizes.
  const { manifest } = await decodePortableBundle(bytes);
  if (!/^[a-z0-9_-]{1,120}$/i.test(manifest.project.id))
    throw Error('The Studio project ID cannot be represented in a Maestro comparison.');
  const entries = [];
  const counts = { listed: 0, changed: 0, unlisted: 0, withdrawn: 0, unmatched: 0 };
  const hashes = new Set();
  for (const asset of manifest.assets) {
    if (asset.content !== 'media' || asset.deletedAt != null) continue;
    const sha = asset.sha256;
    const coverage = byDigest.get(sha) ?? 'unmatched';
    counts[coverage]++;
    hashes.add(sha);
    // A synthetic label avoids original filenames and filesystem locations.
    const path = '/assets/' + asset.id + '.' + extensionFor(asset.mime);
    entries.push({ path, sha, size: asset.bytes, coverage });
  }
  return {
    project: manifest.project.id, source: manifest.bundleId, status: 'scanned',
    counts, duplicates: entries.length - hashes.size,
    excluded: manifest.assets.length - entries.length, entries,
  };
}

export async function studioCoverage(args) {
  const files = [args.bundle, ...args._.slice(1)];
  if (!args.release || !args.bundle || files.length > 32 ||
      Object.keys(args).some(key => !['_', 'bundle', 'release', 'json'].includes(key)))
    throw Error('Use coverage --release FILE --bundle FILE [FILE ...] with up to 32 archives.');
  const data = readRelease(JSON.parse(await local(args.release, 8 * 1024 * 1024)));
  const rank = ['listed', 'changed', 'unlisted', 'withdrawn'];
  const byDigest = new Map();
  for (const row of data.rows) {
    if (!row.sha || !rank.includes(row.state)) continue;
    const state = row.state === 'listed' && !row.uses.some(use => !use.hidden) ? 'withdrawn' : row.state;
    const prior = byDigest.get(row.sha);
    if (!prior || rank.indexOf(state) < rank.indexOf(prior)) byDigest.set(row.sha, state);
  }
  const projects = [];
  for (const file of files) {
    const project = await snapshot(file, byDigest);
    if (projects.some(other => other.project === project.project))
      throw Error('Choose only one archive for each Studio project ID.');
    projects.push(project);
  }
  return { format: 'share-projects/1', release: data.revision, reuse: 'unconfirmed', projects };
}
