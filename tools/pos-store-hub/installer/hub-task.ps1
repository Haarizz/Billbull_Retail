# Registers (or removes) the scheduled task that runs the Store Hub as SYSTEM from boot.
# schtasks /Create cannot do this safely: its tasks stop after 72 hours by default.
param(
  [string]$Exe,
  [string]$DataDir,
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$name = 'BillBull Store Hub'

if ($Remove) {
  Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  exit 0
}

$log = Join-Path $DataDir 'hub.log'
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\cmd.exe" `
  -Argument ('/d /c ""{0}" run >> "{1}" 2>&1"' -f $Exe, $log)
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
  -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $name
