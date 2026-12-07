# Registers the Codex agent as a Windows scheduled task that starts at logon, and re-checks every 5 minutes
# so it comes back by itself if it is stopped (closed window, Ctrl+C, crash, sleep). Only one copy ever runs.
# Run from the project folder in PowerShell:   powershell -ExecutionPolicy Bypass -File scripts\install-codex-agent.ps1
# Remove it with:                               Unregister-ScheduledTask -TaskName "Dashboard Codex agent" -Confirm:$false

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root ".env.codex-agent"
if (-not (Test-Path $envFile)) {
  Write-Error "Create $envFile first (copy .env.codex-agent.example and fill in DASHBOARD_URL and INGEST_TOKEN)."
}
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
New-Item -ItemType Directory -Force (Join-Path $root "data") | Out-Null
$logFile = Join-Path $root "data\codex-agent.log"

$action = New-ScheduledTaskAction -Execute "cmd.exe" `
  -Argument "/c `"`"$npm`" run codex:agent >> `"$logFile`" 2>&1`"" `
  -WorkingDirectory $root
$atLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
# Watchdog: fires every 5 minutes; if the agent is already running the new start is ignored (IgnoreNew).
$watchdog = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
  -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration ([TimeSpan]::FromDays(3650))
$trigger = @($atLogon, $watchdog)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -Hidden `
  -StartWhenAvailable -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName "Dashboard Codex agent" -Action $action -Trigger $trigger -Settings $settings `
  -Description "Pushes Codex automation runs to the dashboard" -Force | Out-Null
Start-ScheduledTask -TaskName "Dashboard Codex agent"
Write-Host "Installed and started. Log: $logFile"
