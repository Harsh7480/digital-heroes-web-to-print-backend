ALTER TABLE production_files
  ADD COLUMN IF NOT EXISTS design_id UUID REFERENCES designs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS proof_id UUID REFERENCES proofs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS generation_id UUID NOT NULL DEFAULT gen_random_uuid();

CREATE INDEX IF NOT EXISTS idx_production_files_design_id ON production_files(design_id);
CREATE INDEX IF NOT EXISTS idx_production_files_proof_id ON production_files(proof_id);
CREATE INDEX IF NOT EXISTS idx_production_files_generation_id ON production_files(generation_id);
