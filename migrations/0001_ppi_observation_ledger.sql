PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ppi_products (
  canonical_product_id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  display_name TEXT NOT NULL,
  variant_key TEXT,
  base_unit TEXT NOT NULL,
  attributes_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ppi_product_events (
  event_id TEXT PRIMARY KEY,
  canonical_product_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('created', 'activated', 'retired')),
  actor_id TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (canonical_product_id) REFERENCES ppi_products(canonical_product_id)
);

CREATE INDEX IF NOT EXISTS ppi_product_events_timeline
  ON ppi_product_events(canonical_product_id, created_at);

CREATE TABLE IF NOT EXISTS ppi_observations (
  observation_id TEXT PRIMARY KEY,
  canonical_product_id TEXT NOT NULL,
  variant_id TEXT,
  source_type TEXT NOT NULL,
  source_name TEXT NOT NULL,
  source_url TEXT,
  source_record_id TEXT,
  captured_at TEXT NOT NULL,
  source_confirmed_at TEXT,
  price_amount TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  quantity TEXT NOT NULL,
  unit TEXT NOT NULL,
  price_basis TEXT NOT NULL CHECK (price_basis IN ('asking_price', 'completed_transaction', 'receipt_price', 'survey_quote')),
  market_json TEXT,
  observation_json TEXT NOT NULL,
  candidate_dedup_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (canonical_product_id) REFERENCES ppi_products(canonical_product_id)
);

CREATE INDEX IF NOT EXISTS ppi_observations_product_time
  ON ppi_observations(canonical_product_id, captured_at);
CREATE INDEX IF NOT EXISTS ppi_observations_source_record
  ON ppi_observations(source_name, source_record_id);
CREATE INDEX IF NOT EXISTS ppi_observations_candidate_dedup
  ON ppi_observations(candidate_dedup_key);

CREATE TABLE IF NOT EXISTS ppi_observation_state (
  observation_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('pending_review', 'approved', 'rejected', 'superseded')),
  reviewed_by TEXT,
  review_note TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (observation_id) REFERENCES ppi_observations(observation_id)
);

CREATE TABLE IF NOT EXISTS ppi_observation_events (
  event_id TEXT PRIMARY KEY,
  observation_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN ('submitted', 'approved', 'rejected', 'superseded', 'correction_recorded')
  ),
  actor_id TEXT NOT NULL,
  reason TEXT,
  related_observation_id TEXT,
  event_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (observation_id) REFERENCES ppi_observations(observation_id),
  FOREIGN KEY (related_observation_id) REFERENCES ppi_observations(observation_id)
);

CREATE INDEX IF NOT EXISTS ppi_observation_events_timeline
  ON ppi_observation_events(observation_id, created_at);

CREATE TRIGGER IF NOT EXISTS ppi_observations_no_update
BEFORE UPDATE ON ppi_observations
BEGIN
  SELECT RAISE(ABORT, 'PPI observations are immutable; submit a correction event');
END;

CREATE TRIGGER IF NOT EXISTS ppi_observations_no_delete
BEFORE DELETE ON ppi_observations
BEGIN
  SELECT RAISE(ABORT, 'PPI observations are immutable');
END;

CREATE TRIGGER IF NOT EXISTS ppi_observation_events_no_update
BEFORE UPDATE ON ppi_observation_events
BEGIN
  SELECT RAISE(ABORT, 'PPI events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS ppi_observation_events_no_delete
BEFORE DELETE ON ppi_observation_events
BEGIN
  SELECT RAISE(ABORT, 'PPI events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS ppi_product_events_no_update
BEFORE UPDATE ON ppi_product_events
BEGIN
  SELECT RAISE(ABORT, 'PPI product events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS ppi_product_events_no_delete
BEFORE DELETE ON ppi_product_events
BEGIN
  SELECT RAISE(ABORT, 'PPI product events are append-only');
END;
