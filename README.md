# 🥜 땅콩 — 링크로 저장하는 장소 지도

> **피클 개발 인계 (2026-12-05):** iPhone·Android 최신 소스와 검증 상태는 [피클 인계 문서](docs/handoff/PICKLE-20261205.md)에서 확인하세요. Windows 로컬 실행은 [에뮬레이터 인계 문서](docs/handoff/WINDOWS-CODEX-20261203.md)를 참고하세요.


인스타·유튜브(쇼츠)·네이버 블로그·카카오맵·네이버 지도에서 본 맛집·카페를 **링크나 캡션 그대로 붙여넣으면** 가게명·지역·카테고리·대표 메뉴·태그·좌표로 정리해 **내 지도**에 쌓아 주고, **"오늘 뭐 먹지?"** 기분 칩으로 다시 꺼내 주는 1인용 앱의 MVP입니다.
App Store 출시를 목표로, 웹에서 먼저 완성하고 iOS 앱(Expo) + Share Extension으로 확장하는 구조입니다.

![땅콩 지도 화면](docs/preview.png)

> `docs/preview.png`는 실제 서버를 띄우고 Chromium(420×860, DPR 2)으로 캡처한 화면입니다. 지도는 OpenStreetMap 타일, 핀은 저장한 장소입니다.

---

## 1. 3단계 사용 흐름

1. **저장** — 인스타·유튜브·블로그·지도 링크 또는 캡션을 붙여넣고 `장소 추출`. (iOS에서는 공유 시트에서 바로)
2. **확인** — 서버가 만든 초안(가게명·지역·카테고리·메뉴·소개·태그·좌표)을 화면에서 고치고 저장.
3. **재발견** — 지도 핀/리스트에서 보고, 별점·방문 상태·한줄 메모를 남기고, 기분 칩(비 오는 날·달달한 게 땡길 때·혼자 가기 좋은 곳…)으로 추천받기.

## 2. 주요 기능

