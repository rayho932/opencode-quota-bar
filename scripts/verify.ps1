$ErrorActionPreference = "Stop"

Write-Host "[verify] 1/4 Secret hygiene check..."
$secretFiles = Get-ChildItem -Recurse -File -Force -ErrorAction SilentlyContinue |
  Where-Object {
    $_.FullName -notmatch '\\(node_modules|\.git|dist)\\' -and
    ($_.Name -match '^\.env(\..+)?$' -and $_.Name -ne '.env.example' -or $_.Extension -in @('.pem', '.key'))
  }
if ($secretFiles) {
  Write-Error "Forbidden secret files detected: $($secretFiles.FullName -join ', ')"
  exit 1
}

$sourceFiles = Get-ChildItem -Path "src", "test" -Recurse -File -ErrorAction SilentlyContinue
foreach ($f in $sourceFiles) {
  $content = Get-Content -Path $f.FullName -Raw -ErrorAction SilentlyContinue
  if ($content -match '(sk-[A-Za-z0-9]{20,}|oc_sk_[A-Za-z0-9]{16,})') {
    Write-Error "Potential hardcoded API key detected in $($f.FullName)"
    exit 1
  }
}

Write-Host "[verify] 2/4 TypeScript typecheck..."
npm run typecheck
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[verify] 3/4 Build OpenCode Desktop GUI bundle..."
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if (-not (Test-Path "dist\gui-experimental.cjs")) {
  Write-Error "Expected dist\gui-experimental.cjs was not generated."
  exit 1
}

Write-Host "[verify] 4/4 Run unit tests..."
npm test
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[verify] ALL CHECKS PASSED."
