# Non-destructive local verification script for TrustDrive (never reads or modifies .env files)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

Write-Host "=== Checking Prerequisites ==="
node -v
npm -v

Write-Host "=== Checking Backend Typecheck & Build ==="
Push-Location (Join-Path $root "backend")
npm run typecheck
npm run build
if (-not (Test-Path ".\dist\src\server.js")) {
  throw "Expected backend build output .\dist\src\server.js was not found."
}
Pop-Location

Write-Host "=== Checking Frontend Typecheck & Build ==="
Push-Location (Join-Path $root "frontend")
npx tsc --noEmit
npm run build
if (-not (Test-Path ".\dist\index.html")) {
  throw "Expected frontend build output .\dist\index.html was not found."
}
Pop-Location

Write-Host "All local prerequisite, typecheck, and build checks passed."
