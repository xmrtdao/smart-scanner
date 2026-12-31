import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PriceObservationSchema, observationDedupKey, pricePerUnit } from "../src/lib/ppi-observation.ts";

const path = new URL("../data/ppi/costa-rica-household-essentials-2026-12-31.json", import.meta.url);
const fixture = JSON.parse(await readFile(path, "utf8"));

assert.equal(fixture.observationCount, 12);
assert.equal(fixture.observations.length, 12);
assert.equal(fixture.currency, "CRC");
assert.equal(fixture.market, null);

const ids = new Set();
const dedupKeys = new Set();
for (const candidate of fixture.observations) {
  const parsed = PriceObservationSchema.parse(candidate);
  assert.equal(parsed.price.currency, "CRC");
  assert.equal(parsed.priceBasis, "asking_price");
  assert.equal(parsed.source.sourceType, "price_aggregator");
  assert.equal(parsed.quality.verification, "source_checked");
  assert.ok(parsed.source.sourceConfirmedAt);
  assert.equal(parsed.market, undefined);
  assert.ok(pricePerUnit(parsed) > 0);
  assert.ok(!ids.has(parsed.observationId), "observation IDs must be unique");
  ids.add(parsed.observationId);
  const key = observationDedupKey(parsed);
  assert.ok(!dedupKeys.has(key), "candidate deduplication keys must be unique in this fixture");
  dedupKeys.add(key);
}

assert.throws(() => PriceObservationSchema.parse({
  ...fixture.observations[0],
  priceBasis: "completed_sale",
}), "unsupported price basis must be rejected");

console.log(`Validated ${fixture.observations.length} Costa Rica benchmark observations.`);
