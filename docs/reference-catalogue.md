# Private reference catalogues

Import an ordered playlist CSV and a study queue into a local, owner-controlled SQLite database. The local command works without network access. Search preserves the original position of duplicate videos, unavailable rows, external case studies with no video ID, original display counts and the study prompts. Records describe observations and proposed experiments. A saved study row is not evidence of playback, permissions or a successful recreation.

Use Node 24.22.3 (or a compatible Studio Node runtime) and Python 3. The Python standard library reads the original CSV files and hashes their exact bytes. Local listing and search only require Node. Work in a private directory apart from this checkout and use its absolute path for the database and exports. The CLI creates a mode-0600 database and JSON exports. SQLite files have ordinary filesystem protection; store them on your encrypted owner-controlled disk or equivalent private storage.

## Import and search locally

From the project checkout (or extracted CLI kit containing the same scripts, lib and migration), set the private directory, observation date and **independently known** expected source counts. The field names accepted for each CSV are listed in `src/lib/reference-catalogues.mjs`. In these fictional examples replace every path, date and count with your own.

```sh
node scripts/reference-catalogue.mjs import --db "$PRIVATE_DIR/catalogue.sqlite" \
  --playlist "$PRIVATE_DIR/members.csv" --studies "$PRIVATE_DIR/studies.csv" \
  --observed 2026-01-23 --expect-members 100 --expect-studies 12
node scripts/reference-catalogue.mjs list --db "$PRIVATE_DIR/catalogue.sqlite"
node scripts/reference-catalogue.mjs search --db "$PRIVATE_DIR/catalogue.sqlite" \
  --snapshot "$SNAPSHOT" --scope studies --query 'camera product' --limit 5
node scripts/reference-catalogue.mjs search --db "$PRIVATE_DIR/catalogue.sqlite" \
  --snapshot "$SNAPSHOT" --scope members --query 'synthesis' --after 0
node scripts/reference-catalogue.mjs export-json --db "$PRIVATE_DIR/catalogue.sqlite" \
  --snapshot "$SNAPSHOT" --out "$PRIVATE_DIR/snapshot.json"
```

Set `SNAPSHOT` to the digest printed by import or list. The first import returns `created: true`. Importing the same two files with the same observation date returns the same digest and `created: false`. A changed pair creates a new immutable snapshot. Previous snapshots remain searchable by digest. Wrong row counts, gaps, visible-order inconsistencies or a study whose ordinal and video ID disagree abort that import. Full enumeration of an upstream playlist requires a separately verified source count and completed pagination. The importer cannot infer whether the upstream service withheld a trailing page.

Search uses case-insensitive AND across the supplied words. A study result contains the original queue record and its exact matched membership, or null for an external study. A members query returns original ordered positions even for repeats and unavailable items. Page through results using the returned `nextAfter` value and the same scope and query. A blank query lists all rows. Export JSON preserves all supported source fields. Retain the two original CSVs for byte-identical backups and verify their hashes against `playlistSha256` and `studiesSha256` in the export.

## Import through the Studio owner API

After the Worker and migration 0026 have been deployed to your owner-controlled Studio, the local database can be transferred to a private project. Supply the existing standalone `studio_session` cookie through `STUDIO_SESSION_COOKIE` in the process environment. Keep credentials outside shell history and project files. Use an explicit HTTPS origin. The CLI refuses redirected uploads and verifies the server's returned digest.

```sh
node scripts/reference-catalogue.mjs upload --db "$PRIVATE_DIR/catalogue.sqlite" \
  --snapshot "$SNAPSHOT" --studio "$STUDIO_ORIGIN" --project "$STUDIO_PROJECT"
node scripts/reference-catalogue.mjs remote-list --studio "$STUDIO_ORIGIN" --project "$STUDIO_PROJECT"
node scripts/reference-catalogue.mjs remote-search --studio "$STUDIO_ORIGIN" --project "$STUDIO_PROJECT" \
  --snapshot "$SNAPSHOT" --scope studies --query 'music reveal'
```

The corresponding endpoints under `/api/projects/:id/reference-catalogues` are POST (store), GET (list), GET `/:digest?scope=studies&q=...&after=0&limit=20` (search) and GET `/:digest?export=1` (private JSON export). The standalone owner session is required for every operation. Records have a 900 KiB encoded limit per snapshot. The Worker stores metadata in a dedicated D1 table. No media bytes, voice models, YouTube scraping, provider jobs or paid calls are involved. Existing project reference cards and portable project bundles are separate. Use the catalogue's own export or the original CSVs for backup and reimport. The project dashboard, MCP, live refresh and Decisions do not yet surface this catalogue.

Part of [#763](https://github.com/loftwah/composer-media-studio/issues/763).

## Plan shots locally

In Assembly, open a spoken promo and choose **Plan shots from your brief**. The scenes also work for silent films. Leave the spoken fields empty for those. Download the brief for editing or download the private shot plan for review. It includes the script, proposed timeline and, when present, the selected observations. Enter the measured duration after watching your cut. The word count estimates speech at 140 words a minute. The timeline divides the target into equal parts until you time the edit yourself.

To work with references, use a private JSON file matching [the direction schema](../src/lib/reference-direction.ts). See the [fictional example](../tests/reference-direction.test.mjs). Use the displayed project ID. Give each study a stable ID and a source anchor such as a catalogue snapshot digest, row and public URL. Use the same work ID for reposts. Keep an unchanged copy of each revision and increase the revision number when you edit. The open planner checks the revision against its previous selection. Reloading or opening another brief starts a new session.

The planner matches whole cue phrases in the brief and exact creator names. Separate multiple names with commas. Choose a treatment to resolve a tie. The first treatment guides the timeline. Additional influences stay in the plan for comparison. **Fill empty visual ideas** copies suggested shots to empty fields. Review them before saving or sharing a draft. **Remove references** clears the local selection and leaves your scene text intact.

An authorised local agent can use the same files from the Studio checkout. Give it only material it may read. The project ID catches mistakes. Filesystem access controls who can read these files. No catalogue, provider or project API is called. The output file must be new.

```sh
node scripts/reference-catalogue.mjs direct --project "$PROJECT_ID" \
  --brief "$PRIVATE_DIR/brief.json" --directions "$PRIVATE_DIR/directions.json" \
  --out "$PRIVATE_DIR/shot-plan.json"
```

Omit `--directions` for a brief downloaded without references. Keep private paths, raw transcripts and secrets out of both files. Store downloads privately.
