import sqlite3
import unittest
from pathlib import Path


MIGRATIONS = Path(__file__).parents[1] / "migrations"


class PpiLedgerMigrationTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys = ON")
        for migration in sorted(MIGRATIONS.glob("*.sql")):\n            self.db.executescript(migration.read_text(encoding="utf-8"))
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



    def test_seed_catalog_is_draft_and_audited(self):
        products = self.db.execute(
            """SELECT canonical_product_id, status FROM ppi_products
            WHERE canonical_product_id LIKE 'cr-cba:%' ORDER BY canonical_product_id"""
        ).fetchall()
        self.assertEqual(len(products), 4)
        self.assertTrue(all(status == "draft" for _, status in products))
        events = self.db.execute(
            """SELECT COUNT(*) FROM ppi_product_events
            WHERE actor_id = 'system:migration' AND event_type = 'created'"""
        ).fetchone()[0]
        self.assertEqual(events, 4)

    def test_product_events_are_append_only(self):
        self.db.execute(
            """INSERT INTO ppi_product_events
            (event_id, canonical_product_id, event_type, actor_id, created_at)
            VALUES ('product-event-1', 'cr-rice-white', 'activated', 'reviewer-1', '2026-12-31')"""
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "DELETE FROM ppi_product_events WHERE event_id = 'product-event-1'"
            )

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
            """INSERT INTO ppi_observations
            (observation_id, canonical_product_id, source_type, source_name, captured_at,
             price_amount, currency, quantity, unit, price_basis, observation_json,
             candidate_dedup_key, created_at)
            VALUES ('obs-asking', 'cr-rice-white', 'merchant_listing', 'test-store', '2026-12-31',
                    '1100.00', 'CRC', '1', 'kg', 'asking_price', '{}', 'dedup-asking', '2026-12-31')"""
        )
        self.db.execute(
            """INSERT INTO ppi_observation_state (observation_id, status, updated_at)
            VALUES ('obs-asking', 'approved', '2026-12-31')"""
        )
        eligible = self.db.execute(
            """SELECT COUNT(*) FROM ppi_observations o
            JOIN ppi_observation_state s ON s.observation_id = o.observation_id
            WHERE s.status = 'approved'
              AND o.price_basis IN ('completed_transaction', 'receipt_price')"""
        ).fetchone()[0]
        self.assertEqual(eligible, 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