| 영역 | 내용 |
|---|---|
| 링크 추출 | 출처 판별(`source_platform`) → 인스타 `og:description`, 유튜브 제목·설명(쇼츠 포함), 네이버 블로그 제목·본문, 카카오/네이버 지도 공유 링크(장소 검색 API로 좌표 `exact` 확정), 일반 웹 JSON-LD. 캡션 휴리스틱(마커 `📍`·`상호명:`·`[지역] 이름`·따옴표·지역명 선두 등 7단계)은 공통으로 쓰고, 링크는 출처별로 정규화한다 |
| OpenAI 하이브리드 추출 | 규칙으로 **확실히 잡히면 AI를 부르지 않고**(`confidence >= 0.75` + `exact` 좌표, 0원), `이름 미확인`·낮은 신뢰도·근사 좌표일 때만 `gpt-6-luna`가 `{name, region, category, menus, summary, tags}`를 정밀 추출한 뒤 읽은 이름+지역으로 로컬 검색을 한 번 더 돌려 좌표를 맞춘다. 캡처는 `text_hint`가 없을 때 같은 모델의 **비전**으로 화면 글자를 읽는다. `OPENAI_API_KEY`가 없거나 오류·타임아웃(8초)이면 규칙 결과 그대로(오프라인 100% 동작) |
| 정규화 | 카테고리 6종(맛집·카페·술집·쇼핑·숙소·기타) · **자유 태그**(사전 16종은 추천, `웨이팅주의` 같은 말도 저장·태그당 12자·최대 8개) · 메뉴+가격 파싱(`팡도르 7,000원`) · 가격대(`7,000~9,000원`) · 가까운 지하철역 · 한줄 소개 · 신뢰도(0~1)·필드별 근거(`confidence_breakdown`)와 `needs_review` |
| 첫 이용 안내 | 가입·로그인을 마치면 **앱 아이콘 → 지도 핀 → 공유 링크 저장 예시** 순서로 안내한다. 설정의 **사용법**에서 다시 열 수 있고, 기기의 '동작 줄이기'와 앱의 화면 모션 설정을 따른다 |
| AI 핵심 요약 | 링크 본문·캡션·메타에서 **추천 메뉴·분위기·방문 팁(웨이팅·주차·예약·영업시간·포장)** 을 골라 한 줄 제목 + 불릿으로 정리(`draft.ai_summary`, `places.ai_summary`). 외부 LLM 키가 없는 오프라인에서도 규칙·패턴으로 같은 모양·같은 결과. 저장 전 화면과 장소 상세에서 보여 주고 **한줄 메모로 바로 저장** |
| 장소 검색 | `/api/places/search`로 카카오 → 네이버 → Nominatim → 내장 사전 순 후보 검색. 초안 화면의 **"후보 위치 다시 찾기"**로 상호 단위 좌표·도로명 주소를 바로 채움. 결과는 SQLite TTL 캐시 |
| 지도 | Leaflet + OSM 타일, 방문 전/완료 핀 구분, 이름표 자동 겹침 접기, 타일이 막히면 자체 도식 지도로 폴백. 모바일은 핀맵 스타일(카테고리 색·아이콘 핀, **사진 썸네일 핀(카테고리 색 테두리)**, 다녀온 곳 초록 체크, **가까운 핀 `+N` 클러스터 + 탭 줌인**, **핀 탭 시 부드러운 포커스 이동**, **카테고리 필터 전환 시 자동 맞춤 줌**, 내 위치·전체 핀 버튼, 핀 탭 미리보기 카드) |
| 리스트 | **안 간 곳 / 다녀온** 방문 상태 칩(카테고리·태그·폴더와 겹쳐서 걸림), 태그 칩 탭 필터, **통합 검색**(이름·동네·주소·메모·AI 요약·태그·원본 링크), 최근/평점/이름 정렬 |
| 중복 방지 | 링크·직접 검색·캡처 일괄 저장 모두에서 **이미 저장한 같은 가게**를 확인한다(지도 링크 id·같은 게시물 링크·같은 이름+주소·같은 이름+정확 좌표 120m). 새 핀을 만들지 않고 **"이미 내 지도에 있는 곳이에요"** 안내와 함께 기존 장소로 이동하거나(폴더를 골랐다면 **그 폴더에 담기**) 처리한다. 사용자가 "새 장소로 따로 저장"을 고를 때만 한 번 더 만든다 |
| 영업시간 | 장소 상세·미리보기에 **"영업 중 · 21:00에 닫아요 / 오늘 휴무 / 11:00에 열어요"** 한 줄 배지(`GET /api/places/{id}/opening-hours`). 상호·주소가 확실히 맞는 한 지점만 Google Places에서 읽고, 정보가 없으면 배지를 숨긴다. 상세에서 눌러 요일별 영업시간을 펼칠 수 있고 6시간 캐시한다 |
| 캡처로 담기 | 사진첩의 스크린샷 **최대 10장**을 한 번에 → 후보 카드에서 상호명만 확인해 **한 번에 내 지도에 담기**(`POST /api/places/extract-captures` · `POST /api/places/batch`). `OPENAI_API_KEY`가 있으면 화면을 **비전으로 읽어** 상호명·동네·메뉴까지 채우고, 키·OCR 엔진이 없는 환경은 빈 카드로 폴백한다. **담은 캡처 원본이 그 장소의 사진**으로 붙는다 |
| 가까운 순 | 홈에서 **최신순 ↔ 가까운 순** 전환. 현재 위치(`expo-location`) 또는 지도 중심 좌표 기준 직선 거리로 정렬하고 카드에 `320m`·`1.4km` 배지(`GET /api/places?sort=near`). 위치는 계산에만 쓰고 저장하지 않는다 |
| 개인화 | 별점(0~5), 방문 전/완료, **다녀왔어요 3종 평가(또 갈래요·괜찮아요·글쎄요)**, **방문 날짜·방문 사진**, 한줄 메모, 태그 편집, 장소 수정·삭제. **사진 첨부**(일반·방문 각 5장)와 **위치·주소 직접 수정**(검색 후보 + 지도 핀 드래그) |
| 동선 짜기 | 저장한 2~12곳을 고르고 출발지·이동 수단을 정하면 **최근접 이웃 + 2-opt**로 방문 순서를 정리한다(`POST /api/route`). 지도에 순서 번호 핀·연결선, 구간별/총 거리·시간, 경유지마다 카카오·네이버 길찾기 |
| AI 코스 추천 | **"오늘 대전 둔산동 데이트 코스 짜줘"** 한 줄이나 테마 칩(데이트·카페투어·맛집탐방·저녁술집·혼자산책) 한 번으로 서로 다른 테마 코스 **2~3개**(`POST /api/courses/recommend`). 문장에서 동네·테마·분위기를 읽어 내 저장 장소 + 카카오 검색을 조합하고, 방문 순서는 같은 최적화. 카드를 누르면 지도에 순서 핀·연결선이 펼쳐지고 **"이 코스 내 지도에 한꺼번에 담기"**로 없는 곳만 저장 |
| 리듬감 UX | 목록·코스 카드의 **순차 등장(staggered fade-up)**, 필터 칩·버튼의 **스프링 눌림**, 시트 펼치기의 **부드러운 레이아웃 전환**, 가벼운 **햅틱**(expo-haptics, 실패 시 no-op). 모든 모션은 기기 '동작 줄이기'와 앱 토글(`useMotionPreference`)을 따른다 |
| 기분 추천 | 7가지 기분 × 내 취향 태그·평점·방문 상태 가중 점수 + 추천 이유 문장 |
| 공유 연동 | `/share?url=&text=` 딥링크로 자동 추출 (iOS Share Extension이 그대로 호출) |
| 데이터 | SQLite 영속 저장(운영은 `DATABASE_URL`로 PostgreSQL), 첫 실행 시 **샘플 4곳**(화면에 `샘플` 배지로 명시) 시드 |
| 계정 | Sign in with Apple/Google, 게스트 체험 로그인, 사용자별 장소 격리, 계정 삭제(저장 장소 연쇄 삭제) |
| 랭킹 | `GET /api/rankings`로 여러 사용자의 저장 수를 `canonical_place_key` 기준 집계(기간·지역·카테고리 필터, 표본 가드, 지난 구간 대비 증감). 카드에서 **내 지도에 담기** 1탭 → 중복 없이 복사(`POST /api/rankings/{key}/save`, 멱등) |
| 공유 | 내 지도·코스를 `slug` 링크로 보낸다. `/m/{slug}`가 카카오톡·문자 미리보기(OG 제목·설명·대표 이미지)를 채우고, 받은 사람은 **통째로 내 지도에 담기**(`POST /api/collections/{slug}/clone`, `canonical_place_key` 중복은 건너뜀). 메모·별점은 공유자가 허용할 때만 나가고, 계정 정보는 링크 어디에도 없다 |
| 공유 반응 | 공유 지도 핀마다 **하트(좋아요) + 한줄 코멘트**(로그인 없이 가능, 계정 정보는 남기지 않음). 핀 사진·메모도 함께 보인다 |
| 근처 알림 | 저장한 곳 근처에 가면 알려준다(issue #12). 지오펜스는 **기기에만** 등록하고(위치 이력 서버 전송 없음), 반경 300m/500m/1km · 조용한 시간(기본 22:00~09:00) · 하루 최대 3회 · 같은 장소 24시간 쿨다운, 알림을 누르면 장소 상세 딥링크(`pinmap://p/{id}`). 웹에는 브라우저 위치로 보는 **📍 내 주변 가볼 곳**(`GET /api/places/nearby`)이 있다 |
| 길찾기·수익화 | 장소 상세에서 **네이버지도·카카오맵·티맵 원터치 길찾기**(앱 스킴 → 앱이 없으면 웹·스토어)와 **원본 게시물 바로 열기**. 제휴 예약 링크는 서버 설정 시에만 노출하며 항상 `제휴` 라벨·`rel="sponsored"`. 클릭은 익명 카운터(`POST /api/places/{id}/outbound`)로만 집계. **광고 제거 1회 결제(4,900원)** 영수증 검증(`POST /api/billing/ad-free/verify`) → `ad_free` 계정은 광고 슬롯을 그리지 않는다 |

## 3. 실행 방법

요구사항: **Python 3.11+** (Node.js 불필요 — 프론트는 빌드 없는 정적 파일)

```bash
cd projects/insta-place-map
python3 -m venv .venv && source .venv/bin/activate   # 선택
pip install -r requirements-dev.txt

# 실행 (http://127.0.0.1:8000)
uvicorn app.main:app --reload --port 8000
# 또는
make run
```

- 웹 UI: <http://127.0.0.1:8000/>
- API 문서: <http://127.0.0.1:8000/docs> · <http://127.0.0.1:8000/openapi.json>
- 딥링크 예시: `http://127.0.0.1:8000/share?text=<URL 인코딩한 캡션>`
- 붙여넣어 볼 캡션 예시: **[docs/sample-captions.md](docs/sample-captions.md)**

환경변수

| 변수 | 기본 | 설명 |
|---|---|---|
| `INSTA_PLACE_DB` | `app/data/places.db` | SQLite 파일 경로 |
| `GEOCODE_PROVIDER` | `auto` | `auto` \| `kakao` \| `naver` \| `nominatim` \| `offline`. `offline`이면 외부 지오코딩 호출 없이 내장 좌표만 사용(테스트 기본) |
| `KAKAO_REST_API_KEY` | – | 카카오 developers REST API 키(상호명·도로명주소·전화번호·카카오맵 URL, 동선 도보·대중교통·차 실제 길찾기) |
| `NAVER_CLIENT_ID` / `NAVER_CLIENT_SECRET` | – | 네이버 developers 지역 검색 키(카카오 실패 시 폴백) |
| `GEOCODE_CACHE_TTL` | `604800` | 지오코딩 캐시 TTL(초, SQLite `geocode_cache`) |
| `OPENAI_API_KEY` | – | 선택. 있으면 애매한 추출만 `gpt-6-luna`로 보완하고 캡처를 비전으로 읽는다. 없으면 규칙 추출만(0원). 확실한 결과에는 호출하지 않는다 |
| `OPENAI_MODEL` | `gpt-6-luna` | AI 보완·비전에 쓰는 모델 이름 |
| `PLACE_SEARCH_RATE_LIMIT` | `5` | `/api/places/search` 분당 한도(초과 시 `429` + `Retry-After`) |
| `NOMINATIM_MIN_INTERVAL` | `1.0` | Nominatim 최소 호출 간격(초) |
| `DATABASE_URL` | – | `postgresql://…`가 있으면 SQLite 대신 PostgreSQL(Supabase·Fly Postgres) |
| `PINMAP_AUTH_SECRET` | – | 액세스 토큰 HMAC 키. `PINMAP_AUTH_REQUIRED=true`면 필수 |
| `PINMAP_AUTH_REQUIRED` | `false` | `true`면 토큰 없는 요청을 `401`로 거절(기본은 로컬 체험 범위 허용) |
| `PINMAP_TOKEN_TTL` | `604800` | 액세스 토큰 유효 기간(초) |
| `PINMAP_APPLE_CLIENT_ID` / `PINMAP_GOOGLE_CLIENT_ID` | – | identity token `aud` 검사용(설정 시) |
| `KAKAO_CLIENT_SECRET` | – | 카카오 로그인 토큰 교환용 시크릿(콘솔에서 Client Secret 을 켰을 때만). REST API 키는 `KAKAO_REST_API_KEY` 를 그대로 쓴다 |
| `PINMAP_ALLOW_DEV_TOKENS` | `false` | 개발용 identity token 허용. **운영에서는 끈다** |
| `PINMAP_RANKING_MIN_USERS` | `3` | 인기 랭킹 노출 최소 표본(서로 다른 저장자 수). `0`이면 가드를 끈다 |
| `PINMAP_RANKING_CACHE_TTL` | `60` | 랭킹 집계 캐시 TTL(초). 저장·수정·삭제 시 즉시 무효화 |
| `PINMAP_ALLOW_GUEST_LOGIN` | `true` | 게스트(체험) 로그인 허용 |
| `PINMAP_AFFILIATE_ENABLED` | `false` | 예약 제휴 링크 노출. 켜면 아래 파트너 주소가 설정된 카테고리에만 붙는다 |
| `PINMAP_CATCHTABLE_PARTNER_URL` | – | 캐치테이블 제휴 검색 주소. `{query}` 자리에 가게명이 들어간다(예: `https://app.catchtable.co.kr/ct/shop/search?keyword={query}`) |
| `PINMAP_NAVER_BOOKING_PARTNER_URL` | – | 네이버 예약 검색 주소(식당·카페용 두 번째 파트너, 선택) |
| `PINMAP_YEOGI_PARTNER_URL` / `PINMAP_YANOLJA_PARTNER_URL` | – | 숙소·여행(호텔·펜션 등) 제휴 검색 주소(선택) |
| `PINMAP_ADMOB_ENABLED` | `true` | 모바일 빌드의 AdMob 배너 슬롯 사용. `false`면 '광고 없는 클린 모드' 안내만 보인다 |
| `PINMAP_BILLING_TEST_MODE` | 로컬 `true` | 광고 제거 결제의 개발용 테스트 모드. `PINMAP_AUTH_REQUIRED=true`인 운영에서는 값을 명시한다 |

### 카카오·네이버 장소 검색 키 설정

```bash
# 카카오: https://developers.kakao.com → 내 애플리케이션 → 앱 키 → REST API 키
export KAKAO_REST_API_KEY="발급받은_REST_API_키"

# 네이버: https://developers.naver.com → 애플리케이션 등록 → 검색 API
#   사용 API: "검색", 비로그인 오픈 API 서비스 환경: "WEB 설정"
export NAVER_CLIENT_ID="발급받은_클라이언트_ID"
export NAVER_CLIENT_SECRET="발급받은_클라이언트_시크릿"

# 둘 다 없으면 Nominatim → 내장 동네 사전으로 자동 폴백한다.
export GEOCODE_PROVIDER=auto
```

- 키는 서버 환경변수로만 읽고 응답·로그·오류 메시지에 남기지 않는다.
- `GEOCODE_PROVIDER=offline`이면 키가 있어도 외부 요청을 하지 않는다(테스트·CI).
- `OPENAI_API_KEY`는 **선택**이다. 없으면 AI 호출 없이 규칙 추출만 쓰고, 있어도 규칙 결과가 확실하면 호출하지 않는다. 캡션·캡처가 AI로 갈 때는 그 글·이미지가 OpenAI로 전송된다(응답·로그에는 키가 남지 않는다).
- Nominatim은 공개 인스턴스 예절(초당 1회, 식별 가능한 User-Agent, 결과 캐시, 화면에 OpenStreetMap 출처 표시)을 지킨다.

### 모바일 앱(Expo) — 공유 시트로 1초 저장

`mobile/` 은 같은 API를 쓰는 iOS·Android 앱이다. 인스타그램에서 **공유하기 → 땅콩**를 누르면 초안 화면이 바로 뜬다.

```bash
cd mobile
npm install
npm run prebuild && npx expo run:ios      # iOS Share Extension (Expo Go 불가)
npx expo run:android                      # 갤럭시 등 Android 공유 인텐트
```

- iOS: Share Extension + App Group(`group.com.seowoo.pinmap`), 번들 ID `com.seowoo.pinmap`, 스킴 `pinmap`
- Android: `applicationId com.seowoo.pinmap`, `text/*` 공유 인텐트 — 갤럭시 공유 시트에 땅콩가 뜬다
- 실기기 API 주소는 `PINMAP_API_URL=http://<PC LAN IP>:8000` 로 빌드, EAS 프로필은 `eas.json`(development/preview/production)
- 자세한 실행·검증 절차: **[mobile/README.md](mobile/README.md)**
- 길찾기·제휴·광고(광고 제거 결제) 설정과 정책: **[docs/monetization.md](docs/monetization.md)**

## 4. API 요약

전체 명세와 예시 응답은 **[docs/api.md](docs/api.md)**.

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/health` | 상태·버전·저장 수 |
| GET | `/api/meta` | 태그·카테고리·기분·통계 |
| GET | `/api/places` | `tag`, `status`, `category`, `q`(통합 검색), `sort`(`recent`·`rating`·`name`·`near`), `lat`·`lng`(가까운 순), `limit` |
| POST | `/api/places` | 장소 추가(좌표 없으면 지오코딩 시도) |
| GET | `/api/places/{id}` | 단건 조회 |
| PATCH | `/api/places/{id}` | 별점·메모·상태·좌표 등 부분 수정 |
| DELETE | `/api/places/{id}` | 삭제 |
| POST | `/api/places/extract` | 링크/캡션 → 장소 초안 (`save=true`면 저장까지). `source_platform`으로 출처 표시 |
| GET | `/api/places/search` | `q`로 장소 후보 검색(카카오·네이버·Nominatim·내장 사전) |
| GET | `/api/places/nearby` | `lat`·`lng` 반경(`radius_m` 50~5000, 기본 500) 안의 내 저장 장소를 가까운 순으로. 좌표는 저장하지 않는다 |
| POST | `/api/places/extract-captures` | 캡처(스크린샷) 1~10장 → 장소 후보. OCR 없는 환경은 `text_hint`/`name_hint` 또는 빈 카드로 폴백 |
| POST | `/api/places/batch` | 후보 최대 10곳을 한 번에 저장(항목별 실패·중복 건너뛰기). `photo`를 주면 캡처 원본이 그 장소의 사진이 된다 |
| GET | `/api/recommendations` | `mood`별 추천 3곳 + 이유 |
| POST | `/api/route` | 고른 2~12곳의 최적 방문 순서·구간·총 거리/시간·지도 좌표 |
| POST | `/api/courses/recommend` | 자연어 한 줄(동네·테마·분위기) → 테마가 다른 코스 2~3개(내 저장 장소 + 카카오 검색, 최적 순서 포함) |
| POST | `/api/auth/apple` \| `/api/auth/google` \| `/api/auth/guest` | identity token 검증 → 액세스 토큰 발급 |
| GET · DELETE | `/api/auth/me` | 내 정보·통계 / 계정 삭제(장소 연쇄 삭제) |
| GET | `/api/rankings` | `period`, `region`, `category`, `limit` 인기 순위 + `already_saved`·`sponsored` |
| POST | `/api/rankings/{key}/save` \| `/api/rankings/save` | 랭킹 항목을 내 지도에 1탭 담기(멱등: 이미 있으면 `200 created:false`) |
| POST · GET | `/api/collections` | 내 지도·코스 공유 링크 만들기(`slug`·`share_url`) / 내가 만든 링크 목록 |
| GET · DELETE | `/api/collections/{slug}` | 공유 지도 공개 열람(비로그인 가능, `view_count` 증가) / 소유자만 폐기 |
| POST | `/api/collections/{slug}/clone` | 공유 코스를 내 지도에 통째로 담기(`created_count`·`skipped_count`, 멱등) |
| GET | `/m/{slug}` | SNS 미리보기용 웹 페이지(OG 태그 + "통째로 내 지도에 담기" 버튼) |
| POST | `/api/places/{id}/outbound` | 길찾기·제휴 클릭 익명 카운터(`kakao_route`·`naver_route`·`tmap_route`·`affiliate_booking`) |
| POST | `/api/billing/ad-free/verify` | 광고 제거 1회 결제 영수증 검증 → `users.ad_free` |

```bash
curl -s -X POST http://127.0.0.1:8000/api/places/extract \
  -H 'Content-Type: application/json' -d '{
    "text": "📍성수동 어니언 성수\n오래된 공장을 고친 카페예요. 팡도르가 시그니처!\n메뉴: 팡도르 7,000원 / 아메리카노 6,000원\n#성수카페 #데이트"
  }' | python3 -m json.tool
