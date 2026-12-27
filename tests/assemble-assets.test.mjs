import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexStoryboardAssets } from '../src/frontend/assemble-assets.ts';

test('storyboard labels and previews retain their first eligible match', () => {
  const image = { id: 'shared', kind: 'image' };
  const video = { id: 'shared', kind: 'video', source: 'assembled' };
  const later = { id: 'shared', kind: 'video' };
  const assets = [image, video, later, { id: 'audio', kind: 'audio' }];
  const { all, videos } = indexStoryboardAssets(assets);
  assert.equal(all.get('shared'), image);
  assert.equal(videos.get('shared'), video);
  assert.equal(videos.get('audio'), undefined);
  assert.equal(all.get('removed'), undefined);
  assert.equal(videos.get('removed'), undefined);
  assets.splice(0, 2);
  assert.equal(indexStoryboardAssets(assets).all.get('shared'), later);
});
