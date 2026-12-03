param([switch]$CheckOnly,[switch]$PauseAnalysisWorker)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$python=Join-Path $root '.venv\Scripts\python.exe'
if(-not(Test-Path -LiteralPath $python)){throw 'Create .venv and install requirements-dev.txt first.'}
if($CheckOnly){Write-Output 'API launcher paths OK; no secrets generated and no server started.';exit 0}
Add-Type -AssemblyName System.Security.Cryptography.ProtectedData
$private=Join-Path $root '.local-dev'
New-Item -ItemType Directory -Force -Path $private|Out-Null
$protectedFile=Join-Path $private 'auth-signing.dpapi'
if(-not(Test-Path -LiteralPath $protectedFile)){
  $bytes=[Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
  $encrypted=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
  [IO.File]::WriteAllBytes($protectedFile,$encrypted)
}
$protected=[IO.File]::ReadAllBytes($protectedFile)
$plain=[Security.Cryptography.ProtectedData]::Unprotect($protected,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
$env:PINMAP_AUTH_SECRET=[Convert]::ToBase64String($plain)
$env:PINMAP_AUTH_REQUIRED='true'
$env:PINMAP_ALLOW_GUEST_LOGIN='true'
$env:PINMAP_ANALYSIS_WORKER_ENABLED=if($PauseAnalysisWorker){'false'}else{'true'}
$env:DATABASE_URL=''
$env:INSTA_PLACE_DB=Join-Path $private 'places.sqlite'
$env:GEOCODE_PROVIDER='offline'
$env:GEOCODE_NOMINATIM='0'
# Local review never inherits paid/external extraction credentials.
$env:OPENAI_API_KEY=''
$env:KAKAO_REST_API_KEY=''
$env:NAVER_CLIENT_ID=''
$env:NAVER_CLIENT_SECRET=''
Set-Location -LiteralPath $root
& $python -m uvicorn app.main:app --host 127.0.0.1 --port 8767 --no-access-log
exit $LASTEXITCODE
