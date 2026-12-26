/** Read-only shape returned by the existing /api/state project summary. */
export interface ProjectSummaryV1 {
  id: string;
  name: string;
  goal?:string;
  releaseTotals?:{links:number;requests:number};
  attention?: {assigned:string;outcome:string;kind:"work"|"jobs"|"notes"|"brief";title:string|number;due:string;stage:string;id:string}[];
  productions?: { kind: "song" | "footage" | "promo"; id: string; title: string; revision: number; updatedAt: string; scenes: number; picked: number; outputs: number }[];
  creativeDirection: string;
  cover: string | null;
  counts: { image: number; video: number; audio: number };
  budget: { spentMicro: number; allowanceMicro: number };
}

export interface HomeProps {
  projects: ProjectSummaryV1[];
  resumeProjectId: string | null;
  videosConfigured: boolean;
  woodhouseShare: boolean;
  canEdit: boolean;
  /** Restore is a standalone installation-owner action, never a bridge grant. */
  canRestore: boolean;
  showcase: { slug: string; title: string; description: string; mime: string; hasPoster: boolean }[];
}

/** Read-only media contract returned by GET /api/projects/:id. */
export interface MediaAssetV1 {
  songOutput?: { planId: string; revision: number; format: string };
  id: string;
  kind: "image" | "video" | "audio";
  title: string;
  caption: string | null;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  sampleRate: number | null;
  channels: number | null;
  sha256: string;
  source: string;
  createdAt: string | number;
  file: string;
  download: string;
  reuseStillId?: string | null;
  hasLocalRenderReceipt?: boolean;
}
export interface LibraryProps {
  projectId: string;
  assets: MediaAssetV1[];
  query: string;
  filter: "all" | "image" | "video" | "audio";
  canImportShare: boolean;
  canViewStorage: boolean;
  /** Which asset kind the comparison panel works on, or null when closed. */
  comparisonKind: "image" | "video" | null;
  compareIds: string[];
}
export interface ViewerProps {
  projectImages?: MediaAssetV1[];
  canEdit?: boolean;
  task?:{id:string;title:string};
  projectId: string;
  asset: MediaAssetV1 | null;
  still: MediaAssetV1 | null;
  launchKitUrl: string | null;
  reentryUrl: string;
}

export interface RecipeControlV1 { key: string; label: string; type: string; default?: string | number; application?: string; options?: string[] }
export interface RecipeV1 { slug: string; title: string; description: string; kind: string; controls: RecipeControlV1[] }
export interface ModelV1 {
  id: string; label: string; provider: string; kind: string; description: string; costBasis: string;
  references: number; aspects: string[]; durations: number[] | null; mask: boolean;
  edit: string | null; promptRequired: boolean; audio: { mode: string; minSeconds?: number; maxSeconds?: number } | null;
}
export interface CreateStateV1 {
  kind: string; model: string; recipeSlug: string; prompt: string; aspect: string;
  durationSeconds: number; referenceAssetId: string | null; maskAssetId: string | null;
  controls: Record<string, string | number>;
  showAllReferences?: boolean;
}
export interface CreateProps {
  create: CreateStateV1; models: ModelV1[]; recipes: RecipeV1[]; images: MediaAssetV1[];
  selectedReference: MediaAssetV1 | null; maskAsset: MediaAssetV1 | null;
  model: ModelV1 | null; recipe: RecipeV1 | null; estimateMicro: number;
  fundingBlocked: boolean; permissionBlocked: boolean; executionFailed: boolean;
}

export interface GenerationV1 {
  id: string; model: string; kind: string; status: string; prompt: string;
  aspect: string | null; durationSeconds: number | null; assetId: string | null;
  referenceAssetId?: string | null; referenceSha256?: string | null;
  createdAt: string | number; updatedAt?:number; costAllocatedMicro: number | null; costEstimateMicro: number;
  error: { code: string; message: string } | null;
}
export interface PublicationV1 { id: string; title: string; path: string; createdAt: string | number; listed: boolean; hidden: boolean; hasThumb?: boolean }
export interface HistoryProps { generations: GenerationV1[]; assets: MediaAssetV1[]; models: ModelV1[] }
export interface PublishProps { projectId?:string;canEdit?:boolean;onFollowUp?:(page:string,title:string,note:string)=>void; publications: PublicationV1[]; origin: string }

export interface AudioTrackV1 { assetId: string; role: string; startMs: number; trimStartMs: number; trimEndMs: number; gainDb: number; fadeInMs: number; fadeOutMs: number }
export interface ShotV1 { assetId: string; trimStartMs?: number; trimEndMs?: number; durationMs?: number }
export interface ComposeStateV1 { shotIds: string[]; shotTrims: Record<string, { trimStartMs: number; trimEndMs: number }>; audioAssetId: string | null; audioTracks: AudioTrackV1[]; title: string; editingId: string | null; slateAssetId?: string | null }
export interface SongPlanOriginV1 { id: string; revision: number; songSha256: string; sourceStartMs: number; sourceEndMs: number; scenes: { id: string; selectedTakeId: string | null; startMs: number; endMs: number; trimStartMs?: number; trimEndMs?: number }[] }
export interface CompositionV1 { originSongPlan?: SongPlanOriginV1; id: string; projectId?: string; title: string; shots: ShotV1[]; totalMs: number; audioAssetId: string | null; audioTracks?: AudioTrackV1[]; createdAt: string | number; updatedAt?: string | number; slateAssetId?: string | null }
export interface ComposeGenerationV1 extends GenerationV1 { compositionId?: string; variant?: string }
/** Read-only inputs for the promo desk: slices of the same project summary. */
export interface PromoDeskDataV1 { assets: MediaAssetV1[]; compositions: CompositionV1[]; generations: ComposeGenerationV1[] }
export interface SceneTakeDraft {
  model?:string;
  shot?: {planId:string;sceneId:string;revision:number};
  planTitle: string;
  sceneNumber: number;
  direction: string;
  referenceAssetId: string;
  durationMs: number;
}
export interface AssembleProps { shotModels?: {id:string;label:string}[]; canPublish?: boolean; production?: { kind: "song" | "footage" | "promo"; id: string }; projectId: string; canEdit: boolean; onSceneTakeDraft: (scene: SceneTakeDraft) => string | null; onVoiceDraft: (script: string) => string | null; onAssetSaved: (asset: MediaAssetV1) => void; onSongStoryboard: (composition: CompositionV1) => void; compose: ComposeStateV1; assets: MediaAssetV1[]; compositions: CompositionV1[]; generations: ComposeGenerationV1[]; assemblyCost: number; socialCost: number; desk: PromoDeskDataV1 }
export interface SettingsProps { project: { id: string; name: string; creativeDirection: string; visibility: string; references?: { id: string; title: string; url: string }[] }; draft?: { name: string; creativeDirection: string; visibility: string; referenceTitle: string; referenceUrl: string } }
