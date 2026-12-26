// MIT. This compiler has no access to a story, other scenes or private notes.
export const shotRoles = [
  "face",
  "full_body",
  "profile",
  "costume",
  "prop",
  "location",
  "style",
  "source_frame",
] as const;
export const directions = {
  cast: "Cast and count",
  location: "Location and scale",
  weather: "Time and weather",
  start: "Starting positions and props",
  camera: "Framing, side and movement",
  light: "Visible light source",
  beats: "Timed actions and expressions",
  end: "End state",
} as const;
export type DirectionKey = keyof typeof directions;
export type Shot = Partial<Record<DirectionKey, string>> & {
  frame?: "plate" | "staged";
  defect?: string;
  planning?: {
    assetId: string;
    sha256: string;
    role: (typeof shotRoles)[number];
  }[];
};
export type DirectedScene = {
  id: string;
  direction: string;
  referenceAssetId: string | null;
  selectedTakeId: string | null;
  shot?: Shot | null;
};
export function shotPrompt(scene: DirectedScene, look = "") {
  return [
    scene.direction.trim(),
    ...Object.entries(directions).map(([key, label]) => {
      const value = scene.shot?.[key as DirectionKey]?.trim();
      return value && label + " — " + value;
    }),
    look.trim() && "Shared look — " + look.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}
export function usesImage(scenes: DirectedScene[], id: string) {
  return scenes.flatMap((s, i) =>
    s.referenceAssetId === id || s.shot?.planning?.some((r) => r.assetId === id)
      ? [i + 1]
      : [],
  );
}
export function suggestPilot(scenes: DirectedScene[]) {
  return scenes
    .map((s, i) => ({
      number: i + 1,
      scene: s,
      complexity:
        Object.keys(directions).filter((k) =>
          s.shot?.[k as DirectionKey]?.trim(),
        ).length + (s.shot?.planning?.length ?? 0),
    }))
    .filter(
      ({ scene: s }) =>
        !s.selectedTakeId && s.referenceAssetId && s.direction.trim(),
    )
    .sort((a, b) => b.complexity - a.complexity)[0]?.number;
}
