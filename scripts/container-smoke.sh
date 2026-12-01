#!/bin/sh
# Docker 이미지 없이 컨테이너 실행 명령(CMD)·헬스체크·정책 페이지를 확인하는 스모크 테스트.
set -u

ROOT="/tmp/pinmap-docker-sim"
rm -rf "$ROOT"
mkdir -p "$ROOT"
cp -r app "$ROOT/app"

export INSTA_PLACE_DB="$ROOT/pinmap.db"
export GEOCODE_PROVIDER=offline
export PORT=8123

cd "$ROOT"
python3 -m uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" > "$ROOT/server.log" 2>&1 &
PID=$!

for i in $(seq 1 40); do
  if curl -sf "http://127.0.0.1:8123/api/health" >/dev/null 2>&1; then break; fi
  sleep 0.5
done

echo "server pid=$PID"
for path in /api/health /privacy /terms /support /openapi.json /static/app.css; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8123$path")
  echo "  $path -> $code"
done
echo "health body: $(curl -s http://127.0.0.1:8123/api/health)"

echo "--- Dockerfile HEALTHCHECK one-liner:"
python3 -c "import os, sys, urllib.request; port = os.environ.get('PORT', '8000'); sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:' + port + '/api/health', timeout=4).status == 200 else 1)"
echo "  exit=$?"

echo "--- policy page sanity:"
curl -s http://127.0.0.1:8123/privacy | grep -c "개인정보 처리방침" | sed 's/^/  privacy title matches: /'
curl -s http://127.0.0.1:8123/support | grep -o "mailto:[^\"']*" | head -1 | sed 's/^/  support mailto: /'

kill "$PID" 2>/dev/null
wait "$PID" 2>/dev/null
echo "--- server log tail:"
tail -4 "$ROOT/server.log"
