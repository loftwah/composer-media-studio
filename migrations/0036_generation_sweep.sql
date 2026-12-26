-- Keep the minute sweep in update order, including outstanding erasures.
CREATE INDEX IF NOT EXISTS generations_sweep ON generations(updated_at)
WHERE status IN ('submitting','submitted','running','provider_complete','saving')
   OR (deleted_at IS NOT NULL AND error_code='erasure_pending');
