// Launch Kit profile-card v1, src/profile.ts at a95565ff. These are the
// chosen artwork windows, not a second implementation of the card renderer.
export const cardWindows = {
  portrait: { name: "Portrait", role: "portrait", width: 388, height: 538 },
  editorial: { name: "Wide banner", role: "banner", width: 1200, height: 306 },
  music: { name: "Square cover", role: "banner", width: 512, height: 512 },
} as const;
export type CardLayout = keyof typeof cardWindows;

export type CardSource = {
  width: number; height: number; bytes: number; mime: string; sha256: string; url: string;
};

export function profileProblem(source: CardSource, name: string, intro: string) {
  if (source.bytes > 10 * 1024 * 1024 || source.width * source.height > 16_000_000 ||
      Math.max(source.width, source.height) > 8192)
    return "Make a smaller image first. Launch Kit accepts up to 10 MiB, 16 megapixels and 8192 px per side.";
  if (!name.trim()) return "Enter a name for the card.";
  if (name.length > 100 || intro.length > 240) return "Use up to 100 characters for the name and 240 for the introduction.";
  if (/[^\x20-\x7e\u00a0-\u017f–—‘’“”]/u.test(name + intro))
    return "Use Latin letters and basic punctuation for this draft. You can also take the image alone to Launch Kit.";
  return "";
}

export function profileFile(source: CardSource) {
  return "art-" + source.sha256.slice(0, 12) + "." + source.mime.slice(6);
}

export function profileDraft(source: CardSource, name: string, intro: string, layout: CardLayout, x: number, y: number, dark: boolean) {
  const error = profileProblem(source, name, intro);
  if (error) throw Error(error);
  const { role } = cardWindows[layout];
  const crop = { fit: "cover", x: 50, y: 50, zoom: 100 };
  return {
    format: "app-composer.profile-card", version: 1,
    profile: { id: "", revision: "" },
    preset: { id: layout, version: 1 },
    text: { name, handle: "", description: intro, alt: "" },
    colors: dark
      ? { background: "#171231", ink: "#ffffff", accent: "#ff8053" }
      : { background: "#ffffff", ink: "#171231", accent: "#6b43cc" },
    crops: { portrait: crop, banner: crop, [role]: { ...crop, x, y } },
    assets: { [role]: { path: profileFile(source), sha256: source.sha256, included: false } },
    renderer: {
      id: "launch-kit-profile", version: "1.0.0", font: "Space Grotesk Latin 20261018",
      fontSha256: "61d00a1c57fcd7d4826c7a69cd85b61d15d133d5471d3c9c4731d70193d9f71f",
    },
    output: { width: 1200, height: 630, type: "image/png" },
  };
}
