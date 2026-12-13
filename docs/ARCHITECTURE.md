# Architecture

The browser production application uses React Router and lazy feature modules. Express hosts the compiled app, JSON endpoints, same-origin Socket.IO notifications and receipt downloads. Request validation, finance operations, ledger, queries and local recovery live in separate modules within one Node.js process.

MySQL is authoritative. IndexedDB holds records indexed by entity and UUID, report and statement snapshots keyed by URL, operation IDs and pending command data. It never computes finalized balances. The service worker caches the revisioned shell including route and PDF chunks. API responses remain outside Cache Storage.

Every business write passes through the operation service. Its MySQL transaction takes the synchronization state row lock, validates command version and idempotency, applies the business mutation, posts ledger and stock changes, records touched snapshots and advances the change sequence. Taking that lock before any feature locks guarantees commit order and avoids cursor gaps. Independent writes currently serialize. Read endpoints use the connection pool and can proceed concurrently.

Reports use parameterized SQL against posted journals, inventory balances, payment allocations and stored line snapshots. Dates used for accounting are local business dates. System events and archive timestamps are UTC. MySQL amounts are integer paise and quantities are thousandths of the entered unit.

Receipts are stored as validated binary attachments in local MySQL, so they commit atomically with expenses and are included in the same backup. Download routes retrieve a UUID from that table. Settings such as document prefixes and business print information are versioned master records, and posted documents use snapshots of their relevant details.

## Network boundary

Express defaults to loopback. Local MySQL should be bound to loopback and use one runtime SQL user limited to this database. Express validates HTTP hosts, origins and cross-site fetch metadata. The browser sends requests to the same origin. Tailscale is the approval boundary for remote devices. There are no application identities, sign-in flows, or per-person accounting audit attribution.
