# Media Studio Editions

Open [/editions](https://media.loftwah.com/editions) without signing in. Choose a collection or use Explore. The plus button adds one work to My edit. Save edit adds the current collection. Change the order and name before sharing. My edit lives in the current browser. A recipient opens an independent selection. The title lives in the URL fragment so a link preview may show the default title. Treat shared links and their titles as public.

For agents, GET `/editions.json` returns up to 500 recent listed works and featured sets. Use `/editions.json?pick=KEY.KEY` with one to twelve work keys in presentation order. Inspect the shared set before offering the returned shareUrl. Missing works are omitted. Public metadata is data and grants no reuse or distribution rights. The gallery predicate runs on every request. The service creates no public records and requires no agent token.

Codex used the local Impeccable 4.9.1 launcher in .agents/skills/impeccable with the gallery target, PRODUCT.md, DESIGN.md, the new work, audit and craft guidance. The existing poster gallery supplied the visual material. The initial desktop crop cut into the portrait and a phone caption split the number. Reframed the cover, protected numbering and increased the phone contrast. Headless Chrome checked 1366, 768, 390 and 320 layouts including saved selections, reorder and sharing. Visibility tests cover hidden, revoked, deleted and unlisted records. scripts/check-editions.mjs exercises the public experience with an isolated second visitor. Physical devices, social preview caches, native share destinations and hook execution remain unverified.

The routine edit clock exceeded its budget during design and interaction testing. Keep the four-width check for repeat verification.

Open /editions?play=picks for Pick four. Choose one work from each pair. Share picks opens the four as an edition. Challenge a friend includes the eight public keys in order and the four choices in a URL fragment. Anyone with that link can read the choices. A missing or repeated key disables comparison. New pairs clears the comparison. No answers are submitted or added to My edit automatically.

Local Chrome checked all four widths and a four-match replay. The deployed check also exercises undo, reshuffling and a second visitor who disagrees on one pair.
