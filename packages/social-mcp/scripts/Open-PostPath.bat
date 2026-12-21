@echo off
setlocal
title PostPath by 1stStep.ai
cd /d "%~dp0\.."
where node >nul 2>nul
if errorlevel 1 (
  echo PostPath requires Node.js 20 or newer from https://nodejs.org
  exit /b 1
)
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)"
if errorlevel 1 (
  echo PostPath requires Node.js 20 or newer.
  exit /b 1
)
if not exist node_modules (
  call npm ci
  if errorlevel 1 exit /b 1
)
node bin\social-mcp.js app %*
exit /b %ERRORLEVEL%
