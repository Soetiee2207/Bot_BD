$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $ProjectRoot

$DataDir = Join-Path $ProjectRoot "data"
if (-not (Test-Path $DataDir)) {
  New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}

# Keep log file capped at 2 MB so disk usage never grows unbounded
$LogFile = Join-Path $DataDir "server.log"
if (Test-Path $LogFile) {
  $sizeBytes = (Get-Item $LogFile).Length
  if ($sizeBytes -gt 2MB) {
    Clear-Content -Path $LogFile
  }
}

$EntryFile = Join-Path $ProjectRoot "dist\server.js"
if (-not (Test-Path $EntryFile)) {
  "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] ERROR: dist/server.js not found. Run 'npm run build' first." | Out-File -FilePath $LogFile -Append -Encoding utf8
  exit 1
}

# Fallback for Windows machines missing VC++ Redistributable in System32 (needed by @node-rs/argon2)
if ((-not (Test-Path "$env:SystemRoot\System32\vcruntime140.dll")) -or (-not (Test-Path "$env:SystemRoot\System32\vcruntime140_1.dll"))) {
  $edgeAppDir = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application"
  if (Test-Path $edgeAppDir) {
    $vcDir = Get-ChildItem -Path $edgeAppDir -Directory -ErrorAction SilentlyContinue |
      Where-Object { Test-Path (Join-Path $_.FullName "vcruntime140_1.dll") } |
      Sort-Object Name -Descending |
      Select-Object -First 1 -ExpandProperty FullName
    if ($vcDir) {
      $env:PATH = "$vcDir;$env:PATH"
    }
  }
}

$NodeCmd = (Get-Command node -ErrorAction Stop).Source
& $NodeCmd $EntryFile *>> $LogFile
