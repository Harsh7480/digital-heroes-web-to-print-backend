ALTER TABLE product_options
  DROP CONSTRAINT IF EXISTS product_options_group_type_check;

ALTER TABLE product_options
  ADD CONSTRAINT product_options_group_type_check
  CHECK (
    group_type IN (
      'size',
      'material',
      'finish',
      'turnaround',
      'orientation',
      'shape',
      'adhesive',
      'ink_color',
      'numbering',
      'mounting',
      'handle_type',
      'engraving',
      'ribbon',
      'thickness',
      'wood_type',
      'design'
    )
  );
