@echo off
setlocal
cd /d "%~dp0.."

rem Prevent duplicate instance if port 3000 is already listening
netstat -ano | findstr /R /C:":3000 .*LISTENING" >nul 2>&1
if %ERRORLEVEL%==0 (
  exit /b 0
)

if not exist "data" mkdir "data"

rem Rotate log files if larger than 10 MB to keep disk usage bounded
call :rotate_log "data\server.log"
call :rotate_log "data\server.err.log"

where node >nul 2>&1
if %ERRORLEVEL%==0 (
  set "NODE_EXE=node"
) else (
  set "NODE_EXE=D:\Appdata\nodejs\node.exe"
)

"%NODE_EXE%" dist\server.js >> "data\server.log" 2>> "data\server.err.log"
exit /b %ERRORLEVEL%

:rotate_log
if exist "%~1" (
  for %%A in ("%~1") do (
    if %%~zA GTR 10485760 (
      move /y "%~1" "%~1.old" >nul 2>&1
    )
  )
)
exit /b 0
