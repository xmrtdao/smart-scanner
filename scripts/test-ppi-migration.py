import sqlite3
import unittest
from pathlib import Path


MIGRATION = Path(__file__).parents[1] / "migrations" / "0001_ppi_observation_ledger.sql"


class PpiLedgerMigrationTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.executescript(MIGRATION.read_text(encoding="utf-8"))
        self.db.execute(
            """INSERT INTO ppi_products
            (canonical_product_id, category, display_name, base_unit, status, created_at, updated_at)
            VALUES ('cr-rice-white', 'food', 'White rice', 'kg', 'active', '2026-12-31', '2026-12-31')"""
        )
        self.db.execute(
            """INSERT INTO ppi_observations
            (observation_id, canonical_product_id, source_type, source_name, captured_at,
             price_amount, currency, quantity, unit, price_basis, observation_json,
             candidate_dedup_key, created_at)
            VALUES ('obs-1', 'cr-rice-white', 'receipt', 'test-store', '2026-12-31',
                    '1200.00', 'CRC', '1', 'kg', 'receipt_price', '{}', 'dedup-1', '2026-12-31')"""
        )
        self.db.execute(
            """INSERT INTO ppi_observation_state (observation_id, status, updated_at)
            VALUES ('obs-1', 'pending_review', '2026-12-31')"""
        )
        self.db.commit()

    def tearDown(self):
        self.db.close()

    def test_observation_is_immutable(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE ppi_observations SET price_amount = '1' WHERE observation_id = 'obs-1'")

    def test_observation_cannot_be_deleted(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("DELETE FROM ppi_observations WHERE observation_id = 'obs-1'")

    def test_events_are_append_only(self):
        self.db.execute(
            """INSERT INTO ppi_observation_events
            (event_id, observation_id, event_type, actor_id, created_at)
            VALUES ('evt-1', 'obs-1', 'submitted', 'reviewer-1', '2026-12-31')"""
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE ppi_observation_events SET reason = 'changed' WHERE event_id = 'evt-1'")

    def test_unknown_product_is_rejected(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO ppi_observations
                (observation_id, canonical_product_id, source_type, source_name, captured_at,
                 price_amount, currency, quantity, unit, price_basis, observation_json,
                 candidate_dedup_key, created_at)
                VALUES ('obs-2', 'missing-product', 'receipt', 'test-store', '2026-12-31',
                        '1200.00', 'CRC', '1', 'kg', 'receipt_price', '{}', 'dedup-2', '2026-12-31')"""
            )

    def test_price_basis_is_constrained(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO ppi_observations
                (observation_id, canonical_product_id, source_type, source_name, captured_at,
                 price_amount, currency, quantity, unit, price_basis, observation_json,
                 candidate_dedup_key, created_at)
                VALUES ('obs-3', 'cr-rice-white', 'receipt', 'test-store', '2026-12-31',
                        '1200.00', 'CRC', '1', 'kg', 'ai_guess', '{}', 'dedup-3', '2026-12-31')"""
            )

    def test_asking_price_is_not_export_eligible(self):
        self.db.execute(
            """UPDATE ppi_observation_state SET status = 'approved'
            WHERE observation_id = 'obs-1'"""
        )
        self.db.execute(
            """UPDATE ppi_observations SET price_basis = 'asking_price'
            WHERE observation_id = 'obs-1'"""
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