```

## 5. 링크 추출, 어디까지 되나 (정직한 한계)

- 인스타그램은 **비로그인 요청에 로그인 벽**을 자주 내려보냅니다. 서버는 `og:description`을 시도하고, 실패하면 `warnings`에 이유를 적고 `seek_text: true`로 **캡션 붙여넣기**를 요청합니다. 추출 실패는 오류가 아니라 "한 번 더 손보면 되는 초안"으로 다뤄집니다.
- 캡션 기반 추출은 정규식·사전 휴리스틱이라 100%가 아닙니다. 그래서 모든 필드를 **편집 가능한 폼**으로 보여 주고, 확신이 낮은 필드는 노란 테두리(`needs_review`)로 표시합니다.
- 출처별 파서(이슈 #7)는 유튜브 쇼츠·네이버 블로그·카카오/네이버 지도 공유 링크·일반 웹 JSON-LD까지 다룹니다. 다만 유튜브 **자막**은 읽지 않고 설명란까지가 범위이며, 블로그·웹은 본문을 못 읽으면 붙여넣기로 폴백합니다. 지도 링크는 장소 검색 API(이슈 #2)를 거쳐 이름·도로명주소·좌표를 `exact`로 확정합니다.
- 남은 한계: 이미지에서 메뉴판을 읽는 OCR, 다중 게시물(캐러셀) 합치기, 틱톡 본문 파싱(출처 표시만).

## 6. 추천 로직

```
score = 0.30 (저장했다는 신호)
      + 0.34 × (기분 태그 일치도)
      + 0.16 × (평점/5)
      + 0.12 (방문 전)  - 0.10 (방문 완료)
      + 0.03 (메모 있음) + 0.02 (정확 좌표)
