#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$service = Get-Service -Name HisabPro -ErrorAction SilentlyContinue
if (-not $service) { return }
& (Join-Path $PSScriptRoot 'stop-service.ps1')
$wrapper = Join-Path (Split-Path (Split-Path $PSScriptRoot)) 'HisabProService.exe'
& $wrapper uninstall
if ($LASTEXITCODE -ne 0) { throw 'WinSW service removal failed.' }
Write-Host 'HisabPro service removed. MySQL and ProgramData are preserved.'
