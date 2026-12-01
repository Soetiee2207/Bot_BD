$ErrorActionPreference = "Stop"

$TaskName = "Bot_HRMB_AutoStart"
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$LauncherVbs = Join-Path $PSScriptRoot "launch-hidden.vbs"
$EntryFile = Join-Path $ProjectRoot "dist\server.js"
$FrontendEntryFile = Join-Path $ProjectRoot "frontend\dist\index.html"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Khong tim thay Node.js. Hay cai Node.js >= 22 truoc khi chay script nay."
  exit 1
}

if (-not (Test-Path $EntryFile)) {
  Write-Host "Chua thay dist/server.js, dang build backend..."
  Push-Location $ProjectRoot
  npm run build
  Pop-Location
}

if (-not (Test-Path $FrontendEntryFile)) {
  Write-Host "Chua thay frontend/dist/index.html, dang build frontend..."
  Push-Location $ProjectRoot
  npm run build:frontend
  Pop-Location
}

$Action = New-ScheduledTaskAction `
  -Execute "wscript.exe" `
  -Argument "//B //Nologo `"$LauncherVbs`"" `
  -WorkingDirectory $ProjectRoot

$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME

$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1)

if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $Action `
  -Trigger $Trigger `
  -Settings $Settings `
  -Description "Tu dong chay nen Bot_HRMB (Node.js) khi dang nhap Windows." | Out-Null

Start-ScheduledTask -TaskName $TaskName

Write-Host ""
Write-Host "Da cai dat tu dong khoi dong thanh cong! (Task: $TaskName)" -ForegroundColor Green
Write-Host "- Moi lan mo may va dang nhap Windows, Bot_HRMB se tu chay an duoi nen."
Write-Host "- Giao dien Admin: http://localhost:3000"
Write-Host "- File log (gioi han <= 2MB): $ProjectRoot\data\server.log"
