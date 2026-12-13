#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
Start-Service -Name HisabPro
(Get-Service -Name HisabPro).WaitForStatus('Running',[TimeSpan]::FromSeconds(30))
