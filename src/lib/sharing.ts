// MIT. Pure sharing and reuse rules.
//
// Destinations are optional installation configuration, not product defaults:
// an independent studio may omit them and keep a working owner/public page.
// A reuse still must resolve through a stored relationship in the same project
// and have a MIME that Launch Kit can actually import. Filenames and titles are
// never used to guess one.

export const LAUNCH_KIT_MIMES: readonly string[] = Object.freeze(["image/jpeg", "image/png", "image/webp"]);

const MAX_DESTINATION_LENGTH = 2048;

/** The optional destination variables read from one installation's environment. */
export interface SharingEnvironment {
  PUBLIC_BUILD_URL?: unknown;
  PUBLIC_STORY_URL?: unknown;
  LAUNCH_KIT_URL?: unknown;
}

export interface SharingDestinations {
  buildUrl: string | null;
  storyUrl: string | null;
  launchKitUrl: string | null;
}

/** A saved library asset and the stored relationships this module reads. */
export interface ReuseAsset {
  id: string;
  kind: string;
  mime: string;
  deleted_at?: number | null;
  deletedAt?: number | null;
  generation_id?: string | null;
  generationId?: string | null;
  parent_asset_id?: string | null;
  parentAssetId?: string | null;
}

interface ReuseGeneration {
  id?: string | null;
  assetId?: string | null;
  outputAssetId?: string | null;
  referenceAssetId?: string | null;
}

interface ReusePublication {
  assetId?: string | null;
  asset_id?: string | null;
  posterAssetId?: string | null;
  poster_asset_id?: string | null;
}

export interface ReuseStillInput {
  asset?: ReuseAsset | null;
  assets?: readonly ReuseAsset[];
  generations?: readonly ReuseGeneration[];
  publications?: readonly ReusePublication[];
}

/**
 * Normalise one optional HTTPS destination. Invalid or unsafe values fail
 * closed so a configuration typo can never produce a link to another scheme,
 * a credential-bearing URL or a header-breaking value.
 */
export function publicDestination(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_DESTINATION_LENGTH) return null;
  // Spaces, tabs, newlines and control characters never belong in a configured link.
  if (/[\u0000-\u0020\u007f]/.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (!url.hostname) return null;
  if (url.username || url.password) return null;
  return url.href;
}

/** Read the optional destinations from one installation's environment. */
export function sharingDestinations(env: SharingEnvironment = {}): SharingDestinations {
  return {
    buildUrl: publicDestination(env.PUBLIC_BUILD_URL),
    storyUrl: publicDestination(env.PUBLIC_STORY_URL),
    launchKitUrl: publicDestination(env.LAUNCH_KIT_URL),
  };
}

function isImportableStill(asset: ReuseAsset | null | undefined): asset is ReuseAsset {
  return Boolean(
    asset &&
      asset.kind === "image" &&
      !asset.deleted_at &&
      !asset.deletedAt &&
      LAUNCH_KIT_MIMES.includes(asset.mime),
  );
}

/**
 * Resolve the still a viewer may reuse for Launch Kit or a variation.
 *
 * `assets` is the authorised, same-project library; `generations` and
 * `publications` carry the stored relationships. A still is returned only when
 * it is listed there, still present, a still image and importable.
 */
export function reuseStillFor({ asset, ...library }: ReuseStillInput = {}): ReuseAsset | null {
  if (!asset) return null;
  if (library.assets?.length === 1 && library.assets[0] === asset)
    return isImportableStill(asset) ? asset : null;
  return createStillResolver(library)(asset);
}

/** Build once per authorised project read. Never share this lookup across requests. */
export function createStillResolver({ assets = [], generations = [], publications = [] }: Omit<ReuseStillInput, "asset">) {
  const importable = new Map<string, ReuseAsset>();
  for (const candidate of assets) {
    if (isImportableStill(candidate)) importable.set(candidate.id, candidate);
  }
  if (!importable.size) return () => null;

  // Keep the first match for each field, in the same priority as the original searches.
  const byId = new Map<string, ReuseGeneration>();
  const byAsset = new Map<string, ReuseGeneration>();
  const byOutput = new Map<string, ReuseGeneration>();
  for (const item of generations) {
    if (item.id && !byId.has(item.id)) byId.set(item.id, item);
    if (item.assetId && !byAsset.has(item.assetId)) byAsset.set(item.assetId, item);
    if (item.outputAssetId && !byOutput.has(item.outputAssetId)) byOutput.set(item.outputAssetId, item);
  }

  const poster = new Map<string, ReuseAsset>();
  for (const publication of publications) {
    const id = publication.posterAssetId ?? publication.poster_asset_id;
    const still = id && importable.get(id);
    if (!still) continue;
    for (const key of [publication.assetId, publication.asset_id]) {
      if (key != null && !poster.has(key)) poster.set(key, still);
    }
  }

  return (asset: ReuseAsset): ReuseAsset | null => {
    if (asset.kind === "image") return importable.get(asset.id) ?? null;
    if (asset.kind !== "video") return null;
    const parent = asset.parent_asset_id ?? asset.parentAssetId;
    const parentStill = parent && importable.get(parent);
    if (parentStill) return parentStill;
    const generation = byId.get(asset.generation_id ?? "") ?? byId.get(asset.generationId ?? "") ??
      byAsset.get(asset.id) ?? byOutput.get(asset.id);
    const reference = generation?.referenceAssetId;
    return (reference ? importable.get(reference) : null) ?? poster.get(asset.id) ?? null;
  };
}

/** Extension used for a Launch Kit download filename. */
export function extensionForMime(mime: string): string {
  switch (mime) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    default:
      return "bin";
  }
}
