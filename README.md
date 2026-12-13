# HisabPro

HisabPro is a single-business ERP for sales invoices, purchases, Party Khata, inventory, payments, expenses, bank and cash accounts, GST summaries and local recovery. It opens directly to the workspace and runs from the business desktop. Express serves the production React app, MySQL stores authoritative data, and Dexie stores synchronized records and pending work on each device. Socket.IO notifies devices when there may be new changes to pull.

## Local setup

Use Node.js 22.13 or later and a local MySQL 8 server. For an existing Sprint 1 installation, keep the current database and configuration. Make an administrator backup of the existing database before its first ERP migration.

For a fresh MySQL instance, run `server/schema.sql` as a MySQL administrator, then create a dedicated local account with your own strong password. Use the account host that matches the client's actual MySQL connection. The following example assumes TCP loopback.

```sql
CREATE USER 'hisabpro_user'@'127.0.0.1' IDENTIFIED BY 'your-local-strong-password';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
  ON hisabpro.* TO 'hisabpro_user'@'127.0.0.1';
```

```powershell
# Fresh configuration only. Keep an existing .env.
Copy-Item .env.example .env
npm ci
# Edit .env to configure the database and local storage.
npm run migrate
npm run build
npm start
```

Open **http://127.0.0.1:3000**. Check **http://127.0.0.1:3000/api/health** for local database connectivity. After migration, the administrator can revoke the DDL grants from the runtime account and restore them temporarily for an upgrade.

Start `npm run server` and `npm run dev` in separate terminals for development. Vite proxies requests to port 3000. Access **http://127.0.0.1:5173** for development. The development and production addresses have separate browser data.

| Environment variable | Purpose |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Local MySQL connection |
| `HOST`, `PORT` | Express address and port. Defaults to `127.0.0.1:3000` |
| `NODE_ENV` | Use `production` for the desktop server to disable development origins |
| `APP_TIMEZONE`, `APP_CURRENCY` | Deployment conventions documented as Asia/Kolkata and INR |
| `ALLOWED_ORIGINS` | Comma-separated canonical private HTTPS origins, with no trailing slash |
| `STORAGE_ROOT` | Local data root. Windows defaults to `%ProgramData%\HisabPro` |
| `BACKUP_DIRECTORY` | Optional local backup path. Defaults to the storage root's `backups` folder |
| `BACKUP_DAILY_AT`, `BACKUP_RETENTION` | Daily backup time in India and number of verified copies to retain |

## Day-to-day workflows

- Create parties, products and accounts. Opening balances and opening stock create ledger or stock entries. Use stock adjustments and financial transactions to make later corrections.
- Save invoices and purchases as drafts, then post them to assign authoritative numbers and update inventory, party balances, and journals. Use **Document settings** on the invoice or purchase pages for optional printed business details and prefixes.
- Allocate payments to one or more bills and invoices and record unapplied advances. Use returns, refunds and reversals to correct posted transactions. Transfers move money between accounts without changing profit.
- Open **Reports & GST** for sales, purchases, stock, cash flow, profit, outstanding balances, trial balance, and tax summaries. GST reports are working papers. Use the GST Portal's workflows for return preparation. [GSTR-1 guide](https://tutorial.gst.gov.in/userguide/returns/Creation_of_Outward_Supplies_Return_in_GSTR-1.htm) · [GSTR-3B guide](https://tutorial.gst.gov.in/userguide/returns/Create_and_Submit_GSTR3B.htm)
- Print or download PDFs from posted documents and export statements and reports from the report pages. PDFs use local browser libraries.
- Queue WhatsApp content, then click **Open WhatsApp** when ready to share. The selected number and message leave HisabPro at that point. Confirm sending only after the message has been sent in WhatsApp. Use the PDF share action or attach the downloaded file manually.

## Install and work offline

Visit the production site while connected and wait for synchronization. Install via the browser menu on Chrome or Edge, or use **Add to Home Screen** in Safari on supported iPhones. Desktop loopback and private HTTPS provide secure browser contexts for the service worker. Keep one canonical URL on every device. Browser storage and installation are scoped to the exact origin.

Previously synchronized data and drafts can be used offline. Posted operations queue provisionally until MySQL validates them. The connection indicator opens pending operations and their error or conflict details. Use **Export pending** before clearing browser storage. iPhone and Android may suspend the app and delay synchronization until it is foregrounded again. [Synchronization design](docs/SYNC.md)

## Backup and recovery

Use **Backup & Restore** to create, verify, download, and restore a local signed archive. `npm run backup` performs the same snapshot from the desktop shell. For off-disk recovery, keep a verified archive and the storage root's `config/backup.key` on protected locally attached storage. The signing key permits recovery and does not encrypt the archive.

A restore requires typing `RESTORE`, creates a pre-restore backup, and starts a new synchronization epoch. Each client keeps its pending operations for review. If recovery is interrupted, read the server logs and check database health. The transaction rolls back failed restores. If a verified restore was committed in error, restore its pre-restore archive. [Database and recovery details](docs/DATABASE.md)

## Private access and Windows startup

Bind MySQL to loopback and keep port 3306 private. Set the canonical tailnet HTTPS origin in `ALLOWED_ORIGINS`, restrict Tailscale access to approved devices and HTTPS, and use Tailscale Serve from the desktop. Everyone with permitted network access can operate the ERP because it has no application login. The desktop, MySQL, and Express must be running for remote synchronization. Tailscale may use hosted coordination and encrypted relays. The ERP database and backup files remain local. [Private deployment](docs/DEPLOYMENT.md)

The Windows distribution is designed to use WinSW for automatic restart and Inno Setup for packaging. Install service prerequisites and build the installer on an authorized Windows build machine. [Windows packaging](deployment/windows/README.md)

## Repository and verification

- `src/` holds React routes, shared interface components, IndexedDB synchronization and exports.
- `shared/` holds exact currency and GST calculations, validation, phone handling and amount in words.
- `server/` holds Express, migrations, MySQL business posting, reports, recovery, and tests.
- `public/` contains the manifest, icons, and source service worker. Vite stamps the manifest of cached assets.
- `deployment/windows/` provides service scripts, WinSW XML and installer source.
- `reference/` contains the original visual and workflow reference.

Run `npm test` for unit tests. Supply an isolated MySQL test instance to run the complete integration test. Run the Edge or Chrome browser smoke suite after a production build. [Test commands](docs/TESTING.md) · [Implementation status and limitations](BUILD_PROGRESS.md)

For a database error, confirm the MySQL service, local credentials and migration status. For stale records, open pending operations and synchronize. For private HTTPS errors, verify the exact URL, allowed origin, Tailscale Serve status and tailnet policy. Changing origins creates a separate offline store.
