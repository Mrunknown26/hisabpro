#Requires -RunAsAdministrator
param(
  [string] $AppRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [string] $Configuration,
  [switch] $PrepareOnly
)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:ProgramData 'HisabPro'
$configDirectory = Join-Path $root 'config'
$localConfiguration = Join-Path $configDirectory '.env'
New-Item -ItemType Directory -Force -Path $root | Out-Null
& icacls.exe $root /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not secure the HisabPro ProgramData directory.' }
foreach ($folder in @('config','documents','invoices','receipts','backups','logs')) {
  New-Item -ItemType Directory -Force -Path (Join-Path $root $folder) | Out-Null
}
if ($Configuration) {
  if (Test-Path -LiteralPath $localConfiguration) { throw 'Existing configuration is preserved. Edit it directly for any changes.' }
  Copy-Item -LiteralPath $Configuration -Destination $localConfiguration
}
if (-not (Test-Path -LiteralPath $localConfiguration)) {
  Copy-Item -LiteralPath (Join-Path $AppRoot '.env.example') -Destination $localConfiguration
  Write-Host "Configure the local MySQL account in $localConfiguration before starting the service."
  if ($PrepareOnly) { return }
  throw 'MySQL configuration is required.'
}
if ($PrepareOnly) { return }
$node = (Get-Command node.exe -ErrorAction Stop).Source
$nodeSupported = & $node -p "Number(process.versions.node.split('.')[0])>22 || (Number(process.versions.node.split('.')[0])===22 && Number(process.versions.node.split('.')[1])>=13)"
if ($nodeSupported -ne 'true') { throw 'Install Node.js 22.13 or later.' }
$wrapper = Join-Path $AppRoot 'HisabProService.exe'
if (-not (Test-Path -LiteralPath $wrapper)) { throw 'Supply the pinned WinSW executable as HisabProService.exe.' }
if (-not (Test-Path -LiteralPath (Join-Path $AppRoot 'dist\index.html'))) { throw 'Build the React production distribution.' }
if (-not (Test-Path -LiteralPath (Join-Path $AppRoot 'node_modules\mysql2'))) { throw 'Install production Node.js dependencies.' }
Push-Location -LiteralPath $AppRoot
try {
  & $node "--env-file=$localConfiguration" -e "import('mysql2/promise').then(async ({default:m})=>{ const c=await m.createConnection({host:process.env.DB_HOST||'127.0.0.1',port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME||'hisabpro',connectTimeout:5000}); await c.query('SELECT 1'); await c.end(); }).catch(e=>{console.error(e.code||'MYSQL_CONNECTION_FAILED'); process.exitCode=1;})"
} finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { throw 'Check the MySQL service, database and credentials.' }

$existing = Get-Service -Name HisabPro -ErrorAction SilentlyContinue
if ($existing -and $existing.Status -ne 'Stopped') {
  Stop-Service -Name HisabPro -ErrorAction Stop
  $existing.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(60))
}
& $node "--env-file=$localConfiguration" (Join-Path $AppRoot 'server\migrate.js')
if ($LASTEXITCODE -ne 0) { throw 'Database migration failed. Check the migration privileges and output.' }

[xml] $xml = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'winsw-config.xml')
$xml.service.executable = $node
$xml.Save((Join-Path $AppRoot 'HisabProService.xml'))
if (-not $existing) {
  & $wrapper install
  if ($LASTEXITCODE -ne 0) { throw 'WinSW service installation failed.' }
} else {
  & $wrapper refresh
  if ($LASTEXITCODE -ne 0) { throw 'WinSW service refresh failed.' }
}
Start-Service -Name HisabPro -ErrorAction Stop
$service = Get-Service -Name HisabPro
$service.WaitForStatus('Running',[TimeSpan]::FromSeconds(30))
Write-Host "HisabPro service started. Logs: $(Join-Path $root 'logs')"

