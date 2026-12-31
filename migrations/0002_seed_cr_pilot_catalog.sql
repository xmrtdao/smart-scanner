-- Initial Costa Rica household-essentials pilot catalog.
-- Draft-only: an authorized reviewer must confirm definitions before observations
-- can be submitted against these canonical IDs.

INSERT OR IGNORE INTO ppi_products (
  canonical_product_id, category, display_name, variant_key, base_unit,
  attributes_json, status, created_at, updated_at
) VALUES
  (
    'cr-cba:white-rice', 'household_food_essentials', 'White rice', 'white-rice', 'kg',
    '{"marketAssignment":"pending","variantReviewRequired":true}', 'draft', datetime('now'), datetime('now')
  ),
  (
    'cr-cba:milk-2pct', 'household_food_essentials', 'Liquid milk, 2% fat', 'milk-2pct', 'litre',
    '{"marketAssignment":"pending","variantReviewRequired":true}', 'draft', datetime('now'), datetime('now')
  ),
  (
    'cr-cba:black-beans', 'household_food_essentials', 'Black beans', 'black-beans', 'kg',
    '{"marketAssignment":"pending","variantReviewRequired":true}', 'draft', datetime('now'), datetime('now')
  ),
  (
    'cr-cba:white-sugar', 'household_food_essentials', 'White sugar', 'white-sugar', 'kg',
    '{"marketAssignment":"pending","variantReviewRequired":true}', 'draft', datetime('now'), datetime('now')
  );

INSERT OR IGNORE INTO ppi_product_events (
  event_id, canonical_product_id, event_type, actor_id, reason, created_at
) VALUES
  ('ppi-seed-cr-white-rice-v1', 'cr-cba:white-rice', 'created', 'system:migration',
   'Initial Costa Rica pilot catalog entry; draft pending reviewer approval.', datetime('now')),
  ('ppi-seed-cr-milk-2pct-v1', 'cr-cba:milk-2pct', 'created', 'system:migration',
   'Initial Costa Rica pilot catalog entry; draft pending reviewer approval.', datetime('now')),
  ('ppi-seed-cr-black-beans-v1', 'cr-cba:black-beans', 'created', 'system:migration',
   'Initial Costa Rica pilot catalog entry; draft pending reviewer approval.', datetime('now')),
  ('ppi-seed-cr-white-sugar-v1', 'cr-cba:white-sugar', 'created', 'system:migration',
   'Initial Costa Rica pilot catalog entry; draft pending reviewer approval.', datetime('now'));