```

기분: `rainy 비 오는 날`, `sweet 달달한 게 땡길 때`, `solo 혼자 가기 좋은 곳`, `date 데이트 코스`, `budget 가성비로 한 끼`, `quiet 조용히 있고 싶을 때`, `late_night 늦은 밤 한 잔`.

## 7. 구조

```
app/
  main.py              FastAPI 라우트(API + /, /share, /static, /privacy·/terms·/support)
  legal.py             개인정보 처리방침·이용약관·고객 지원 페이지(App Store 심사용 공개 URL)
  db.py                sqlite3 스키마·시드·CRUD
  models.py            pydantic v2 요청 모델(태그/카테고리 검증)
  services/
    extractor.py       출처 판별·정규화, JSON-LD, 한국어 캡션 파싱
    geocode.py         카카오·네이버·Nominatim·동네 사전 체인 + TTL 캐시
    recommender.py     기분·취향 점수와 이유
    map_links.py       카카오·네이버·티맵 길찾기 앱 스킴 + 웹·스토어 폴백
    affiliate.py       예약 제휴 링크(환경변수 설정, `제휴` 라벨)
    billing.py         광고 제거 영수증 검증 훅(스토어/테스트 모드)
  static/              index.html · app.css · app.js (빌드 없음)
mobile/                Expo + TypeScript 앱 (iOS Share Extension · Android 공유 인텐트)
  app.config.ts        번들 ID·스킴·App Group·expo-share-intent 플러그인
  src/components/LegalLinks.tsx  앱에서 여는 개인정보·약관·지원 링크
