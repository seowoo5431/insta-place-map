#!/usr/bin/env bash
# 땅콩 0.2.0 (1731 · 소스 101c8ea) iOS 시뮬레이터 화면 캡처 — 무료 GitHub macOS 러너용 QA 스크립트.
#
# 왜 이렇게 만들었나
# - 맥 하드웨어 없이 GitHub 무료 표준 macOS 러너(macos-26)에서 iOS 시뮬레이터용 무서명(ad hoc)
#   Release .app 을 굽고, 게스트(`둘러보기`) 흐름으로 주요 화면을 캡처한다.
# - 저장소가 PUBLIC 이므로 비밀값(토큰·키·비밀번호·개인정보)을 쓰지 않는다. 코드 서명·EAS·
#   TestFlight·제출 없음. 로그인도 하지 않고 게스트 세션만 만든다(장소 저장·수정 같은 실서버 쓰기 없음).
# - 소스는 handoff/pickle-20261205 의 101c8ea 그대로다. 이 브랜치에는 QA 파일만 더해져 있고,
#   첫 단계에서 그 사실을 git 으로 확인한다.
# - 실제 작업(빌드·시뮬레이터 캡처·로그 정리)이 모두 이 스크립트에 있어, 워크플로 파일
#   (.github/workflows/qa-ios-simulator.yml)은 이 스크립트를 부르기만 한다.
#   (Pickle GitHub App 에 workflows 권한이 없어 워크플로 파일은 브라우저로 한 번 올린다.)
#
# 출력: $RUNNER_TEMP/ios-sim-1731-out/ (스크린샷·로그·summary.md·.app.zip)

set -euo pipefail

EXPECTED_SOURCE_SHA="${EXPECTED_SOURCE_SHA:-101c8ea56d0d8019e08c96d803020ee7fc4078ba}"
SIM_APP_ID="com.seowoo.pinmap"
PROD_API="https://pinmap-api.onrender.com"
export CI=1 EXPO_NO_TELEMETRY=1 PINMAP_UPDATES_DISABLED=true PINMAP_ADMOB_ENABLED=false PINMAP_AD_FREE_SALE=off

WS="${GITHUB_WORKSPACE:-$(pwd)}"
RT="${RUNNER_TEMP:-/tmp}"
OUT="$RT/ios-sim-1731-out"
WORK="$RT/ios-sim-1731-work"
rm -rf "$OUT" "$WORK"
mkdir -p "$OUT/shots" "$OUT/crashes" "$WORK"

say() { echo "[qa1731] $*"; }
group() { echo "::group::$*"; }
endgroup() { echo "::endgroup::"; }

# 화면 필름: UI 테스트가 XCUITest idle 대기로 멈춰도 호스트에서 simctl 로 화면을 주기적으로 찍어 둔다.
# 앱 프로세스 CPU 도 함께 적어 멈춤이 무한루프인지 유휴인지 구분한다.
start_film() {
  mkdir -p "$OUT/film"
  rm -f "$WORK/film.stop"
  : > "$OUT/film/times.txt"
  : > "$OUT/film/cpu.txt"
  (
    i=0
    while [ ! -f "$WORK/film.stop" ]; do
      i=$((i+1))
      ts=$(date -u +%H:%M:%S)
      name=$(printf '%s/f-%03d.png' "$OUT/film" "$i")
      ( xcrun simctl io "$SIM_UDID" screenshot "$name" >/dev/null 2>&1 ) &
      sp=$!
      for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do kill -0 "$sp" 2>/dev/null || break; sleep 1; done
      if kill -0 "$sp" 2>/dev/null; then
        kill "$sp" 2>/dev/null || true
        rm -f "$name"
        echo "$ts f-$i TIMEOUT" >> "$OUT/film/times.txt"
      else
        echo "$ts f-$i" >> "$OUT/film/times.txt"
      fi
      {
        echo "--- $ts"
        ps -axo pid,%cpu,rss,command | grep -E "ttangkong-sim-1731|com\.seowoo\.pinmap" | grep -v grep || true
      } >> "$OUT/film/cpu.txt" 2>/dev/null || true
      sleep 2
    done
  ) &
  FILM_PID=$!
}
stop_film() {
  touch "$WORK/film.stop" 2>/dev/null || true
  wait "${FILM_PID:-}" 2>/dev/null || true
  # 필름 PNG 는 커서(장당 ~1MB) JPEG(폭 900)로 줄여 남긴다.
  for f in "$OUT"/film/f-*.png; do
    [ -f "$f" ] || continue
    sips -Z 900 -s format jpeg -s formatOptions 55 "$f" --out "${f%.png}.jpg" >/dev/null 2>&1 || true
    rm -f "$f"
  done
}

