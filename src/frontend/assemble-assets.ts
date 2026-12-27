import type { MediaAssetV1 } from "./contracts";

export function indexStoryboardAssets(assets: readonly MediaAssetV1[]) {
  const all = new Map<string, MediaAssetV1>();
  const videos = new Map<string, MediaAssetV1>();
  for (const asset of assets) {
    // Match the first asset for labels and the first video for shot previews.
    if (!all.has(asset.id)) all.set(asset.id, asset);
    if (asset.kind === "video" && !videos.has(asset.id)) videos.set(asset.id, asset);
  }
  return { all, videos };
}

export type StoryboardAssets = ReturnType<typeof indexStoryboardAssets>;
