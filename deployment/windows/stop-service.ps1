#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$service = Get-Service -Name HisabPro -ErrorAction SilentlyContinue
if ($service -and $service.Status -ne 'Stopped') {
  Stop-Service -Name HisabPro
  $service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(60))
}
