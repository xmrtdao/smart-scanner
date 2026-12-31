# PPI observation ledger

## Storage contract

The initial deployment target is Cloudflare D1 (SQLite). The migration in
`migrations/0001_ppi_observation_ledger.sql` creates:

- A canonical product catalog with stable product/variant and base-unit identity.
- Immutable raw observation records.
- A mutable review-state projection.
- An append-only event history for submission, review and correction.
- Candidate deduplication indexes. A matching key is a review hint, never an
  automatic deletion or proof of duplicate data.

Observation rows and event rows have SQLite triggers preventing update/delete.
Corrections create a new observation and link it to the original; the original
is retained and marked superseded in the state projection.

## Eligibility gate

`submitObservation` rejects unresolved product IDs and requires an active
canonical catalog entry. All submissions enter `pending_review`.

`exportApprovedObservations` only exports observations that are approved
and have a completed-transaction or receipt price basis. Asking prices,
aggregator catalog prices and survey quotes cannot silently become index input.

## Runtime integration status

The repository currently has no configured D1 binding, account/database ID,
migration deployment or authenticated reviewer identity. The storage module
therefore accepts an injected D1-compatible binding and does not pretend that
the current collection endpoint persists records.

Before exposing writes through a server function:
1. Provision a D1 database and bind it as `PPI_DB` in the deployment.
2. Apply the migration using Wrangler.
3. Add authentication and reviewer-role checks to submission/review functions.
4. Use request-scoped server runtime context to obtain the binding.
5. Add rate limits and audit actor identity; never accept actor identity from
   an untrusted request body.
6. Add integration tests against a real D1-compatible SQLite runtime.

No raw receipts, exact household addresses or personal data belong on-chain.
