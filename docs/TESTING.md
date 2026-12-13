# Tests

`npm test` runs exact calculation, journal, stock, allocation and WhatsApp unit checks. Its integration scenario is enabled only with a separate loopback MySQL port. Tests create a unique database with a `hisabpro_test_` prefix and a separate folder below `.local-test`. Port 3306 is refused. No existing business database is selected, truncated or reset.

To use an installed MySQL executable without creating a service, give it a new, empty workspace-local data directory. On Windows, run the last command in a dedicated test terminal and use a second terminal to run the tests. Using an insecure initialization is only for a disposable, loopback-only test instance. Shut it down once finished.

```powershell
$mysqlBin = 'C:\Program Files\MySQL\MySQL Server 8.0\bin'
$testData = Join-Path (Get-Location) '.local-test\mysql'
& "$mysqlBin\mysqld.exe" --no-defaults --initialize-insecure "--basedir=$mysqlBin\.." "--datadir=$testData" --console
& "$mysqlBin\mysqld.exe" --no-defaults "--basedir=$mysqlBin\.." "--datadir=$testData" --bind-address=127.0.0.1 --port=33307 --mysqlx=OFF --console
```

```powershell
$env:HP_TEST_MYSQL_PORT = '33307'
npm test
npm run build
$env:HP_TEST_BROWSER = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
npm run test:browser
```

Set `HP_TEST_MYSQL_USER` and `HP_TEST_MYSQL_PASSWORD` when the isolated instance requires a separate test login. Browser QA uses the installed Edge or Chromium binary and opens a separate headless browser profile. The suites listen on loopback ports 33309 and 33310. Test browser data and PDFs stay in the ignored test workspace.

The isolated MySQL scenario covers creation, openings, purchase and sale posting, partial and full collections, returns, payment reversal, expenses, transfers, balanced journals, reports, concurrency, idempotent replay, stale versions, backup verification and restore epoch changes. Browser coverage includes route loads, responsive dashboard layout, party creation, an invoice PDF and offline draft replay. Deployment-level checks still require the actual private network and distribution machine.
