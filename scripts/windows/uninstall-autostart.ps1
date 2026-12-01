$ErrorActionPreference = "Stop"

$TaskName = "Bot_HRMB_AutoStart"

if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Da go bo tac vu tu dong khoi dong ($TaskName)." -ForegroundColor Green
} else {
  Write-Host "Khong tim thay tac vu $TaskName." -ForegroundColor Yellow
}
