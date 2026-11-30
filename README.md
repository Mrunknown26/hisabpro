# HisabPro — Sprint 1 developer preview

A self-hosted React PWA foundation. MySQL is authoritative; IndexedDB stores a party directory and queued creates. All 11 navigation sections exist, but only party creation/list/search and basic synchronization are implemented. No financial posting is enabled. Do not enter real business data yet.

## Windows setup
Install Node.js 22+ and MySQL Server 8.x locally. Open MySQL Workbench as an administrator and execute `server/schema.sql`. Create a dedicated local database account using your own strong password:

```sql
CREATE USER 'hisabpro_user'@'127.0.0.1' IDENTIFIED BY 'replace_with_your_own_strong_password';
GRANT SELECT, INSERT, UPDATE, DELETE ON hisabpro.* TO 'hisabpro_user'@'127.0.0.1';
```

From the extracted project folder in PowerShell:

```powershell
Copy-Item .env.example .env
npm install
```

Edit `.env` with your database password. In one terminal run `npm run server`; in another run `npm run dev`. Open http://localhost:5173. Development and production use different browser origins, so their IndexedDB data is separate. Use production mode for offline testing.

## Production-style local preview
Stop the development servers, then run:

```powershell
npm run build
npm start
```

Open http://localhost:3000. The service worker caches the application shell after first load. Add a test party, stop the server, add another party offline, restart the server, and click the synchronization button. Confirm both records in MySQL (`SELECT * FROM hisabpro.parties;`). Clearing browser data before synchronization deletes queued records. Test with fictional data only.

## Scope and security
This preview binds to loopback. Do not expose it with Tailscale Serve or port forwarding: authentication and device authorization are not implemented yet. No MySQL port should be exposed. Sync is create-only, full directory pull, idempotent operation IDs; edit/delete, conflict UI, multi-device testing, incremental cursors, accounting ledger, GST, backup/recovery, installer and Windows service remain future work. No cloud runtime services are used. npm installation requires dependency downloads unless cached. Original HTML could not be retrieved during this turn, so visual parity is not verified.

## Verification status
JavaScript syntax checks can be run with `node --check server/index.js`, `node --check src/db.js`, and `node --check public/sw.js`. A dependency install, production build, browser and MySQL integration test are required before relying on this preview.