# ---------------------------------------------------------------------------
group "Verify source is 101c8ea plus QA files only"
cd "$WS"
say "Checked out: $(git rev-parse HEAD)"
changed="$(git diff --name-only "$EXPECTED_SOURCE_SHA" HEAD -- . \
  ':(exclude).github/workflows/qa-ios-simulator.yml' \
  ':(exclude)qa/ios-sim-1731' \
  ':(exclude)qa/fixtures/start-ios-sim-1731.txt')"
if [ -n "$changed" ]; then
  echo "Unexpected changes against $EXPECTED_SOURCE_SHA:"
  echo "$changed"
  exit 1
fi
say "SOURCE_MATCHES_101c8ea (QA files only added)"
endgroup

# ---------------------------------------------------------------------------
group "Report toolchain"
if [ -d /Applications/Xcode_26.5.app/Contents/Developer ]; then
  sudo xcode-select -s /Applications/Xcode_26.5.app
fi
xcodebuild -version
xcrun --sdk iphonesimulator --show-sdk-version
xcrun simctl list runtimes | head -n 20
echo "node $(node --version)  npm $(npm --version)  pod $(pod --version)"
endgroup

cd "$WS/mobile"

# ---------------------------------------------------------------------------
group "Install mobile dependencies (npm ci)"
npm ci --no-audit --no-fund
endgroup

# ---------------------------------------------------------------------------
group "Expo prebuild (iOS, no install) and check build config"
if [ -n "${V_NAVER_MAP:-}" ]; then export EXPO_PUBLIC_NAVER_MAP_CLIENT_ID="$V_NAVER_MAP"; fi
npx --no-install expo config --type public --json > "$WORK/qa-expo-config.json"
node - "$WORK/qa-expo-config.json" "$WORK/qa-expo-config-summary.json" "$SIM_APP_ID" <<'NODE'
const fs = require('fs');
const x = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const info = {
  name: x.name,
  version: x.version,
  iosBundleId: x.ios && x.ios.bundleIdentifier,
  updatesEnabled: x.updates ? x.updates.enabled : null,
  apiBaseUrl: (x.extra && x.extra.apiBaseUrl) || '(production default)',
  naverMapEnabled: x.extra ? x.extra.naverMapEnabled : null,
  admobEnabled: x.extra ? x.extra.admobEnabled : null,
  adFreeSaleEnabled: x.extra ? x.extra.adFreeSaleEnabled : null,
};
fs.writeFileSync(process.argv[3], JSON.stringify(info, null, 2));
console.log(JSON.stringify(info));
if (info.iosBundleId !== process.argv[4]) { console.error('bundle id mismatch'); process.exit(1); }
if (info.updatesEnabled !== false) { console.error('updates should be disabled'); process.exit(1); }
if (info.apiBaseUrl !== '(production default)') { console.error('unexpected api base'); process.exit(1); }
NODE
npx --no-install expo prebuild --platform ios --no-install
ls -la ios | head -n 20
endgroup

# ---------------------------------------------------------------------------
group "CocoaPods pod install"
(cd ios && pod install)
endgroup

# ---------------------------------------------------------------------------
group "Build ad hoc signed iOS Simulator app (Release)"
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
ws="$(find ios -maxdepth 1 -name '*.xcworkspace' -print -quit)"
test -n "$ws"
scheme="$(basename "$ws" .xcworkspace)"
say "Workspace: $ws  Scheme: $scheme"
if ! xcodebuild -workspace "$ws" -scheme "$scheme" -configuration Release -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$WORK/sim-build" CODE_SIGN_IDENTITY="-" DEVELOPMENT_TEAM="" build \
  > "$WORK/sim-build.log" 2>&1; then
  grep -nEi 'error[: ]|failed|not found|missing|could not|unsupported' "$WORK/sim-build.log" | tail -n 100 || true
  tail -n 60 "$WORK/sim-build.log"
  cp "$WORK/sim-build.log" "$OUT/sim-build.log" || true
  exit 1
