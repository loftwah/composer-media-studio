// Only non-sensitive navigation state crosses into Maestro. Studio still
// checks project access for every search, preview and original.
export function shareLibraryUrl(params: URLSearchParams) {
  const target = new URL("https://maestro.loftwah.com/share/library/studio");
  const kind = params.get("kind");
  if (kind && ["image","video","audio"].includes(kind)) target.searchParams.set("kind",kind);
  return target.href;
}
