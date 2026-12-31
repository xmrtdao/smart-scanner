import { z } from "zod";
import {
  PriceObservationSchema,
  observationDedupKey,
  type PriceObservation,
} from "./ppi-observation";

export interface D1Result<T = unknown> {
  results?: T[];
  success: boolean;
  meta?: { changes?: number };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = unknown>(): Promise<D1Result<T>>;
}

export interface PpiD1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

export type ObservationState = "pending_review" | "approved" | "rejected" | "superseded";

export type LedgerEvent = {
  eventId: string;
  observationId: string;
  eventType: "submitted" | "approved" | "rejected" | "superseded" | "correction_recorded";
  actorId: string;
  reason?: string;
  relatedObservationId?: string;
  createdAt: string;
};

function now(): string {
  return new Date().toISOString();
}

function makeId(): string {
  return crypto.randomUUID();
}

/**
 * Inserts an immutable observation plus its mutable review-state projection
 * and append-only submission event. A canonical product must already exist.
 */
export async function submitObservation(
  db: PpiD1Database,
  input: unknown,
  actorId: string,
): Promise<{ observationId: string; state: ObservationState; candidateDedupKey: string }> {
  if (!actorId.trim()) throw new Error("An authenticated actor ID is required");
  const observation = PriceObservationSchema.parse(input);
  if (observation.product.canonicalProductId.startsWith("unresolved:")) {
    throw new Error("Observation requires canonical product matching before ledger submission");
  }

  const product = await db
    .prepare(
      "SELECT canonical_product_id FROM ppi_products WHERE canonical_product_id = ? AND status = 'active'",
    )
    .bind(observation.product.canonicalProductId)
    .first();
  if (!product) throw new Error("Canonical product is missing or not active");

  const createdAt = now();
  const dedupKey = observationDedupKey(observation);
  const statements = [
    db
      .prepare(
        `INSERT INTO ppi_observations (
          observation_id, canonical_product_id, variant_id, source_type, source_name,
          source_url, source_record_id, captured_at, source_confirmed_at, price_amount,
          currency, quantity, unit, price_basis, market_json, observation_json,
          candidate_dedup_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        observation.observationId,
        observation.product.canonicalProductId,
        observation.product.variantId ?? null,
        observation.source.sourceType,
        observation.source.sourceName,
        observation.source.sourceUrl ?? null,
        observation.source.sourceRecordId ?? null,
        observation.source.capturedAt,
        observation.source.sourceConfirmedAt ?? null,
        observation.price.amount,
        observation.price.currency,
        observation.price.quantity,
        observation.price.unit,
        observation.priceBasis,
        JSON.stringify(observation.market ?? null),
        JSON.stringify(observation),
        dedupKey,
        createdAt,
      ),
    db
      .prepare(
        "INSERT INTO ppi_observation_state (observation_id, status, updated_at) VALUES (?, 'pending_review', ?)",
      )
      .bind(observation.observationId, createdAt),
    db
      .prepare(
        `INSERT INTO ppi_observation_events (
          event_id, observation_id, event_type, actor_id, event_json, created_at
        ) VALUES (?, ?, 'submitted', ?, '{}', ?)`,
      )
      .bind(makeId(), observation.observationId, actorId, createdAt),
  ];

  await db.batch(statements);
  return {
    observationId: observation.observationId,
    state: "pending_review",
    candidateDedupKey: dedupKey,
  };
}

export async function reviewObservation(
  db: PpiD1Database,
  observationId: string,
  decision: "approved" | "rejected",
  actorId: string,
  reason: string,
): Promise<void> {
  if (!actorId.trim()) throw new Error("An authenticated actor ID is required");
  if (!reason.trim()) throw new Error("A review reason is required");
  const existing = await db
    .prepare("SELECT status FROM ppi_observation_state WHERE observation_id = ?")
    .bind(observationId)
    .first<{ status: ObservationState }>();
  if (!existing) throw new Error("Observation not found");
  if (existing.status !== "pending_review") {
    throw new Error("Only pending observations can be reviewed");
  }

  const timestamp = now();
  const results = await db.batch([
    db
      .prepare(
        `UPDATE ppi_observation_state
         SET status = ?, reviewed_by = ?, review_note = ?, updated_at = ?
         WHERE observation_id = ? AND status = 'pending_review'`,
      )
      .bind(decision, actorId, reason, timestamp, observationId),
    db
      .prepare(
        `INSERT INTO ppi_observation_events (
          event_id, observation_id, event_type, actor_id, reason, event_json, created_at
        )
        SELECT ?, ?, ?, ?, ?, '{}', ? WHERE changes() = 1`,
      )
      .bind(makeId(), observationId, decision, actorId, reason, timestamp),
  ]);
  if (!results[0]?.meta?.changes) {
    throw new Error("Observation was already reviewed by another request");
  }
}

export async function recordCorrection(
  db: PpiD1Database,
  originalObservationId: string,
  correctedObservation: unknown,
  actorId: string,
  reason: string,
): Promise<{ correctedObservationId: string }> {
  if (!actorId.trim()) throw new Error("An authenticated actor ID is required");
  if (!reason.trim()) throw new Error("A correction reason is required");

  const original = await db
    .prepare(
      `SELECT o.observation_id
       FROM ppi_observations o
       JOIN ppi_observation_state s ON s.observation_id = o.observation_id
       WHERE o.observation_id = ? AND s.status != 'superseded'`,
    )
    .bind(originalObservationId)
    .first();
  if (!original) throw new Error("Original observation not found or already superseded");

  const corrected = PriceObservationSchema.parse(correctedObservation);
  if (corrected.observationId === originalObservationId) {
    throw new Error("A correction must have a new observation ID");
  }
  if (corrected.product.canonicalProductId.startsWith("unresolved:")) {
    throw new Error("Corrected observation requires canonical product matching");
  }

  const product = await db
    .prepare(
      "SELECT canonical_product_id FROM ppi_products WHERE canonical_product_id = ? AND status = 'active'",
    )
    .bind(corrected.product.canonicalProductId)
    .first();
  if (!product) throw new Error("Corrected observation product is missing or not active");

  const timestamp = now();
  const dedupKey = observationDedupKey(corrected);
  const results = await db.batch([
    db
      .prepare(
        `UPDATE ppi_observation_state
         SET status = 'superseded', updated_at = ?
         WHERE observation_id = ? AND status != 'superseded'`,
      )
      .bind(timestamp, originalObservationId),
    db
      .prepare(
        `INSERT INTO ppi_observations (
          observation_id, canonical_product_id, variant_id, source_type, source_name,
          source_url, source_record_id, captured_at, source_confirmed_at, price_amount,
          currency, quantity, unit, price_basis, market_json, observation_json,
          candidate_dedup_key, created_at
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE changes() = 1`,
      )
      .bind(
        corrected.observationId,
        corrected.product.canonicalProductId,
        corrected.product.variantId ?? null,
        corrected.source.sourceType,
        corrected.source.sourceName,
        corrected.source.sourceUrl ?? null,
        corrected.source.sourceRecordId ?? null,
        corrected.source.capturedAt,
        corrected.source.sourceConfirmedAt ?? null,
        corrected.price.amount,
        corrected.price.currency,
        corrected.price.quantity,
        corrected.price.unit,
        corrected.priceBasis,
        JSON.stringify(corrected.market ?? null),
        JSON.stringify(corrected),
        dedupKey,
        timestamp,
      ),
    db
      .prepare(
        `INSERT INTO ppi_observation_state (observation_id, status, updated_at)
         SELECT ?, 'pending_review', ?
         WHERE EXISTS (SELECT 1 FROM ppi_observations WHERE observation_id = ?)`,
      )
      .bind(corrected.observationId, timestamp, corrected.observationId),
    db
      .prepare(
        `INSERT INTO ppi_observation_events (
          event_id, observation_id, event_type, actor_id, event_json, created_at
        )
        SELECT ?, ?, 'submitted', ?, '{}', ?
        WHERE EXISTS (SELECT 1 FROM ppi_observation_state WHERE observation_id = ?)`,
      )
      .bind(makeId(), corrected.observationId, actorId, timestamp, corrected.observationId),
    db
      .prepare(
        `INSERT INTO ppi_observation_events (
          event_id, observation_id, event_type, actor_id, reason,
          related_observation_id, event_json, created_at
        )
        SELECT ?, ?, 'correction_recorded', ?, ?, ?, '{}', ?
        WHERE EXISTS (SELECT 1 FROM ppi_observation_state WHERE observation_id = ?)`,
      )
      .bind(
        makeId(),
        originalObservationId,
        actorId,
        reason,
        corrected.observationId,
        timestamp,
        corrected.observationId,
      ),
  ]);

  if (!results[0]?.meta?.changes || !results[1]?.meta?.changes) {
    throw new Error("Correction could not be committed; original state was unchanged");
  }
  return { correctedObservationId: corrected.observationId };
}


export async function listPendingObservations(
  db: PpiD1Database,
  limit = 50,
): Promise<Array<{ observation: PriceObservation; candidateDedupKey: string; createdAt: string }>> {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const result = await db
    .prepare(
      `SELECT o.observation_json, o.candidate_dedup_key, o.created_at
       FROM ppi_observations o
       JOIN ppi_observation_state s ON s.observation_id = o.observation_id
       WHERE s.status = 'pending_review'
       ORDER BY o.created_at ASC, o.observation_id ASC
       LIMIT ?`,
    )
    .bind(safeLimit)
    .all<{ observation_json: string; candidate_dedup_key: string; created_at: string }>();
  return (result.results ?? []).map((row) => ({
    observation: PriceObservationSchema.parse(JSON.parse(row.observation_json)),
    candidateDedupKey: row.candidate_dedup_key,
    createdAt: row.created_at,
  }));
}

export async function exportApprovedObservations(
  db: PpiD1Database,
  canonicalProductIds: string[],
): Promise<PriceObservation[]> {
  if (!canonicalProductIds.length) return [];
  const placeholders = canonicalProductIds.map(() => "?").join(", ");
  const result = await db
    .prepare(
      `SELECT o.observation_json
       FROM ppi_observations o
       JOIN ppi_observation_state s ON s.observation_id = o.observation_id
       WHERE s.status = 'approved'
         AND o.price_basis IN ('completed_transaction', 'receipt_price')
         AND o.canonical_product_id IN (${placeholders})
       ORDER BY o.captured_at ASC, o.observation_id ASC`,
    )
    .bind(...canonicalProductIds)
    .all<{ observation_json: string }>();
  return (result.results ?? []).map((row) => PriceObservationSchema.parse(JSON.parse(row.observation_json)));
}

export const CanonicalProductInputSchema = z.object({
  canonicalProductId: z.string().min(1).max(160),
  category: z.string().min(1).max(120),
  displayName: z.string().min(1).max(240),
  variantKey: z.string().max(160).optional(),
  baseUnit: z.enum([
    "item", "kg", "g", "litre", "ml", "metre", "sqm", "kwh", "hour", "month",
  ]),
  attributes: z.record(z.string(), z.unknown()).default({}),
});

export type CanonicalProductInput = (typeof CanonicalProductInputSchema)["_output"];

/** New catalog entries begin as drafts and cannot accept observations. */
export async function createCanonicalProduct(
  db: PpiD1Database,
  input: unknown,
  actorId: string,
): Promise<{ canonicalProductId: string; status: "draft" }> {
  if (!actorId.trim()) throw new Error("An authenticated actor ID is required");
  const product = CanonicalProductInputSchema.parse(input);
  const timestamp = now();
  await db.batch([
    db.prepare(
      `INSERT INTO ppi_products (
        canonical_product_id, category, display_name, variant_key, base_unit,
        attributes_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
    ).bind(
      product.canonicalProductId,
      product.category,
      product.displayName,
      product.variantKey ?? null,
      product.baseUnit,
      JSON.stringify(product.attributes),
      timestamp,
      timestamp,
    ),
    db.prepare(
      `INSERT INTO ppi_product_events (
        event_id, canonical_product_id, event_type, actor_id, created_at
      ) VALUES (?, ?, 'created', ?, ?)`,
    ).bind(makeId(), product.canonicalProductId, actorId, timestamp),
  ]);
  return { canonicalProductId: product.canonicalProductId, status: "draft" };
}

/** Catalog activation is a deliberate reviewer action, not an AI auto-match. */
export async function activateCanonicalProduct(
  db: PpiD1Database,
  canonicalProductId: string,
  actorId: string,
  reason: string,
): Promise<void> {
  if (!actorId.trim()) throw new Error("An authenticated actor ID is required");
  if (!reason.trim()) throw new Error("A catalog activation reason is required");
  const timestamp = now();
  const results = await db.batch([
    db.prepare(
      "UPDATE ppi_products SET status = 'active', updated_at = ? WHERE canonical_product_id = ? AND status = 'draft'",
    ).bind(timestamp, canonicalProductId),
    db.prepare(
      `INSERT INTO ppi_product_events (
        event_id, canonical_product_id, event_type, actor_id, reason, created_at
      )
      SELECT ?, ?, 'activated', ?, ?, ? WHERE changes() = 1`,
    ).bind(makeId(), canonicalProductId, actorId, reason, timestamp),
  ]);
  if (!results[0]?.meta?.changes) {
    throw new Error("Canonical product not found or not in draft state");
  }
}
