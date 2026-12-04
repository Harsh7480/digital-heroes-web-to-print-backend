ALTER TABLE uploads
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'uploaded',
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_notes TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uploads_review_status_check'
      AND conrelid = 'uploads'::regclass
  ) THEN
    ALTER TABLE uploads
      ADD CONSTRAINT uploads_review_status_check
      CHECK (review_status IN ('uploaded', 'under_review', 'approved', 'changes_required'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_uploads_review_status
  ON uploads(review_status, created_at DESC)
  WHERE kind = 'artwork' AND deleted_at IS NULL;
