param([switch]$CheckOnly,[string]$Device='emulator-5554')
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$mobile=Join-Path $root 'mobile'
$cli=Join-Path $mobile 'node_modules\expo\bin\cli'
$sdk=if($env:ANDROID_HOME){$env:ANDROID_HOME}elseif($env:ANDROID_SDK_ROOT){$env:ANDROID_SDK_ROOT}else{Join-Path $env:LOCALAPPDATA 'Android\Sdk'}
$adb=Join-Path $sdk 'platform-tools\adb.exe'
if(-not(Test-Path -LiteralPath $cli)){throw 'Run npm ci in mobile first.'}
if(-not(Test-Path -LiteralPath $adb)){throw 'Set ANDROID_HOME to an installed Android SDK.'}
if($CheckOnly){Write-Output 'Metro launcher paths OK; no adb changes and no Metro started.';exit 0}
& $adb -s $Device get-state
if($LASTEXITCODE -ne 0){throw 'Start an Android emulator first.'}
& $adb -s $Device reverse tcp:8767 tcp:8767
if($LASTEXITCODE -ne 0){throw 'API reverse failed.'}
& $adb -s $Device reverse tcp:8081 tcp:8081
if($LASTEXITCODE -ne 0){throw 'Metro reverse failed.'}
$env:EXPO_PUBLIC_API_BASE_URL='http://127.0.0.1:8767'
$env:PINMAP_REVIEW_BUILD='true'
$env:PINMAP_UPDATES_DISABLED='true'
Set-Location -LiteralPath $mobile
& node $cli start --dev-client --localhost --port 8081 --scheme exp+pinmap-review
exit $LASTEXITCODE
