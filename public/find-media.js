// Search only the current, already authorised project snapshot. Do not keep an
// index across refreshes, revocations, deletions or project changes.
const fold = value => String(value ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const digest = asset => /^[a-f0-9]{64}$/i.test(asset.sha256) ? asset.sha256.toLowerCase() : "";

export function findMedia(assets, query = "", kind = "all") {
  const groups = new Map();
  for (const asset of assets) {
    const key = digest(asset);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(asset.id);
  }
  const text = fold(query).trim();
  const terms = text ? [...new Set(text.split(/\s+/))] : [];
  const results = [];
  for (const asset of assets) {
    if (kind !== "all" && kind !== asset.kind) continue;
    const sha = digest(asset);
    const copies = groups.get(sha) ?? [];
    const fields = new Set();
    let score = 0;
    if (terms.length) {
      const { width, height } = asset;
      const shape = width && height && asset.kind !== "audio"
        ? (width === height ? "square" : width > height ? "landscape" : "portrait") : "";
      const title = fold(asset.title);
      const entries = [
        ["title", title, 6], ["caption", fold(asset.caption), 4],
        ["source", fold(asset.source), 3], ["format", fold(asset.kind + " " + asset.mime), 2],
        ["frame", shape ? shape + " " + width + "x" + height + " " + width + "×" + height : "", 2],
      ];
      if (!terms.every(term => {
        if (term === "is:duplicate") {
          fields.add("copies");
          return copies.length > 1;
        }
        if (term === fold(asset.id)) { fields.add("ID"); score += 50; return true; }
        if (/^(sha256:)?[a-f0-9]{8,64}$/.test(term) && sha.startsWith(term.replace(/^sha256:/, ""))) {
          fields.add("SHA-256");
          score += 50;
          return true;
        }
        if (term.startsWith("sha256:") || /^[a-f0-9]{64}$/.test(term)) return false;
        const match = entries.find(([, value]) => value.includes(term));
        if (!match) return false;
        fields.add(match[0]);
        score += match[2];
        return true;
      })) continue;
      if (title === text && !fields.has("ID") && !fields.has("SHA-256")) score += 10;
    }
    results.push({ asset, fields: [...fields], copies, score });
  }
  return results.sort((a, b) => b.score - a.score);
}
