-- Staff attach the finished plugin/server-core to a commission ticket once it's paid. The actual
-- bytes live in R2 (binding COMMISSION_FILES), not D1 - D1 values cap out around 1 MB, far too
-- small for a server-core bundle. These columns/tables only track metadata and in-progress uploads.
ALTER TABLE community_tickets ADD COLUMN commission_delivery_key TEXT;
ALTER TABLE community_tickets ADD COLUMN commission_delivery_filename TEXT;
ALTER TABLE community_tickets ADD COLUMN commission_delivery_size INTEGER;
ALTER TABLE community_tickets ADD COLUMN commission_delivered_at TEXT;
ALTER TABLE community_tickets ADD COLUMN commission_delivered_by TEXT;

-- One row per in-progress chunked upload (R2 multipart upload session).
CREATE TABLE IF NOT EXISTS commission_delivery_uploads (
  upload_id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  total_size INTEGER NOT NULL,
  total_parts INTEGER NOT NULL,
  staff_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS commission_delivery_uploads_ticket ON commission_delivery_uploads(ticket_id);

-- One row per uploaded part, so completion can hand R2 the ordered {partNumber, etag} list it needs,
-- and so a dropped connection can resume without re-uploading parts that already landed.
CREATE TABLE IF NOT EXISTS commission_delivery_parts (
  upload_id TEXT NOT NULL,
  part_number INTEGER NOT NULL,
  etag TEXT NOT NULL,
  size INTEGER NOT NULL,
  PRIMARY KEY (upload_id, part_number)
);
