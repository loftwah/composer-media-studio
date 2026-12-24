import type { MediaAssetV1 } from "../src/frontend/contracts";
export function findMedia(assets: MediaAssetV1[], query?: string, kind?: "all" | MediaAssetV1["kind"]):
  { asset: MediaAssetV1; fields: string[]; copies: string[]; score: number }[];
