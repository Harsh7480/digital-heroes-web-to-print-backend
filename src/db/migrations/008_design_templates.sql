CREATE TABLE IF NOT EXISTS design_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  canvas_json JSONB NOT NULL,
  canvas_width NUMERIC(12, 4),
  canvas_height NUMERIC(12, 4),
  printable_area JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (canvas_width IS NULL OR canvas_width > 0),
  CHECK (canvas_height IS NULL OR canvas_height > 0)
);

ALTER TABLE designs
  ADD COLUMN IF NOT EXISTS template_id UUID
  REFERENCES design_templates(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_design_templates_product_status
  ON design_templates(product_id, status);
CREATE INDEX IF NOT EXISTS idx_design_templates_updated_at
  ON design_templates(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_designs_template_id
  ON designs(template_id);

DROP TRIGGER IF EXISTS trg_design_templates_updated_at ON design_templates;
CREATE TRIGGER trg_design_templates_updated_at
  BEFORE UPDATE ON design_templates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
