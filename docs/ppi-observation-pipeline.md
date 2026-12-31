# Smart Scanner → XMRT PPI observation pipeline

## Current implementation

Smart Scanner now defines a versioned, Zod-validated `PriceObservation` contract in `src/lib/ppi-observation.ts`.

The contract preserves:

- Product identity and variant as separate fields.
- Decimal-string price amounts, ISO currency, quantity and unit.
- Asking price vs completed transaction vs receipt vs survey quote.
- Tax, shipping and promotion status.
- Optional coarse market geography (never inferred from an eBay URL).
- Source name, URL/record ID, capture timestamp, collection method and collector ID.
- Evidence hash when one exists, plus explicit verification status.

`collectPriceObservations` is a server function that currently adapts the existing eBay listing collector into validated observations.

## Important interpretation rules

1. **Current eBay results are asking prices.** They are not sold prices or verified transaction prices.
2. **No geographic assignment is made.** The eBay.com domain does not establish the seller's location or the market where an item is sold.
3. **Product identity is unresolved.** Current listing records use an `unresolved:` identifier until a catalog-matching step assigns a canonical product/variant ID. They must not enter a fixed basket before that step.
4. **No evidence hash is fabricated.** A URL and listing ID identify a source record; they do not prove its contents or truth.
5. **No persistence yet.** The server function returns validated candidates; it does not create a durable observation ledger.
6. **No transaction claims.** The pipeline does not claim that a listing sold, that a receipt is authentic, or that a collector is trustworthy.

## Promotion to an index-eligible observation

An observation should not enter the published basket until it has:

- A canonical product/variant match and stable unit basis.
- An explicitly assigned market under the versioned methodology.
- A permitted and documented source collection method.
- Duplicate review and outlier handling.
- A defined tax/shipping/promotion treatment.
- A verification level appropriate to its price basis.
- A retained evidence record with privacy controls and a reproducible source-set manifest.

## Next engineering milestones

1. Add a canonical product catalog and human-reviewed match workflow.
2. Add a persistent observation ledger with immutable correction history.
3. Add deduplication review and source reliability/independence metadata.
4. Add Costa Rica market capture from lawful, documented sources.
5. Export a fixed basket snapshot to the CashDapp Decimal reference calculator.
6. Independently reproduce the index from the exported snapshot before signing any publication.

## Privacy and security

Do not put raw receipts, customer identifiers, exact household addresses, or private camera imagery on-chain. Keep raw evidence access-controlled off-chain. Publish only the minimum market and provenance metadata needed for independent audit.
