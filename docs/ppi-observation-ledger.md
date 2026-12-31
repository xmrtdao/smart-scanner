# PPI observation ledger

## Storage contract

The Cloudflare D1 migrations create the ledger and seed a draft-only Costa Rica pilot catalog:

- A canonical product catalog with stable product/variant and base-unit identity.
- Immutable raw observation records.
- A mutable review-state projection.
- Append-only observation and product-decision event histories.
- Candidate deduplication indexes. A matching key is a review hint, never an
  automatic deletion or proof of duplicate data.

SQLite triggers reject updates/deletes to source observations and audit events.
A correction is a new observation; it supersedes the old state and records a
linking event in one D1 batch. Review transitions use conditional updates so
two concurrent reviewers cannot both win.

## API and access control

The following TanStack Start server routes are implemented:

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/ppi/observations` | Submit a validated observation as pending review |
| GET | `/api/ppi/observations` | Reviewer queue of pending observations |
| POST | `/api/ppi/observations/:id` | Approve/reject or record a correction |
| POST | `/api/ppi/products` | Create a draft canonical product |
| POST | `/api/ppi/products/:id` | Activate a draft product |
| GET | `/api/ppi/export?productId=...` | Export approved receipt/transaction observations |

All routes validate the Cloudflare Access JWT signature against the team's
rotating JWKS, issuer, audience, expiry and not-before claims. Reviewer actions
also require the caller's email to be in `PPI_REVIEWER_EMAILS`. Actor identity
comes from the verified token, never from request JSON. Mutations require a
same-origin Origin header and request bodies are capped at 64 KiB.

The routes fail closed when the database binding or authentication settings
are missing. The endpoints do not trust the Cloudflare Access email header
alone; they verify `Cf-Access-Jwt-Assertion`.

## Index eligibility

`submitObservation` rejects unresolved product IDs and requires an active
canonical catalog entry. All submissions enter `pending_review`.

`exportApprovedObservations` exports only records that are approved and have
a `completed_transaction` or `receipt_price` basis. Asking prices, price
aggregator catalog listings and survey quotes cannot silently become index
input. The export endpoint is reviewer-only and returns `Cache-Control:
no-store`.

## Cloudflare deployment checklist

The repository code and migration are ready to configure, but a D1 database
cannot be provisioned from this GitHub integration. A Cloudflare account owner
must complete these platform steps:

1. Create a D1 database named `smart-scanner-ppi` in the Cloudflare dashboard
   or with `npx wrangler d1 create smart-scanner-ppi`.
2. Add a D1 binding to the Smart Scanner Worker with the exact binding name
   `PPI_DB` and select the new database. If using Wrangler configuration,
   merge the following entry into the app's actual generated Worker config
   (do not replace its existing `main`, assets or build settings):

   ```json
   {
     "d1_databases": [{
       "binding": "PPI_DB",
       "database_name": "smart-scanner-ppi",
       "database_id": "<database-id-from-cloudflare>",
       "migrations_dir": "migrations"
     }]
   }
   ```

3. Apply the initial schema. With the database configured in Wrangler:
   `npx wrangler d1 migrations apply smart-scanner-ppi --remote`.
   Alternatively, run the migration SQL file against the remote database
   through the D1 console. Confirm the five PPI tables and triggers exist.
4. The second migration seeds four draft canonical products (rice, 2% milk, black beans and sugar). A reviewer must inspect and activate each product before it can accept observations. The seed does not assert a defined geographic market or make aggregator prices eligible for index export.\n5. Configure these Worker variables:
   - `PPI_ACCESS_TEAM_DOMAIN`: exact HTTPS issuer, e.g.
     `https://<team-name>.cloudflareaccess.com` (no trailing slash).
   - `PPI_ACCESS_AUD`: Access application's audience tag.
   - `PPI_REVIEWER_EMAILS`: comma-separated allowlist of reviewer email
     addresses, normalized to lowercase.
6. Protect the `/api/ppi/*` path with a Cloudflare Access self-hosted
   application. Do not put the entire Smart Scanner hostname behind Access
   unless the intent is to make the whole scanner private. Allow only intended
   users to reach the PPI API and keep the application's audience consistent
   with `PPI_ACCESS_AUD`.
7. Deploy and smoke-test: unauthenticated API calls must return 401; a valid
   non-reviewer can submit but cannot read the review queue or approve; a
   reviewer can create/activate a product, review a receipt and export it.
   An asking-price observation must never appear in the eligible export.

Do not set dummy database IDs or put credentials in Git. Do not advertise the
ledger as live until these platform steps and smoke tests are complete.

## Data protection and scope

No raw receipts, exact household addresses, personal data or identity tokens
belong on-chain. A future public index should publish only reproducible
aggregates, methodology versions, observation-set commitments and evidence
references after independent review. This prototype is not an official CPI,
a representative household cost measure, or a basis for insurance/medical
decisions.
