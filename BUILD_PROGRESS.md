# HisabPro build progress

## Implemented

- [x] Inspect the Sprint 1 repository, HTML reference and existing MySQL table definitions.
- [x] Add restart-safe, checksummed migrations that reuse the existing party and operation tables.
- [x] Implement double-entry posting, tax calculation, account and party balances, atomic numbering and weighted-average stock.
- [x] Connect React workflows for parties, accounts, products, stock, sales, purchases, payments, transfers, expenses, returns, refunds and reversals.
- [x] Add the dashboard, ledger and audit reports, GST working papers, WhatsApp outbox, print layouts, PDF, CSV and Excel-compatible XML exports.
- [x] Add revisioned PWA assets, incremental IndexedDB synchronization, retry and conflict review, and preserve queued work on restore.
- [x] Add manual and scheduled backups, archive verification, receipt recovery and transactional restore.
- [x] Prepare Windows service and installer source, deployment documentation and test scripts.

## Verification

- Node.js 24 and MySQL 8.0.46. The MySQL integration suite uses a workspace-local instance on port 33307.
- `npm test` with the isolated MySQL instance passed all five tests, including open and paid sales, returns, refunds, inventory consistency, concurrency, exact retry, migration of existing data, audit history, backup verification, receipt recovery and restore.
- The expanded Edge suite passed routing across all modules at 360, 390, 768, 1024 and 1440 px, keyboard dismissal, print layout, PDF download, offline draft replay and pending-operation review after restore. The final rerun also passed with the audit and product history additions.
- Production build succeeded. After restarting the isolated MySQL instance, two separate Express launches passed health, SPA route fallback and persisted-audit checks.
- Windows PowerShell scripts parsed successfully, WinSW XML parsed successfully, and `git diff --check` passed. npm audit reported zero known vulnerabilities.
- The existing business database was inspected using read-only queries. All test writes went to the isolated instance.

## Remaining deployment work and limitations

- Installer compilation requires ISCC and a verified WinSW executable on the build host. The Windows service lifecycle, actual tailnet policy and HTTPS integration, and PWA installation on physical Android and iOS devices still need target-environment checks.
- Expense receipts live in local MySQL as binary attachments so they commit and restore with their expenses. The local backup format is signed, unencrypted and limited to 250 MiB. Keep the signing key with protected recovery media.
- Statements and reports are available offline after fetching the relevant filters while connected. Browser storage can be cleared and mobile browsers can suspend background updates.
- Ageing uses currently open documents. The party balance report includes opening balances and advances separately. GST output is intended for accounting review. Return forms and physical file sharing require browser support as described in the README.
- Excel exports use SpreadsheetML XML. The bundled PDF font represents rupees as Rs. and supports Latin text. The HTML print layout uses the device's installed fonts for other scripts.
- The server serializes mutations at the state lock so incremental sequences reflect commit order. High-volume deployment and large archive throughput have not been benchmarked.

## Created and modified files

| Area | Modified | Created |
| --- | --- | --- |
| Project | `.env.example`, `.gitignore`, `README.md`, `index.html`, `package.json`, `package-lock.json`, `vite.config.js` | `BUILD_PROGRESS.md` |
| PWA | `public/manifest.webmanifest`, `public/sw.js` | `public/icon-maskable.png` |
| React | `src/main.jsx`, `src/db.js`, `src/style.css` | `src/App.jsx`, `src/components.jsx`, `src/exports.js`, `src/hooks.js`, `src/features/common.jsx`, `Dashboard.jsx`, `Masters.jsx`, `Documents.jsx`, `Money.jsx`, `WhatsApp.jsx`, `Reports.jsx`, `Backup.jsx` |
| Backend | `server/index.js`, `server/schema.sql` | `server/database.js`, `server/migrate.js`, `server/ledger.js`, `server/finance.js`, `server/operations.js`, `server/sync.js`, `server/reports.js`, `server/backup.js`, `server/backup-cli.js`, `server/migrations/001-erp.sql`, `server/migrations/002-audit.sql` |
| Shared and QA | | `shared/calculations.js`, `shared/validation.js`, `server/tests/calculations.test.js`, `server/tests/integration.test.js`, `server/tests/browser.mjs` |
| Windows | | `deployment/windows/install.ps1`, `uninstall.ps1`, `start-service.ps1`, `stop-service.ps1`, `winsw-config.xml`, `installer.iss`, `README.md` |
| Technical documentation | | `docs/ARCHITECTURE.md`, `DATABASE.md`, `ACCOUNTING.md`, `SYNC.md`, `DEPLOYMENT.md`, `TESTING.md` |

