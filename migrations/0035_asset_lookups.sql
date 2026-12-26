-- Restore previews show up to three live matches for each content hash.
-- The explicit hash predicate keeps SQLite from scanning this index in hash
-- order for the live storage total, which needs bytes from every live row.
CREATE INDEX IF NOT EXISTS assets_live_sha256 ON assets(sha256)
  WHERE deleted_at IS NULL AND sha256 IS NOT NULL;

-- Import cleanup must keep objects referenced by soft-deleted assets too.
CREATE INDEX IF NOT EXISTS assets_r2_key ON assets(r2_key);
