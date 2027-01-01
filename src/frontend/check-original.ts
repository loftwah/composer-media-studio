// Only the declared fingerprint goes to the scoped, read-only preflight.
// A saved row alone is not evidence that its object still exists.
import { sha256Hex } from "../lib/util.mjs";

export async function checkOriginal(projectId: string, file: File, signal: AbortSignal) {
  const mime = file.type;
  if (!/^(image\/(png|jpeg|webp)|video\/(mp4|webm)|audio\/(wav|x-wav|mpeg|mp4|x-m4a))$/.test(mime))
    throw new Error("Choose a JPEG, PNG, WebP, MP4, WebM, WAV, MP3 or M4A file.");
  if (!file.size || file.size > (mime.startsWith("video/") ? 64 : 32) * 1024 * 1024)
    throw new Error("Choose a non-empty file up to 32 MiB, or 64 MiB for video.");
  const sha256 = await sha256Hex(new Uint8Array(await file.arrayBuffer()));
  const response = await fetch("/api/projects/" + encodeURIComponent(projectId) + "/assets/preflight", {
    method: "POST", headers: {"Content-Type":"application/json"}, redirect:"error", signal,
    body: JSON.stringify({ sha256, size: file.size, mime }),
  });
  if (response.status === 409)
    throw new Error("The saved original is missing or has changed. Check Storage health before reusing it.");
  if (response.status === 503)
    throw new Error("Couldn’t check the saved original. Try again.");
  if (!response.ok) throw new Error("Couldn’t check the catalogue. Check your studio access and try again.");
  const data = await response.json();
  if (data.projectId !== projectId || data.readOnly !== true || data.fingerprint?.sha256 !== sha256 ||
      data.fingerprint.size !== file.size || data.fingerprint.mime !== mime || data.writes !== 0)
    throw new Error("Couldn’t confirm the project or file. Try again.");
  if (data.duplicate === null) return null;
  if (data.storedBytesVerified !== true || typeof data.duplicate?.id !== "string" || !data.duplicate.id)
    throw new Error("Couldn’t verify the saved bytes. Refresh and try again.");
  const { id, title } = data.duplicate;
  return { title: String(title || id), href: "#/a/" + encodeURIComponent(projectId) + "/" + encodeURIComponent(id) };
}
