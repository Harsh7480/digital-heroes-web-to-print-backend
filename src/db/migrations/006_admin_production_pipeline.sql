ALTER TABLE orders
  DROP CONSTRAINT IF EXISTS orders_production_stage_check;

ALTER TABLE orders
  ADD CONSTRAINT orders_production_stage_check
  CHECK (production_stage IN (
    'quote', 'order', 'artwork', 'proof', 'production',
    'awaiting_review', 'awaiting_proof_approval', 'ready_for_production',
    'in_production', 'quality_check', 'ready_for_dispatch', 'dispatched', 'completed'
  ));

ALTER TABLE production_jobs
  DROP CONSTRAINT IF EXISTS production_jobs_stage_check;

ALTER TABLE production_jobs
  ADD CONSTRAINT production_jobs_stage_check
  CHECK (stage IN (
    'quote', 'order', 'artwork', 'proof', 'production',
    'awaiting_review', 'awaiting_proof_approval', 'ready_for_production',
    'in_production', 'quality_check', 'ready_for_dispatch', 'dispatched', 'completed'
  ));
