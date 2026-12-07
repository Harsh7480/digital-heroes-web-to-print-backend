# Security and Data Isolation Audit

## F-001 — Upload ownership and IDOR protection

**Severity:** Medium  
**Status:** Remediated in code; not verified against a live deployment.

The prior audit document did not contain an F-001 entry. Review of the upload paths confirmed an enumeration weakness: direct lookup fetched uploads by ID and returned `403` for an existing upload owned by another customer, while an unknown ID returned `404`. Order/proof reference paths also looked up some customer-supplied upload IDs before rejecting foreign ownership. File-access methods did not independently verify that stored paths remained in the upload owner's expected storage folder. Local path resolution already prevented escaping its configured root, but Supabase signed URLs do not pass through that local-path check.

### Changes

- Customer upload retrieval now scopes the database lookup by both upload ID and authenticated user ID. Foreign and unknown uploads return the same `404`.
- Customer access to a design-associated upload verifies that the design belongs to the same customer; upload creation rejects foreign or missing designs with `404`.
- Download, delete, and stored-buffer operations validate the provider, owner/kind folder, and safe path segments before storage access. The `variable_data` folder mapping is retained.
- Order creation now scopes customer-supplied design and upload IDs in the query, returning the same unprocessable response for missing and foreign references. Existing order-item artwork updates continue to enforce order and upload ownership.
- Proof retrieval and mutation now scope customer access through the proof, parent order, associated upload, and optional design. Foreign or inconsistent proof references return `404`. Admin/staff upload permissions and admin-only artwork moderation remain unchanged.

### Endpoint inventory and access policy

Private upload routes are authenticated by the upload router:

- `POST /api/v1/uploads/artwork`, `/logo`, `/images` — create uploads for the authenticated customer; optional design association must be owned by that customer.
- `GET /api/v1/uploads` — customer results are owner-scoped; admins and staff retain the existing global list permission.
- `GET /api/v1/uploads/:id`, `GET /api/v1/uploads/:id/download`, and `GET /api/v1/uploads/:id/review-history` — owners only for customers; admins and staff retain direct access.
- `DELETE /api/v1/uploads/:id` — owner-only for customers, subject to existing reference/deletion safeguards; admins and staff retain existing access.
- There is no customer `PATCH /api/v1/uploads/:id` endpoint. `GET /api/v1/admin/artwork` and `PATCH /api/v1/admin/artwork/:id/review` are admin-only; staff and customers cannot moderate artwork.

Related uploaded-file references are also guarded:

- `POST /api/v1/orders` and `PATCH /api/v1/orders/:id/items/:itemId/artwork` validate the customer's design/upload references and order ownership.
- Proof submission, listing, retrieval, version access, approval, and change requests are authenticated; customer proof access is scoped through the owning order and upload. The admin proof list remains admin-only.
- `POST /api/v1/variable-data/upload` creates a job for the authenticated customer; customer job access is owner-scoped and generated-file access is internal-only.
- `GET /api/v1/products/slug/:slug/image` is intentionally public only for images of active, published catalogue products; it does not expose arbitrary private uploads.

### Automated regression evidence

`node scripts/upload-ownership-http-test.js` exercises the real Express app, routes, authentication middleware, controllers, and services using signed local test JWTs, in-memory database fixtures, and controlled storage. It verifies unauthenticated `401`; foreign/unknown upload and proof `404`; denied foreign downloads, deletion, design/order references, and proof modifications; customer listing isolation; UUID and traversal rejection; owner upload/read/download/order-attachment success; and existing admin/staff permissions.

`npm test` passed with the HTTP regression included. No database connection, migration, seed, production record/file, or real storage/payment credential was used.

### Remaining limitations

- These are automated tests with controlled database and storage boundaries, not live PostgreSQL, Supabase, or production verification. Database constraints, actual storage ACLs, transaction isolation, and deployed authorization configuration remain unverified.
- Authentication uses the real token verification and middleware path, but the user database lookup is stubbed.
- A fake signed storage URL is used in tests; no private file content is read or exposed.

## Mock payment completion HTTP regression evidence

The HTTP regression test exercises `GET /api/v1/payments/mock-complete` through the Express application, route, validation middleware, authentication middleware, controller, and payment service. Authentication uses a locally signed test JWT, and the actual customer ownership check is retained.

The test verifies:

- Missing credentials return `401`.
- An authenticated customer with an unknown payment session receives `404`.
- A customer completing another customer's payment receives `403`.
- A paid order and an already-paid payment each return `409`.
- Production mode and a configured Stripe key each hide mock completion with `404`.
- A Stripe-provider payment cannot be completed as a mock payment (`409`).
- A valid non-production mock completion returns a `302` redirect to the configured success URL and performs the payment/order state updates.

The successful path uses an in-memory database transaction stub and controlled workflow, invoice, notification, and audit-service boundaries. The test does not connect to a database, create persistent records, run migrations or seeds, contact Stripe, or use production credentials. Stripe configuration coverage uses only a fake test-key string.

Run independently with:

```text
node scripts/payments-mock-complete-http-test.js
```

## Remaining limitations

- This is HTTP-level regression coverage with controlled persistence and side-effect boundaries, not a live PostgreSQL integration test. Database constraints, transaction isolation, and schema compatibility are not verified here.
- Authentication verifies the real token-validation and middleware path, but the user's database lookup is stubbed.
- Stripe checkout and webhook delivery/signature verification are not exercised by this mock completion test; the real webhook verification path is unchanged.
- The test does not validate production deployment configuration or external notification delivery.
