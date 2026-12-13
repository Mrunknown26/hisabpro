# Windows build and installation

## Prerequisites

- A 64-bit Windows desktop with Node.js 22.13 or later and MySQL 8 installed separately.
- A dedicated local MySQL account and initialized database. Grant migration privileges for setup or updates. Review [the repository setup instructions](../../README.md).
- An official signed WinSW x64 release, verified against its published hash and appropriate for the deployment platform. Put it into the installer bundle as `HisabProService.exe`. The service script expects WinSW commands `install`, `refresh`, and `uninstall`. [WinSW releases](https://github.com/winsw/winsw/releases)
- Inno Setup with ISCC on the build machine. [Inno Setup](https://jrsoftware.org/isinfo.php)

## Build the installer

From the repository root, assemble a new bundle in a clean workspace directory. The example uses the ignored `.local-test/installer-bundle` directory. Keep credentials, database directories, archives, reference data and private keys out of the bundle.

```powershell
npm ci
npm run build
$bundle = Join-Path (Get-Location) '.local-test\installer-bundle'
New-Item -ItemType Directory -Path $bundle
Copy-Item -Recurse -Path dist,server,shared,deployment,package.json,package-lock.json,.env.example -Destination $bundle
npm ci --omit=dev --prefix $bundle
Copy-Item -LiteralPath 'C:\verified-tools\WinSW-x64.exe' -Destination (Join-Path $bundle 'HisabProService.exe')
ISCC.exe "/DBundle=$bundle" deployment\windows\installer.iss
```

Review the generated installer and sign the release using your release certificate. The source expects the installed MySQL and Node.js prerequisites. MySQL has GPL and commercial distribution options. Review Oracle's terms before bundling MySQL, include the applicable license notices for Node.js dependencies and WinSW, and review Inno Setup's commercial licensing. [MySQL redistribution](https://www.mysql.com/about/legal/licensing/oem/) ? [Inno Setup commercial licensing](https://jrsoftware.org/inno-setup/purchase)

## Install and start

1. Run the installer as an administrator. It copies application files and creates a desktop shortcut to the default local origin. It also prepares protected `%ProgramData%\HisabPro` folders.
2. Edit `%ProgramData%\HisabPro\config\.env` with the desktop MySQL credentials, port, backup path and approved HTTPS origin.
3. Open an elevated PowerShell. Run `& "C:\Program Files\HisabPro\deployment\windows\install.ps1"`. The script checks Node.js and MySQL, migrates the database, registers WinSW and starts the service under LocalService.
4. Verify `/api/health` in the browser and open the shortcut. The service starts automatically after reboot and restarts on failure. Logs rotate in `%ProgramData%\HisabPro\logs`.

If your backup directory is on an attached drive, give the LocalService identity access to the chosen directory. If the port differs from 3000, change the shortcut location. For daily use, start from the shortcut or the private HTTPS origin.

## Updates and removal

Before an upgrade, create and verify a local backup and have devices review pending operations. The installer stops the existing service before copying new program files. Run `install.ps1` again to check prerequisites, apply migrations and restart. Revoke migration privileges once validated. Preserve the existing configuration and storage. The admin start and stop scripts control the installed service.

Uninstallation stops and removes the Windows service and leaves MySQL, archives, attachments and ProgramData intact. Verify upgrade and uninstall on a deployment test machine before distribution.
