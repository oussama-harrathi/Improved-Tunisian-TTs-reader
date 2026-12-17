@echo off
setlocal
set "NODE_OPTIONS="
if "%~1"=="--smoke" (
  "%~dp0.tools\node-v24.24.0-win-x64\node.exe" "%~dp0scripts\off-air.js" --smoke
) else (
  "%~dp0.tools\node-v24.24.0-win-x64\node.exe" "%~dp0scripts\off-air.js"
)
exit /b %errorlevel%