tests/                 API·추출기·지오코딩·추천·수익화·정책 페이지 테스트
docs/                  api.md · monetization.md · product-spec.md · ios-app-store-roadmap.md · release-checklist.md · preview.png
Dockerfile             무료 티어 배포용 이미지(Python 3.12-slim, /api/health 헬스체크)
render.yaml            Render Blueprint(운영 기본 환경변수·healthCheckPath)
.github/               CI, 이슈/PR 템플릿
```

## 8. 테스트·린트

```bash
make test     # GEOCODE_PROVIDER=offline python3 -m pytest -q
make lint     # ruff check app tests
```

현재 결과(로컬, 네트워크 없이):

```
67 passed in 3.36s
커버리지 89%  (app/db 91 · main 90 · models 93 · extractor 91 · geocode 82 · recommender 97)
```

테스트는 임시 SQLite(`tmp_path`)와 오프라인 지오코딩을 써서 **네트워크 없이** 돌아갑니다.
카카오·네이버·Nominatim 응답은 픽스처로 고정하고 HTTP 함수만 대체합니다(`tests/test_geocode.py`).

## 9. GitHub 활용

| 기능 | 파일 | 내용 |
|---|---|---|
| CI | `docs/ci-workflow-sample.yml` → `.github/workflows/ci.yml` | **샘플만 저장소에 있다.** GitHub App(`pickle`) 권한에 `workflows`가 없어 워크플로 파일이 포함된 푸시가 거절되므로, GitHub 웹(Add file → Create new file, 경로 `.github/workflows/ci.yml`)에 샘플 내용을 붙여넣어 활성화한다. push/PR 시 Python 3.11·3.12 매트릭스, `ruff` → `compileall` → `pytest --cov`, JUnit/커버리지 아티팩트 업로드, 별도 `smoke` 잡에서 실제 서버 기동 + API 3종 curl 검증 |
| 이슈 템플릿 | `.github/ISSUE_TEMPLATE/bug_report.md`, `feature_request.md` | 재현 방법·기대 동작·환경/체크리스트, 기능 제안은 스키마·API 영향까지 |
| PR 템플릿 | `.github/PULL_REQUEST_TEMPLATE.md` | 요약·스크린샷·체크리스트(린트/테스트/문서/개인정보) |
| 배포 자동화(예정) | `Dockerfile` · `render.yaml` · `docs/release-checklist.md` | iOS는 EAS Build/Submit, 백엔드는 Render + Supabase PostgreSQL(무료 플랜). 단계별 절차는 [출시 체크리스트](docs/release-checklist.md) |
| 모바일 앱 | `mobile/` | Expo SDK 58 + `expo-share-intent` v9. iOS Share Extension·App Group, Android 공유 인텐트(`text/*`)를 `app.config.ts` 하나로 생성한다. 실행·EAS·실기기 검증 절차는 [mobile/README.md](mobile/README.md) |

## 10. iOS 출시 로드맵

**[docs/ios-app-store-roadmap.md](docs/ios-app-store-roadmap.md)** — Expo/React Native + EAS 추천(대안: SwiftUI + Xcode Cloud, Capacitor 비교표), `expo-share-intent` + App Group 설계, `/share`·`/api/places/extract` 계약, 4주 마일스톤, App Store 심사 체크리스트(개인정보 처리방침·App Privacy·계정 삭제·스크린샷), 백엔드 운영(볼륨·백업·레이트리밋·Nominatim 정책), 다음 스프린트 백로그.

## 11. 개인정보

- 공개 문서는 서버가 직접 그립니다: **`/privacy`**(개인정보 처리방침) · **`/terms`**(이용약관) · **`/support`**(고객 지원). App Store Connect·Play Console에 넣는 URL이 바로 이 주소이고, 앱도 같은 문서를 연다([`app/legal.py`](app/legal.py)).
- 저장 내역은 **내 기기/서버의 SQLite 또는 PostgreSQL(`DATABASE_URL`)** 에만 있습니다. 광고·분석 SDK로 개인 식별자를 모으지 않습니다.
- 외부로 나가는 요청: (1) 붙여넣은 링크의 공개 메타 조회, (2) 장소 검색(카카오·네이버 — 키를 넣은 경우에만), (3) Nominatim 질의(가게명·지역), (4) AI 보완(OpenAI — `OPENAI_API_KEY`가 있고 규칙 결과가 애매할 때만, 붙여넣은 캡션·캡처 이미지가 전송됨). `GEOCODE_PROVIDER=offline`이면 (2)(3)을 하지 않습니다. API 키는 서버 환경변수에만 있고 화면·응답에 나오지 않습니다.
- **현재 위치는 서버에 저장하지 않습니다.** 근처 조회·알림 판정의 계산에만 쓰고 응답에 좌표를 돌려주지 않으며, 액세스 로그의 좌표도 `?<redacted>`로 지웁니다([`app/privacy.py`](app/privacy.py)).
- 계정 삭제는 `DELETE /api/auth/me` 하나로 계정·장소·공유 링크·클릭 카운터를 지웁니다.
- 화면의 첫 데이터는 **샘플**이며 `샘플` 배지로 구분됩니다. 실제 저장 내역과 섞이지 않게 `is_sample` 컬럼으로 관리합니다.

## 12. 알려진 한계 / 다음 할 일

- 모바일 앱에 로그인 화면·계정 삭제 진입점이 아직 없다(API는 `/api/auth/*`·`DELETE /api/auth/me`로 준비됨). 운영 설정(`PINMAP_AUTH_REQUIRED=true`)에서는 제출 전 필수 → [출시 체크리스트](docs/release-checklist.md) 7장
- 추출 정확도: 한국어 캡션 휴리스틱 기반. LLM 보조 파싱이나 OCR은 백로그
- 지도 핀이 가까우면 `+N` 배지로 묶인다(클러스터). 핀 이름표는 12곳을 넘으면 선택한 핀에만 보인다
- AI 코스의 거리·시간은 직선 거리와 평균 속도로 계산한 어림값이다(실제 길찾기는 카카오·네이버 링크로)
- 샘플 데이터는 실제 영업시간·가격과 다를 수 있습니다(데모용)

## 7. 계정과 데이터 경계

- 로그인은 **Apple/Google identity token → 서버 검증 → 자체 액세스 토큰(JWT, HS256, 기본 7일)** 흐름입니다.
  서버는 Apple/Google 공개 키(JWKS)로 서명·발급자·만료를 확인하고, `provider_sub`로 사용자를 찾거나 만듭니다.
- 모든 장소에는 `owner_id`가 붙고, 목록·상세·수정·삭제·추천·추출 저장이 **요청한 사용자 범위**로 제한됩니다.
  남의 장소 id로 접근하면 `403`이 아니라 `404 not_found`입니다(존재 여부 자체를 흘리지 않기 위해).
- `DELETE /api/auth/me`는 계정과 저장 장소를 한 트랜잭션으로 지웁니다(App Store 심사 필수).
- 토큰이 없는 요청은 기본 설정(`PINMAP_AUTH_REQUIRED=false`)에서 **로컬 체험 범위**(소유자 없는 장소)만 봅니다.
  기존 SQLite 파일의 장소는 이 범위에 그대로 남고, `canonical_place_key`가 자동으로 채워집니다.
- `canonical_place_key`는 같은 가게를 여러 사용자가 저장해도 한 줄로 집계하기 위한 키입니다:
  `kakao:{id}`, `naver:{id}`, 또는 `norm:{이름}:{지역}`(NFKC·소문자·공백/기호 제거).

### PostgreSQL로 옮기기

```bash
pip install -r requirements-postgres.txt
export DATABASE_URL='postgresql://user:password@host:5432/pinmap'
psql "$DATABASE_URL" -f docs/migrations/001_init_postgres.sql     # 스키마
python scripts/copy_sqlite_to_postgres.py --sqlite app/data/places.db --owner us_me --dry-run
python scripts/copy_sqlite_to_postgres.py --sqlite app/data/places.db --owner us_me
```

자세한 절차와 되돌리기는 **[docs/migrations/README.md](docs/migrations/README.md)**.
