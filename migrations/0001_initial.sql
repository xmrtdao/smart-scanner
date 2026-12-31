-- Initial schema for PPI database
CREATE TABLE IF NOT EXISTS ppi_scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_url TEXT NOT NULL,
  scan_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  result_json TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_ppi_scans_target_url ON ppi_scans(target_url);
CREATE INDEX IF NOT EXISTS idx_ppi_scans_status ON ppi_scans(status);
CREATE INDEX IF NOT EXISTS idx_ppi_scans_created_at ON ppi_scans(created_at);