fi
tail -n 5 "$WORK/sim-build.log"
say "SIM_BUILD_OK"
endgroup

# ---------------------------------------------------------------------------
group "Stage ttangkong-sim-1731.app and zip for Appetize"
APP="$(find "$WORK/sim-build/Build/Products" -maxdepth 2 -name '*.app' -type d -print -quit)"
test -n "$APP"
echo "Built app: $APP"
mkdir -p "$WORK/stage"
STAGED="$WORK/stage/ttangkong-sim-1731.app"
rm -rf "$STAGED"
ditto "$APP" "$STAGED"
shopt -s nullglob
exts=("$STAGED"/PlugIns/*.appex)
echo "appex count: ${#exts[@]}"
test "${#exts[@]}" -ge 1
if [ -f "$STAGED/main.jsbundle" ]; then echo "EMBEDDED_JS_BUNDLE present ($(stat -f%z "$STAGED/main.jsbundle") bytes)"; else echo "EMBEDDED_JS_BUNDLE missing"; ls -la "$STAGED" | head -n 40; fi
codesign --verify "$STAGED" && echo "CODESIGN_ADHOC_VERIFIED"
id=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$STAGED/Info.plist")
ver=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$STAGED/Info.plist")
bno=$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$STAGED/Info.plist")
exe=$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$STAGED/Info.plist")
echo "app id=$id version=$ver build=$bno exe=$exe"
test "$id" = "$SIM_APP_ID"
APP_PATH="$STAGED"
APP_EXE="$exe"
APP_VERSION="$ver"
APP_BUILD="$bno"
du -sh "$STAGED"
# 2차: 아티팩트가 커서(86MB) 다운로드 프록시가 413 을 냈다 — .app.zip(44MB)은 산출물 폴더에 넣지 않는다.
# (앱 번들 자체는 STAGED 에 그대로 있고, 필요하면 다음 실행에서 아티팩트를 나눠 올린다.)
du -sh "$STAGED"
echo "app zip skipped (keeps artifact small)"
endgroup

# ---------------------------------------------------------------------------
group "Verify 101c8ea source markers and built ShareExtension.appex"
cd "$WS"
(
  echo "## 소스 표식 (101c8ea)"
  swift="mobile/plugins/ios-share/ShareViewController.swift"
  cjs="mobile/plugins/ios-share/withIosShare.cjs"
  grep -nF 'stack.translatesAutoresizingMaskIntoConstraints = false' "$swift"
  grep -nF 'titleLabel.topAnchor.constraint(equalTo: grabber.bottomAnchor, constant: 14)' "$swift"
  grep -nF 'subtitleLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 4)' "$swift"
  grep -nF 'grabber.topAnchor.constraint(equalTo: card.topAnchor, constant: 8)' "$swift"
  custom_buttons="$(grep -cF 'UIButton(type: .custom)' "$swift" || true)"
  echo "custom_buttons=$custom_buttons"
  test "$custom_buttons" -ge 2
  if grep -nF '.underlineStyle' "$swift"; then echo 'UNDERLINE_STYLE_FOUND'; exit 1; fi
  echo 'underline_style=absent'
  grep -nF 'extension.NSExtensionAttributes.NSExtensionShareWantsFullScreenPresentation = true' "$cjs"
  grep -nF 'LOGIN_BADGE = ' mobile/src/components/splash/loginArt.ts
  grep -nF "'mark'" mobile/src/components/splash/splashTiming.ts
  echo "revealStarted_lines=$(grep -cF 'revealStarted' mobile/src/screens/LoginScreen.tsx || true)"
  echo 'SOURCE_MARKERS_OK'

  echo "## 빌드된 앱 확장"
  shopt -s nullglob
  exts=("$APP_PATH"/PlugIns/*.appex)
  echo "appex_paths=${exts[*]}"
  test "${#exts[@]}" -ge 1
  for appex in "${exts[@]}"; do
    echo "--- $appex"
    du -sh "$appex"
    ls -la "$appex" | head -n 30
    /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$appex/Info.plist"
    /usr/libexec/PlistBuddy -c 'Print :CFBundleDisplayName' "$appex/Info.plist"
    /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$appex/Info.plist"
    /usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$appex/Info.plist"
    /usr/libexec/PlistBuddy -c 'Print :NSExtension:NSExtensionAttributes:NSExtensionShareWantsFullScreenPresentation' "$appex/Info.plist"
    /usr/libexec/PlistBuddy -c 'Print :NSExtension:NSExtensionAttributes:NSExtensionActivationRule' "$appex/Info.plist" || true
    exe_name="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$appex/Info.plist")"
    bin="$appex/$exe_name"
    test -f "$bin"
    for s in '어떤 폴더에 저장할까요?' '내 장소에 저장' '새 폴더 만들기' '현재 장소를 분석하는 중입니다' '공유한 링크를 확인하고 있어요.' '앱에서 열기'; do
      hit="$(LC_ALL=C grep -a -cF "$s" "$bin" || true)"
      echo "APPEX_BINARY_STRING [$s] hits=$hit"
    done
  done
  if [ -f "$APP_PATH/main.jsbundle" ]; then
    python3 - "$APP_PATH/main.jsbundle" <<'PY'
"""JS 번들에 로그인 화면 문구가 들어갔는지(UTF-8 또는 Hermes UTF-16LE) 확인한다."""
import sys
data = open(sys.argv[1], 'rb').read()
for s in ['링크로 담는 맛집 지도', '둘러보기', '카카오로 시작하기']:
    print(f'BUNDLE_STRING [{s}] utf8={s.encode("utf-8") in data} utf16le={s.encode("utf-16-le") in data}')
PY
  else
    echo 'main.jsbundle missing'
  fi
  echo 'SHARE_EXT_CHECK_DONE'
) 2>&1 | tee "$OUT/share-ext-check.txt"
endgroup

# ---------------------------------------------------------------------------
group "Boot iPhone simulator and install the staged app"
xcrun simctl list devices available -j > "$WORK/sim.json"
UDID="$(python3 -c 'import json,sys; r=json.load(open(sys.argv[1]))["devices"]; print(next(d["udid"] for k in sorted(r,reverse=True) if ".iOS-" in k for d in r[k] if d.get("isAvailable") and d["name"].startswith("iPhone")))' "$WORK/sim.json")"
DEVNAME="$(python3 -c 'import json,sys; r=json.load(sys.stdin)["devices"]; u=sys.argv[1]; print(next(d["name"] for k in r for d in r[k] if d["udid"]==u))' "$UDID" < "$WORK/sim.json")"
echo "Simulator: $DEVNAME ($UDID)"
xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" -b
xcrun simctl install "$UDID" "$APP_PATH"
xcrun simctl status_bar "$UDID" override --time "09:41" --dataNetwork wifi --wifiMode active --wifiBars 3 --batteryState unplugged --batteryLevel 100 || true
SIM_UDID="$UDID"
SIM_DEVNAME="$DEVNAME"
endgroup

# ---------------------------------------------------------------------------
group "Build standalone UI test bundle for screenshots"
work="$WORK/ios-sim-screens"
mkdir -p "$work"
cp "$WS/qa/ios-sim-1731/SimScreensUITests.swift" "$work/"
cp "$WS/qa/ios-sim-1731/make_project.py" "$work/"
cd "$work"
python3 make_project.py
plutil -lint SimScreensUITests.xcodeproj/project.pbxproj
if ! xcodebuild -list -project SimScreensUITests.xcodeproj > project-list.log 2>&1; then cat project-list.log; exit 1; fi
grep -q SimScreensUITests project-list.log
ui=(xcodebuild -project SimScreensUITests.xcodeproj -scheme SimScreensUITests -destination "id=$SIM_UDID" -derivedDataPath "$work/ui-build" -parallel-testing-enabled NO)
"${ui[@]}" build-for-testing > test-build.log 2>&1 || { tail -n 120 test-build.log; cp test-build.log "$OUT/" || true; exit 1; }
echo "UI_TEST_BUILD_OK"
endgroup

# ---------------------------------------------------------------------------
group "Warm production API and run guest browse UI test"
cd "$work"
# 무료 플랜 서버가 잠들어 있으면 첫 응답이 느리므로 미리 깨운다(읽기 전용 GET).
curl -fsS --max-time 90 "$PROD_API/api/health" >/dev/null && curl -fsS --max-time 60 "$PROD_API/api/health" >/dev/null && echo "API_WARM"
# 4차에서 테스트와 동시에 돌린 호스트 스크린샷(simctl io)이 시뮬레이터를 붙잡아
# xcodebuild 가 destination(시뮬레이터)을 못 찾는 일이 있었다 → 필름은 돌리지 않는다.
set +e
"${ui[@]}" test-without-building -only-testing:SimScreensUITests/SimScreensUITests/testGuestBrowseScreens \
  -resultBundlePath "$work/SimScreens.xcresult" > "$work/ui-tests.log" 2>&1
test_rc=$?
set -e
if [ "$test_rc" != "0" ] && grep -q "Unable to find a device matching" "$work/ui-tests.log"; then
  echo "MAIN_TEST_DESTINATION_RETRY"
  sleep 15
  xcrun simctl bootstatus "$SIM_UDID" -b || true
  rm -rf "$work/SimScreens.xcresult"
  set +e
  "${ui[@]}" test-without-building -only-testing:SimScreensUITests/SimScreensUITests/testGuestBrowseScreens \
    -resultBundlePath "$work/SimScreens.xcresult" > "$work/ui-tests.log" 2>&1
  test_rc=$?
  set -e
fi
echo "UI_TEST_EXIT=$test_rc" | tee "$work/ui-test-exit.txt"
grep -E '^(STEP|SHOT|TAB_|SYSTEM_ALERT|GUEST_BROWSE|COORD_TAP)' "$work/ui-tests.log" | tail -n 100 || true
tail -n 40 "$work/ui-tests.log" || true
mkdir -p "$work/runner-shots-main"
while IFS= read -r d; do
  [ -d "$d" ] && cp "$d"/*.png "$work/runner-shots-main/" 2>/dev/null || true
done < <(find "$HOME/Library/Developer/CoreSimulator/Devices/$SIM_UDID/data/Containers/Data/Application" -type d -name SimShots 2>/dev/null || true)
endgroup

# ---------------------------------------------------------------------------
group "Try add sheet from home (best effort)"
cd "$work"
set +e
"${ui[@]}" test-without-building -only-testing:SimScreensUITests/SimScreensUITests/testAddSheetFromHome \
  -resultBundlePath "$work/AddSheet.xcresult" > "$work/add-ui-tests.log" 2>&1
add_rc=$?
set -e
echo "ADD_UI_TEST_EXIT=$add_rc" | tee "$work/add-ui-test-exit.txt"
grep -E '^(ADD_STEP|ADD_SHEET_DONE|SHOT |COORD_TAP)' "$work/add-ui-tests.log" | tail -n 60 || true
tail -n 30 "$work/add-ui-tests.log" || true
mkdir -p "$work/runner-shots-add"
while IFS= read -r d; do
  [ -d "$d" ] && cp "$d"/*.png "$work/runner-shots-add/" 2>/dev/null || true
done < <(find "$HOME/Library/Developer/CoreSimulator/Devices/$SIM_UDID/data/Containers/Data/Application" -type d -name SimShots 2>/dev/null || true)
endgroup

# ---------------------------------------------------------------------------
group "Try iOS share extension from Safari (best effort)"
cd "$work"
set +e
"${ui[@]}" test-without-building -only-testing:SimScreensUITests/SimScreensUITests/testShareExtensionFromSafari \
  -resultBundlePath "$work/ShareSheet.xcresult" > "$work/share-ui-tests.log" 2>&1
share_rc=$?
set -e
echo "SHARE_UI_TEST_EXIT=$share_rc" | tee "$work/share-ui-test-exit.txt"
grep -E '^(SHARE_STEP|SHARE_EXTENSION_DONE|SHOT )' "$work/share-ui-tests.log" | tail -n 120 || true
tail -n 30 "$work/share-ui-tests.log" || true
mkdir -p "$work/runner-shots-share"
while IFS= read -r d; do
  [ -d "$d" ] && cp "$d"/*.png "$work/runner-shots-share/" 2>/dev/null || true
done < <(find "$HOME/Library/Developer/CoreSimulator/Devices/$SIM_UDID/data/Containers/Data/Application" -type d -name SimShots 2>/dev/null || true)
endgroup

# ---------------------------------------------------------------------------
group "Export screenshots and collect logs"
cd "$work"
mkdir -p exports exports-add exports-share
if [ -d SimScreens.xcresult ]; then
  xcrun xcresulttool export attachments --path SimScreens.xcresult --output-path "$work/exports" > export.log 2>&1 || echo "xcresulttool export attachments failed (see export.log)"
fi
if [ -d AddSheet.xcresult ]; then
  xcrun xcresulttool export attachments --path AddSheet.xcresult --output-path "$work/exports-add" > export-add.log 2>&1 || echo "xcresulttool export attachments (add) failed"
fi
if [ -d ShareSheet.xcresult ]; then
  xcrun xcresulttool export attachments --path ShareSheet.xcresult --output-path "$work/exports-share" > export-share.log 2>&1 || echo "xcresulttool export attachments (share) failed"
fi
SIMSHOTS_DIRS="$(printf '%s\n' "$work/runner-shots-main" "$work/runner-shots-add" "$work/runner-shots-share")"
export SIMSHOTS_DIRS
python3 "$WS/qa/ios-sim-1731/collect_shots.py" "$OUT/shots" "$work/exports" "$work/exports-add" "$work/exports-share" || echo "COLLECT_SHOTS_EMPTY"
xcrun simctl io "$SIM_UDID" screenshot "$OUT/host-final-screen.png" >/dev/null 2>&1 || true
xcrun simctl spawn "$SIM_UDID" log show --last 15m --style compact --predicate "process == \"$APP_EXE\"" > "$work/sim-app.log" 2>/dev/null || true
grep -nEi 'error|exception|fatal|unhandled|crash|NSURLError|TypeError|ReferenceError' "$work/sim-app.log" 2>/dev/null | head -n 300 > "$OUT/sim-app-errors.txt" || true
ls -lt "$HOME/Library/Logs/DiagnosticReports" 2>/dev/null | head -n 30 > "$OUT/crash-report-list.txt" || true
find "$HOME/Library/Logs/DiagnosticReports" -maxdepth 1 -type f -newermt '-40 minutes' -name '*.ips' -exec cp {} "$OUT/crashes/" \; 2>/dev/null || true
# 공유 확장 프로세스 로그도 남긴다(있으면).
xcrun simctl spawn "$SIM_UDID" log show --last 15m --style compact --predicate 'process CONTAINS "ShareExtension"' > "$work/share-ext.log" 2>/dev/null || true
grep -nEi 'error|exception|fatal|crash' "$work/share-ext.log" 2>/dev/null | head -n 100 > "$OUT/share-ext-log-errors.txt" || true
endgroup

# ---------------------------------------------------------------------------
{
  echo "# iOS 시뮬레이터 화면 캡처 (땅콩 0.2.0 / 1731 · 소스 101c8ea)"
  echo
  echo "- 소스 커밋: \`$EXPECTED_SOURCE_SHA\` (QA 브랜치 \`${GITHUB_REF_NAME:-local}\` @ \`${GITHUB_SHA:-local}\`)"
  echo "- 실행: ${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-seowoo5431/insta-place-map}/actions/runs/${GITHUB_RUN_ID:-0}"
  echo "- 러너: ${RUNNER_OS:-local} / $(xcodebuild -version 2>/dev/null | head -1)"
  echo "- 시뮬레이터: ${SIM_DEVNAME} (\`${SIM_UDID}\`)"
  echo "- 앱: \`$SIM_APP_ID\` ${APP_VERSION} (${APP_BUILD})"
  echo "- UI 테스트 종료 코드(게스트 둘러보기): $(sed -n 's/^UI_TEST_EXIT=//p' "$work/ui-test-exit.txt" 2>/dev/null || echo unknown)"
  echo "- 담기 시트 best effort 테스트 종료 코드: $(sed -n 's/^ADD_UI_TEST_EXIT=//p' "$work/add-ui-test-exit.txt" 2>/dev/null || echo unknown)"
  echo "- 공유 확장 best effort 테스트 종료 코드: $(sed -n 's/^SHARE_UI_TEST_EXIT=//p' "$work/share-ui-test-exit.txt" 2>/dev/null || echo unknown)"
  echo "- .app.zip: (아티팩트 크기 때문에 2차부터 산출물에 넣지 않음 — 앱 번들은 러너에서 빌드·서명·설치 검증됨)"
  echo
  echo "## Expo 빌드 설정"
  echo '```json'
  cat "$WORK/qa-expo-config-summary.json" 2>/dev/null || true
  echo '```'
  echo
  echo "## 스크린샷"
  echo '```'
  cat "$OUT/shots/shots-manifest.txt" 2>/dev/null || echo '(없음)'
  echo '```'
  echo
  echo "## UI 테스트 단계 기록"
  echo '```'
  grep -E '^(STEP|SHOT|TAB_|SYSTEM_ALERT|GUEST_BROWSE)' "$work/ui-tests.log" 2>/dev/null | tail -n 120 || true
  echo '```'
  echo
  echo "## 담기 시트 시도 기록 (best effort)"
  echo '```'
  grep -E '^(ADD_STEP|ADD_SHEET_DONE|SHOT |COORD_TAP)' "$work/add-ui-tests.log" 2>/dev/null | tail -n 60 || true
  echo '```'
  echo
  echo "## 호스트 필름 프레임 · CPU"
  echo '```'
  tail -n 30 "$OUT/film/times.txt" 2>/dev/null || true
  echo '--- cpu (앱 프로세스) ---'
  grep -E "ttangkong-sim-1731\.app/app|PinmapShareExtension" "$OUT/film/cpu.txt" 2>/dev/null | tail -n 30 || true
  echo '```'
  echo
  echo "## 공유 확장 시도 기록 (best effort)"
  echo '```'
  grep -E '^(SHARE_STEP|SHARE_EXTENSION_DONE|SHOT )' "$work/share-ui-tests.log" 2>/dev/null | tail -n 80 || true
  echo '```'
  echo
  echo "## 공유 확장·소스 점검"
  echo '```'
  cat "$OUT/share-ext-check.txt" 2>/dev/null || echo '(없음)'
  echo '```'
  echo
  echo "## 앱 로그 오류 후보 (상위 60줄)"
  echo '```'
  head -n 60 "$OUT/sim-app-errors.txt" 2>/dev/null || true
  echo '```'
} > "$OUT/summary.md"
cat "$OUT/summary.md" >> "${GITHUB_STEP_SUMMARY:-/dev/null}" || true

# 로그 파일을 산출물 폴더로 모은다.
cp "$work/ui-tests.log" "$work/add-ui-tests.log" "$work/share-ui-tests.log" "$work/test-build.log" "$work/project-list.log" "$work/export.log" "$OUT/" 2>/dev/null || true
cp "$work/export-add.log" "$work/export-share.log" "$OUT/" 2>/dev/null || true
gzip -c "$work/sim-app.log" > "$OUT/sim-app.log.gz" 2>/dev/null || true
gzip -c "$work/share-ext.log" > "$OUT/share-ext.log.gz" 2>/dev/null || true

# ---------------------------------------------------------------------------
group "Check UI test result and screenshot count"
rc="$(sed -n 's/^UI_TEST_EXIT=//p' "$work/ui-test-exit.txt" 2>/dev/null || true)"
shots=0
if [ -f "$OUT/shots/shots-manifest.txt" ]; then shots="$(wc -l < "$OUT/shots/shots-manifest.txt" | tr -d ' ')"; fi
echo "UI_TEST_EXIT=${rc:-unknown} SHARE_UI_TEST_EXIT=$share_rc SHOTS=${shots}"
endgroup
if [ "${rc:-1}" != "0" ]; then echo "::error::UI test exited non-zero (${rc:-unknown})"; exit 1; fi
if [ "${shots:-0}" -lt 2 ]; then echo "::error::Too few screenshots (${shots})"; exit 1; fi
say "QA_DONE"
