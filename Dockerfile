# syntax=docker/dockerfile:1
# 핀맵 API 컨테이너 (issue #4).
#
# Render / Railway / Fly.io 무료 티어에 그대로 올리는 최소 이미지다.
# - 의존성은 requirements-postgres.txt(= requirements.txt + psycopg)로 설치한다.
#   무료 티어는 영구 디스크가 없어 SQLite 파일이 재배포마다 사라지므로, 운영은 Supabase 같은
#   PostgreSQL(DATABASE_URL)을 전제로 한다. SQLite만 쓸 때는 INSTA_PLACE_DB 경로에 볼륨을 붙인다.
# - 인증·결제 같은 운영 설정은 이미지가 아니라 환경변수로 넣는다(render.yaml 참고).

FROM python:3.12-slim AS public-venues
WORKDIR /catalog
# 공공데이터포털 2026년 3분기 원본. 실행 중에는 외부 호출 없이 색인만 읽는다.
ADD --checksum=sha256:c83b30e7a1d1144864a91d0e1818abf360f565972878d6e3c88d75ceafe2286a https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000007751774&fileDetailSn=1 /catalog/shops.zip
ADD --checksum=sha256:ceff684b8eb1dc9059b668ec56bc91d2a643997420733b2996a0bc5d8910f9c3 https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000007735984&fileDetailSn=1 /catalog/care.zip
COPY app/services/geo.py app/services/public_venues.py ./app/services/
COPY scripts/build_public_venues.py ./scripts/
RUN python -m scripts.build_public_venues /catalog/public_venues.sqlite --shops shops.zip --care care.zip

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PORT=8000 \
    INSTA_PLACE_DB=/data/pinmap.db

WORKDIR /app

# 1) 의존성 레이어: 코드만 바뀌면 이 레이어는 캐시를 그대로 쓴다.
COPY requirements.txt requirements-postgres.txt ./
RUN pip install --upgrade pip && pip install -r requirements-postgres.txt

# 2) 앱 코드(정적 웹 UI `app/static` 포함).
COPY app ./app

# 3) 비루트 사용자 + SQLite 볼륨 경로.
RUN useradd --create-home --uid 10001 pinmap \
    && mkdir -p /data \
    && chown -R pinmap:pinmap /data /app
COPY --from=public-venues --chown=pinmap:pinmap /catalog/public_venues.sqlite ./app/resources/public_venues.sqlite
USER pinmap

EXPOSE 8000

# `/api/health` 가 200 이 아니면 unhealthy. slim 이미지에는 curl 이 없어 python 표준 라이브러리로 확인한다.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import os, sys, urllib.request; port = os.environ.get('PORT', '8000'); sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:' + port + '/api/health', timeout=4).status == 200 else 1)"

# Render/Fly 는 PORT 를 주입한다. 없으면 8000.
CMD uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}
