# API 명세 — 땅콩 (v0.1.0)

Base URL: `http://127.0.0.1:8000` (로컬) · 배포 시 HTTPS 도메인
Content-Type: `application/json; charset=utf-8`
대화형 문서: 서버 실행 후 **`/docs`** (Swagger UI), **`/openapi.json`**

인증은 `Authorization: Bearer <access_token>` 하나다(14장). 토큰 없이도 동작하는 기본 설정
(`PINMAP_AUTH_REQUIRED=false`)에서는 **로그인 전에는 "로컬 체험" 범위**(소유자가 없는 장소)만 보인다.
토큰을 보내면 그 사용자의 장소만 보이고, 남의 장소 id로 접근하면 `404`다.

오류는 모든 엔드포인트에서 같은 모양이다.

```json
{ "error": { "code": "not_found", "message": "저장된 장소를 찾을 수 없습니다." } }
```

| HTTP | code | 의미 |
|---|---|---|
| 400 | `empty_input` | 추출 요청에 URL·텍스트가 모두 없음 |
| 400 | `empty_body` | PATCH에 수정할 필드가 없음 |
| 400 | `empty_query` | 장소 검색 요청에 검색어가 없음 |
| 400 | `invalid_category` | 랭킹 `category` 값이 사전에 없음 |
| 401 | `unauthorized` | 토큰이 없는데 `PINMAP_AUTH_REQUIRED=true` 이거나, 계정이 삭제됨 |
| 401 | `token_expired` | 액세스 토큰 유효 기간 만료 → 다시 로그인 |
| 400 | `invalid_request` | 소셜 로그인(카카오·네이버)에 `code`·`access_token`이 모두 없거나 `redirect_uri`/`state`가 빠짐 |
| 401 | `invalid_token` | 위조·형식 오류·다른 서비스 토큰. `WWW-Authenticate: Bearer` 포함 |
| 403 | `guest_login_disabled` | 운영에서 게스트 로그인을 꺼 둠 |
| 503 | `provider_not_configured` | 서버에 그 로그인 방식의 키가 없음(`/api/meta.auth_providers`로 미리 확인 가능) |
| 404 | `not_found` | 해당 id의 장소가 없거나 **내 장소가 아님** |
| 404 | `share_not_found` | 공유 링크(`slug`)가 없거나 폐기됨 · 남의 공유를 지우려 함 |
| 400 | `empty_collection` | 공유할 장소가 없음(저장한 곳이 없거나 필터 결과가 빔) |
| 422 | `invalid_request` | 스키마 검증 실패(필드명·이유 포함) |
| 429 | `rate_limited` | 장소 검색 한도(기본 분당 20회) 초과. `Retry-After` 헤더(초) 포함 |
| 405/500 | `http_error` / `ui_missing` | 그 외 |

---

## Place 객체

```json
{
  "id": "pl_9f3a1c2e",
  "canonical_place_key": "kakao:1234567",
  "name": "어니언 성수",
  "region": "성수동",
  "address": "서울 성동구 아차산로9길 8",
  "category": "카페",
  "menus": [{ "name": "팡도르", "price": 7000 }, { "name": "아메리카노", "price": 6000 }],
  "summary": "성수동 붐비는 골목 안, 오래된 공장을 고친 카페.",
  "ai_summary": {
    "headline": "성수동 카페 · 팡도르 · 웨이팅 주의",
    "bullets": [
      { "key": "menu", "label": "추천 메뉴", "text": "팡도르 7,000원 · 아메리카노 6,000원" },
      { "key": "mood", "label": "분위기", "text": "오래된 공장을 고친 카페라 분위기가 좋아요" },
      { "key": "tip", "label": "웨이팅", "text": "주말엔 웨이팅 30분이라 오픈런 추천" }
    ]
  },
  "tags": ["데이트", "웨이팅주의", "사진맛집"],
  "note": "주말엔 웨이팅 길어요",
  "rating": 4,
  "status": "visited",
  "lat": 37.5445, "lng": 127.0557, "coord_accuracy": "approx",
  "source_url": "https://www.instagram.com/p/XXXX/",
  "source_text": "📍성수동 어니언 성수 …",
  "station": "2호선 성수역 3번 출구",
  "is_sample": false,
  "created_at": "2026-12-01T11:50:03+09:00",
  "updated_at": "2026-12-01T11:52:10+09:00",
  "has_coords": true,
  "coord_label": "37.5445, 127.0557",
  "distance_m": 320,
  "distance_label": "320m",
  "route_links": {
    "kakao": {
      "provider": "kakao",
      "label": "카카오맵",
      "app": "kakaomap://route?ep=37.5445,127.0557&by=car",
      "web": "https://map.kakao.com/link/to/%EC%96%B4%EB%8B%88%EC%96%B8%20%EC%84%B1%EC%88%98,37.5445,127.0557"
    },
    "naver": {
      "provider": "naver",
      "label": "네이버지도",
      "app": "nmap://route/public?dlat=37.5445&dlng=127.0557&dname=%EC%96%B4%EB%8B%88%EC%96%B8%20%EC%84%B1%EC%88%98&appname=com.seowoo.pinmap",
      "web": "https://map.naver.com/p/directions/-/127.0557,37.5445,%EC%96%B4%EB%8B%88%EC%96%B8%20%EC%84%B1%EC%88%98,,/-/transit"
    }
  },
  "affiliate": {
    "enabled": true,
    "provider": "catchtable",
    "provider_label": "캐치테이블",
    "label": "🍽️ 예약·주변 정보 보기",
    "url": "https://partner.example.com/ct/search?keyword=%EC%96%B4%EB%8B%88%EC%96%B8+%EC%84%B1%EC%88%98",
    "disclosure": "제휴"
  }
}
```

- `category` ∈ `맛집 | 카페 | 술집 | 쇼핑 | 숙소 | 기타` (예전 값 `식당·디저트·바`는 서버가 `맛집·카페·술집`으로 바꿔 받는다)
- `status` ∈ `before`(방문 전) | `visited`(방문 완료)
- `rating` 0~5 (0 = 미평가)
- `tags`는 **자유 태그**다(Central Save). 사전 16개(`혼밥, 데이트, 디저트, 가성비, 분위기, 조용한, 야경, 웨이팅, 사진맛집, 커피, 브런치, 술집, 노포, 루프탑, 야식, 건강식`)는 추천 목록이고,
  `웨이팅주의`처럼 사용자가 만든 말도 저장한다. 태그당 1~12자, 장소당 최대 8개. 앞의 `#`은 지운다.
- `ai_summary`는 AI 핵심 요약이다: 한 줄 `headline`(최대 80자) + 불릿 0~4개(`{key,label,text}`).
  `key` ∈ `menu | mood | tip`, `tip`의 `label`은 `웨이팅 | 주차 | 예약 | 영업시간 | 포장 | 반려동물` 중 하나다.
  없으면 `null`. 외부 LLM 키가 없는 오프라인 환경에서도 규칙·패턴으로 같은 모양을 만든다.
- `distance_m`·`distance_label`은 `GET /api/places?sort=near` 응답에만 붙는다(그 외에는 없다).
- `coord_accuracy` ∈ `exact`(프로바이더가 찾은 상호 단위 좌표) | `approx`(동네 중심) | `manual`(사용자 보정)
- `sub_category`는 세부 업종(베이커리·브런치·전시·팝업 등, 선택). 지도 칩 필터에 쓴다.
- `station`은 캡션에서 찾은 가까운 역(선택). 예: `2호선 성수역 3번 출구`
- `has_coords`, `coord_label`은 서버가 붙여 주는 파생 필드
- `route_links`는 카카오맵·네이버지도 길찾기 링크(issue #13)다. 좌표가 없으면 `null`이다.
  `app`은 지도 앱 스킴, `web`은 앱이 없을 때 열 웹 주소다.
- `affiliate`는 예약 제휴 링크(issue #13)다. 서버에 제휴 설정이 없으면 `null`이고, 있을 때는
  항상 `disclosure: "제휴"`를 붙인다(클라이언트는 `rel="sponsored noopener"`로 연다).
- `canonical_place_key`는 같은 가게를 여러 사용자가 저장해도 한 줄로 집계하기 위한 키다.
  `kakao:{id}` / `naver:{id}` / `norm:{이름}:{지역}` (이름·지역을 NFKC·소문자·공백 제거로 정규화)
- `owner_id`는 **응답에 포함되지 않는다**(다른 사용자 식별자를 노출하지 않기 위해)

---

## 1. `GET /api/health`

Docker `HEALTHCHECK`·Render 헬스체크가 5~30초마다 부르는 경로라 **기본 응답은 DB를 건드리지 않는다**.

```json
{ "status": "ok", "version": "0.1.0", "db": "places.db", "menu_catalog": { "…": "…" } }
```

저장 수와 커넥션 풀 상태까지 보는 진단은 `?db=1`로 요청한다(운영 점검·배포 확인용, 요청 1회당 DB 접속 1회).

```json
{
  "status": "ok", "version": "0.1.0", "db": "postgres",
  "places": 4,
  "db_pool": { "mode": "pool", "min_size": 1, "max_size": 8, "size": 1, "available": 1 }
}
```

커넥션 풀이 잠시 비면(`PINMAP_DB_POOL_GET_TIMEOUT_SECONDS`, 기본 5초) 새 연결을 더 열지 않고
`503 db_busy` + `Retry-After: 2`로 답한다.

풀 사용 규칙(2026-12-08 2차 속도 개선):

- **HTTP 요청 하나는 커넥션 하나**를 빌려 요청 끝에 한 번만 돌려준다(DB를 안 쓰는 요청은 안 빌린다).
  백그라운드 워커·스크립트처럼 요청 밖에서는 예전처럼 `get_conn()` 마다 독립 연결을 쓴다.
- OpenAI·카카오·네이버 같은 **외부 호출 동안은 요청 스코프 연결을 풀에 돌려준다**(`db.without_request_connection()`).
  DB 읽기 → 외부 호출(연결 미점유) → 결과 저장(새 짧은 트랜잭션) 순서라, 분석이 오래 걸려도 그 사이
  다른 요청·워커가 같은 풀을 쓸 수 있다. 외부 HTTP 공통 경로(`app/http_retry.py`)에서도 호출 직전에 돌려준다.
- 기본 풀 상한은 `max(8, 분석 워커 수 + 4)`(최대 16)다. 분석 워커는 `PLACE_ANALYSIS_WORKERS`(기본 3, 최소 1)개이며
  `PINMAP_DB_POOL_MAX_SIZE`로 풀 상한을 직접 정할 수 있다.
- 빌려줄 때 `SELECT 1` 생존 확인을 **매번 하지 않는다**. `PINMAP_DB_POOL_STALE_CHECK_SECONDS`(기본 30초)
  보다 오래 놀았거나 한 번도 안 쓴 연결만 확인하고, 최근에 쓴 연결은 그대로 넘긴다(웜 요청 왕복 0회).
- 읽기만 한 블록은 COMMIT 왕복을 요청 끝으로 미루고, 쓰기가 있던 블록은 그 자리에서 커밋한다.
- 첫 읽기가 끊긴 연결로 실패하면 새 연결로 한 번만 다시 시도한다(쓰기는 다시 보내지 않는다).
- `PINMAP_DB_PREPARE_THRESHOLD=off` 로 두면 자동 prepared statement 를 끈다(트랜잭션 풀러 사용 시).
  운영은 세션 풀러(5432)라 기본값(5)을 그대로 쓴다.

## 2. `GET /api/meta`

UI가 필터·태그·기분 칩을 그릴 때 쓰는 메타데이터.

```json
{
  "tags": ["혼밥", "데이트", "디저트", "가성비", "분위기", "조용한", "야경", "웨이팅", "사진맛집", "커피", "브런치", "술집", "노포", "루프탑", "야식", "건강식"],
  "categories": ["식당", "카페", "디저트", "바", "기타"],
  "statuses": [{ "key": "before", "label": "방문 전" }, { "key": "visited", "label": "방문 완료" }],
  "moods": [{ "key": "any", "label": "지금 저장한 곳 전체" }, { "key": "rainy", "label": "비 오는 날" }, "…"],
  "geocode": {
    "setting": "auto",
    "chain": ["kakao", "naver", "nominatim", "offline"],
    "online": true,
    "configured": { "kakao": true, "naver": false },
    "nominatim": true,
    "cache_ttl": 604800
  },
  "stats": { "total": 4, "before": 2, "visited": 2, "samples": 4, "love": 0, "ok": 0, "skip": 0 },
  "auth": { "required": false, "authenticated": false },
  "auth_providers": { "apple": false, "google": true, "kakao": true, "naver": false },
  "monetization": {
    "affiliate": {
      "enabled": false,
      "disclosure": "제휴",
      "providers": [
        { "provider": "catchtable", "provider_label": "캐치테이블", "env": "PINMAP_CATCHTABLE_PARTNER_URL", "configured": false, "sample": "https://app.catchtable.co.kr/ct/shop/search?keyword={query}" }
      ]
    },
    "ad_free": { "product_id": "com.seowoo.pinmap.ad_free", "price_krw": 4900, "price_label": "4,900원", "test_mode": true, "admob_enabled": false }
  },
  "version": "0.1.0"
}
```

`stats`와 목록은 **요청한 사용자의 범위**로 계산된다(토큰이 없으면 로컬 체험 범위).
`stats.love`, `stats.ok`, `stats.skip`은 다녀온 곳의 평가별 개수다.
`monetization`은 수익화 설정(issue #13)이다. 제휴 주소 원문은 내보내지 않고 설정 여부만 알린다.
`auth_providers`는 **서버에 키가 설정된 로그인 방식**만 알려 준다(불리언). 앱은 이 값으로
"아직 준비되지 않았어요"를 안내한다. 클라이언트 시크릿·REST 키 같은 비밀값은 **절대 내보내지 않는다**.

## 3. `GET /api/places`

| 쿼리 | 기본 | 설명 |
|---|---|---|
| `tag` | – | 태그 하나. `전체`/생략이면 전체 |
| `status` | – | `before` \| `visited` |
| `category` | – | 카테고리 |
| `sub_category` | – | 세부 업종(베이커리·브런치·전시·팝업 등). 지도에서 찍어 저장하면 제공처 분류의 마지막 칸, 링크 분석에서는 `category_detail`을 쓴다. |
| `region` | – | 동네(성수동 등). 지도 칩 필터에 쓴다. |
| `bbox` | – | 지도 보이는 영역 `서,남,동,북`(경도·위도). 이 지역 재검색. 범위가 어긋나면 `400 invalid_bbox`. |
| `count_only` | `false` | `true`면 `items`는 빈 배열이고 `matched`·`region_label`만 준다(지도 배지). |
| `q` | – | 이름·동네·주소·한줄 메모·소개·AI 요약·태그·원본 링크·메뉴·업종·세부 업종·역 이름을 검색. 공백으로 나눈 단어가 같은 장소의 서로 다른 항목에 있어도 찾는다. `q`가 메뉴 이름에 걸리면 각 항목에 `menu_matches[{name, price, price_label}]`가 붙는다(#55). |
| `max_price` | – | 메뉴 가격 상한(원). 그 값 이하 메뉴가 하나라도 있는 곳만 준다(#55). |
| `price_filter` | – | 가격 칩 키 `under_5000`·`under_10000`·`under_20000`·`under_30000`. `filters.price`에 라벨이 돌아온다. |
| `menu_only` | `false` | `q`가 메뉴 이름에 걸린 곳만 남긴다. |
| `sort` | `recent` | `recent` \| `rating` \| `name` \| `near`(가까운 순) |
| `lat`·`lng` | – | `sort=near`일 때 필수. 현재 위치 또는 지도 중심 좌표(계산에만 쓰고 저장·응답에 넣지 않는다) |
| `limit` | 200 | 1~500 |
| `offset` | – | 페이지 시작 위치. 보내면 `next_offset`(다음 페이지 위치 또는 `null`)이 함께 온다. 앱은 이 값이 `null` 이 될 때까지 이어 받아 지도에 저장한 곳을 끝까지 그린다. |

```bash
curl "http://127.0.0.1:8000/api/places?tag=데이트&sort=rating"
curl "http://127.0.0.1:8000/api/places?sort=near&lat=37.5445&lng=127.0557"
```

`sort=near`는 직선 거리(Haversine) 오름차순이고, 좌표가 없는 장소는 맨 뒤에 온다.
`lat`·`lng`가 없으면 `400 no_location`.

```json
{ "items": [ /* Place */ ], "total": 3, "matched": 12, "region_label": "성수동", "filters": { "tag": "데이트", "status": null, "category": null, "sub_category": null, "region": null, "q": null, "sort": "rating" } }
```

`matched`는 페이지와 무관한 전체 개수다(지도 배지 "성수동 12곳"). `region_label`은 `bbox` 안 장소들의 가장 흔한 동네이고, `bbox`가 없으면 `null`이다.

속도 최적화(2026-12-08): 홈 기본 목록처럼 개수가 필요 없는 요청(필터·`bbox`·`offset`·`count_only`·`limit<200` 없음)은
`matched`를 세지 않고 `null`로 준다(요청당 원격 DB 조회 1회 절약). 앱은 `matched ?? total`로 대체한다.

### 새 엔드포인트(2단계)

- `POST /api/places/hours` — `{"place_ids": [...]}`(최대 60). 여러 곳의 영업시간을 한 번에 준다("지금 영업 중" 필터). 6시간 캐시를 재사용하고, Google 키가 없으면 `{"available": false, "items": {}}`. 내 장소만 조회한다.
- `POST /api/places/batch-delete` — `{"place_ids": [...]}`(최대 200). 내 장소만 지우고 `{"deleted": [...], "missing": [...], "count": n}`을 준다(다중 선택 삭제).
- `POST /api/collections/{slug}/web-clone` — 앱을 설치하지 않은 사람이 공유 링크에서 통째로 담는다. 토큰 없이 부르면 그 방문자만의 게스트 계정을 만들어 담고 `access_token`을 준다(브라우저 localStorage에 보관, 다음부터는 `/clone`을 그 토큰으로). IP당 분당 6회까지만 새 게스트를 만든다.
- `POST /api/places?skip_geocode=true` — 이름으로 지오코딩하지 않고 좌표 없이 저장한다("위치 없이 일단 저장", #8).

## 4. `POST /api/places` → 201

```bash
curl -X POST http://127.0.0.1:8000/api/places -H 'Content-Type: application/json' -d '{
  "name": "카페 할아버지공장",
  "region": "성수동",
  "category": "카페",
  "menus": [{"name": "크림라떼", "price": 6500}],
  "tags": ["데이트", "분위기"]
}'
```

- `name`만 필수. 좌표를 주지 않으면 서버가 `region`으로 지오코딩을 시도한다(실패 허용).
- `tags`는 자유 태그다. 12자를 넘거나 중복인 값만 조용히 버린다(최대 8개).
- 카테고리 기본값은 `기타`, 상태 기본값은 `before`.

## 5. `GET /api/places/{id}`

없으면 `404 not_found`.

## 6. `PATCH /api/places/{id}`

수정 가능 필드: `name, region, address, category, menus, summary, ai_summary, tags, note, rating, status, lat, lng, coord_accuracy, source_url`.
`lat`·`lng`를 함께 보내면 `coord_accuracy`가 `manual`로 바뀐다.

```bash
curl -X PATCH http://127.0.0.1:8000/api/places/pl_9f3a1c2e -H 'Content-Type: application/json' \
  -d '{"rating": 5, "status": "visited", "note": "팡도르 필수"}'
```

방문 기록은 `visited`(불리언), `visited_at`(KST ISO), `visit_verdict`(`love`, `ok`, `skip`), `visit_note`(최대 120자)로 수정한다.
앞뒤 공백을 제거한 한줄평이 비면 NULL로 저장한다. 응답에는 네 필드가 모두 나온다.
`visited`와 `status`는 함께 갱신된다. 둘 다 보내면 `visited`를 우선한다.
방문 완료 시 시각이 비어 있으면 현재 시각을 채운다. 방문을 취소하면 방문 시각·평가·한줄평을 비운다.

빈 본문(`{}`)은 `400 empty_body`.

## 7. `DELETE /api/places/{id}`

```json
{ "deleted": true, "id": "pl_9f3a1c2e" }
```

## 8. `POST /api/places/extract`

링크와/또는 캡션(본문)으로 장소 초안을 만든다. 저장은 하지 않는다(`save=true`면 저장까지).

지원 출처(`source_platform`): `instagram` · `youtube`(쇼츠 포함) · `naver_blog` · `kakao_map` ·
`naver_map` · `tiktok` · `facebook` · `threads` · `x` · `google_map` · `web`. 링크 없이 캡션만 주면 `none`이다.

틱톡 영상·사진과 단축 링크는 공개 게시물로 풀린 뒤 공개 설명을 읽는다. 페이스북·스레드·X는 접근 가능한 공개 설명을 읽는다. 구글 지도는 장소명이나 공개 메타 정보를 읽고 지도 화면의 중심 좌표를 가게 위치로 사용하지 않는다. 게시물 설명을 읽지 못하면 함께 받은 캡션으로 시도한다. 장소명을 확보하지 못하면 `seek_text: true`로 남겨 자동 저장하지 않는다. 게시물에 다른 주소가 여럿 있으면 `signals.multiple_addresses`를 표시하고 위치를 검토한다. 네이티브 공유에 지원 플랫폼 링크가 여러 개 있으면 사용자가 분석할 링크를 고른다.

```bash
curl -X POST http://127.0.0.1:8000/api/places/extract -H 'Content-Type: application/json' -d '{
  "url": "https://www.instagram.com/p/XXXX/",
  "text": "📍성수동 어니언 성수\n오래된 공장을 고친 카페예요. 팡도르가 시그니처!\n메뉴: 팡도르 7,000원 / 아메리카노 6,000원\n#성수카페 #데이트 #분위기좋은카페",
  "save": false
}'
```

```json
{
  "draft": {
    "name": "어니언 성수",
    "region": "성수동",
    "address": null,
    "category": "카페",
    "category_detail": null,
    "menus": [{ "name": "팡도르", "price": 7000 }, { "name": "아메리카노", "price": 6000 }],
    "summary": "오래된 공장을 고친 카페예요",
    "ai_summary": {
      "headline": "성수동 카페 · 팡도르 · 웨이팅 주의",
      "bullets": [
        { "key": "menu", "label": "추천 메뉴", "text": "팡도르 7,000원 · 아메리카노 6,000원" },
        { "key": "mood", "label": "분위기", "text": "오래된 공장을 고친 카페예요" },
        { "key": "tip", "label": "웨이팅", "text": "주말엔 웨이팅 30분" }
      ]
    },
    "tags": ["데이트", "분위기", "커피"],
    "lat": 37.5445, "lng": 127.0557, "coord_accuracy": "approx",
    "source_url": "https://www.instagram.com/p/XXXX/",
    "source_text": "…",
    "source_platform": "instagram",
    "source_label": "인스타그램",
    "provider_place_id": null,
    "canonical_place_key": null
  },
  "source_platform": "instagram",
  "source_label": "인스타그램",
  "confidence": 0.96,
  "candidates": [],
  "warnings": [],
  "signals": {
    "has_url": true, "source_platform": "instagram", "is_instagram": true,
    "fetched_source": "instagram_blocked",
    "text_length": 92, "name_source": "marker", "matched_district": "성수동",
    "hashtags": ["성수카페", "데이트", "분위기좋은카페"],
    "hashtag_regions": ["성수동"], "category_detail": null, "candidate_count": 0,
    "oembed_used": false, "youtube_channel": null, "og_title": null,
    "provider_place_id": null, "canonical_place_key": null, "has_json_ld": false,
    "ai_attempted": false, "ai_used": false, "ai_model": null, "ai_matched_place": false
  },
  "needs_review": ["address", "coords"],
  "seek_text": false,
  "saved": null
}
```

| 필드 | 의미 |
|---|---|
| `source_platform` / `source_label` | 출처 키와 사람이 읽는 이름(응답 최상위·`draft`·`signals`에 모두 있다) |
| `fetched_source` | `instagram_structured` \| `instagram_og` \| `youtube_og` \| `youtube_oembed` \| `naver_blog_og` \| `map_page` \| `web_jsonld` \| `web_og` \| `*_blocked`/`*_partial`/`*_failed` \| `none` |
| `name_source` | `marker` \| `json_ld` \| `map_search` \| `map_page` \| `blog_title` \| `video_title` \| `ai` \| `label` \| `bracket` \| `quote` \| `headline_tag` \| `header` \| `address_tail` \| `address_search` \| `region_first` \| `first_line` \| `hashtag` \| `account` \| `fallback` |
| `ai_attempted` / `ai_used` | 애매해서 AI를 시도했는지 / 응답을 받아 초안을 보완했는지. 확실한 캡션은 둘 다 `false`(0원) |
| `ai_model` / `ai_matched_place` | 보완에 쓴 모델 이름(기본 `gpt-6-luna`) / 읽은 이름으로 로컬 검색에서 `exact` 좌표를 찾았는지 |
| `candidates` | 이름이 모호할 때 함께 내려주는 다른 후보 최대 3개(`{name, region, source, confidence}`). `signals.candidate_count`와 같은 수 |
| `category_detail` | 표준 카테고리 아래 세부 업종(`술집`\|`베이커리`\|`브런치`\|`디저트`\|`전시·팝업`). `category`는 6종(`맛집·카페·술집·쇼핑·숙소·기타`) 그대로 둔다 |
| `provider_place_id` / `canonical_place_key` | 지도 공유 링크에서 읽은 장소 id(`kakao:{id}` / `naver:{id}`). 저장하면 같은 가게가 한 줄로 집계된다 |
| `confidence` | 0~1. 필드 충족도 가중 합(본문을 못 읽으면 0.75배) |
| `confidence_breakdown` | `signals` 안에 필드별 기여도(`name`·`region`·`category`·`menus`·`tags`·`coords`·`text_penalty`)를 남긴다 |
| `station` / `station_line` / `station_exit` | 캡션에서 찾은 지하철역과 호선·출구(`draft.station`, `signals.station_line`, `signals.station_exit`) |
| `price_range` | `draft.price_range` = `{min, max, avg, count, label}`. 메뉴 가격에서 계산한 가격대 |
| `ai_summary` | `draft.ai_summary` = `{headline, bullets[], signals{menu,mood,tip,tip_kind,bullet_count}}`. 추천 메뉴·분위기·방문 팁(웨이팅·주차·예약·영업시간·포장)을 규칙·패턴으로 정리한다. 외부 LLM 키 없이도 동작하고, 같은 입력이면 같은 결과다 |
| `needs_review` | 사용자가 확인하면 좋은 필드 목록 |
| `seek_text` | `true`면 캡션 붙여넣기 UI를 띄운다 |
| `saved` | `save=true`일 때 저장된 Place, 아니면 `null` |

**출처별 수집**

| 출처 | 정규화 | 읽는 곳 | 비고 |
|---|---|---|---|
| 인스타그램 | `https://www.instagram.com/{p\|reel\|tv}/{code}/`, 추적 쿼리 제거 | `og:description`(캡션) | 로그인 벽이면 캡션 붙여넣기 안내 |
| 유튜브·쇼츠 | `https://www.youtube.com/watch?v={id}` (`youtu.be`·`/shorts/`·`/live/` 포함) | 제목 + `shortDescription`, 메타가 비면 공식 [oEmbed](https://www.youtube.com/oembed) (`title`·`author_name`) | `#쇼츠`·`구독`·`좋아요`·타임스탬프 줄 제거. oEmbed는 4xx를 재시도하지 않고(`get_with_retry`), `GEOCODE_PROVIDER=offline`에서는 호출하지 않는다 |
| 네이버 블로그 | `https://blog.naver.com/{id}/{logNo}` (`m.`·`PostView.naver` 정규화) | `og:title`·`og:description` + 본문·해시태그 | 본문을 못 읽으면 글 붙여넣기 안내 |
| 카카오맵·네이버 지도 | `place.map.kakao.com/{id}`, `map.naver.com/p/entry/place/{id}` | 장소 페이지 메타 + 링크의 `kakao:{id}`/`naver:{id}` | 장소 검색 API로 이름·주소·좌표를 `exact`로 확정. `naver.me` 단축 링크는 리다이렉트된 URL로 다시 판별 |
| 일반 웹 | 추적 쿼리 제거 | `application/ld+json`(`Restaurant`·`LocalBusiness`·`CafeOrCoffeeShop`·`Place`) → og → 본문의 주소·메뉴 줄 | 구조화 데이터가 없으면 신뢰도가 낮게 남고 `needs_review`로 표시 |

링크에 좌표가 찍힌 공유(`map.kakao.com/link/map/이름,37.5,127.0`)는 그 좌표를 `exact`로 쓴다.

**동작 원리**: 인스타그램은 로그인 벽을 자주 내려 `og:description`이 비어 있다. 서버는 (1) 모바일 UA로 공개 메타를 먼저 시도하고, (2) 실패하면 받은 캡션을 한국어 휴리스틱(마커 `📍`, 라벨 `상호명:`, `[지역]`, 따옴표 가게명, 지역명 선두)으로 정리한다. 실패는 오류가 아니라 `warnings` + `needs_review`로 돌려주고, 사용자가 한 화면에서 고쳐 저장한다.

**정확도 보강(2026-12)**: (1) 인스타 `og:description`의 `on Instagram: "…"` 껍데기와 눌린 개행(`\n`)을 풀고, `📍·🏠·📌·🗺️·▪️·•·▶` 마커 줄에서 가게명과 도로명/지번 주소를 나눠 읽는다. (2) 한국어 해시태그를 지역·카테고리·상호 힌트로 쓴다(`#성수카페` → 성수동·카페, `#대전성심당` → 대전·성심당). (3) 유튜브는 HTML 메타가 비거나 막히면 공식 oEmbed(무료·키 불필요)로 제목·채널명을 보충한다. (4) 네이버 블로그의 `상호/업체명/위치/주소/영업시간` 라벨 블록과 시·도가 빠진 주소를 읽는다. (5) 이름이 모호하면 `candidates`에 상위 후보 3개를 함께 내려 앱에서 한 번에 고를 수 있다. 부분 성공(로그인 벽)에는 "캡션(본문)도 같이 붙여넣으면 더 정확해요" 안내를 붙인다.

**이름 후보 검증(2026-12-13, 5,000건 전수 검증)**: 표지·첫 줄·괄호·해시태그에서 뽑은 후보는 이름 자리에 오는 안내·홍보 문장(`정기휴무`·`참여방법`·`같이 갈 사람 태그`), 건물명(`~빌딩`·`~프라자`·`~맨션`·`지층`), 메뉴·가격 줄, 행정구역 이름(`전남 구례군 산동면`·`정자동`), 다른 태그의 지역 꼬리(`#성남맛집`의 `성남`)를 걸러 낸다. 작성자가 `상호명:`·`매장:`으로 밝힌 이름과 캡션 다른 자리(해시태그·본문)에서 다시 확인되는 표지 이름은 확정으로 보고 지도 검색·AI가 덮지 않는다. 확인되지 않는 의심 후보(세 낱말 이상·숫자 포함)는 확정이 아니므로 이름 근거를 0.5로 낮춰 AI가 다시 읽게 하고, 그때는 규칙 이름을 AI 힌트로 넘기지 않는다.

**해시태그 군더더기 정제(2026-12-14)**: 상호와 동네·상황 말을 붙여 쓴 태그(`#bd버거성수역점심저녁`·`#성심당대전역맛집`)는 통째로는 가게 이름이 아니어서 네이버에서 0건이 된다. 꼬리에 동네·거리 이름과 불용어(`맛집`·`핫플`·`점심`·`저녁`·`카페투어` 등)가 **둘 다** 있을 때만 꼬리를 떼고 순수 상호(`bd버거`·`성심당`)를 이름 후보로 남기며, 다른 태그에서 나온 이름보다 뒤에 쓴다. 동네 이름만 붙은 태그(`#대연동신통영`)는 상호의 일부일 수 있어 건드리지 않는다. 같은 정제를 네이버 검색 질의에도 넣어, 저장 이름이 뭉친 해시태그여도 순수 상호로 한 번 더 묻는다. 10,000건 전수 검증에서 이름 판정은 이전과 같았다(80.70%). **추가 검증(2026-12-14 41건)**: 취미·영상 태그(`#빵지순례`·`#숏츠`)가 상호로 올라오지 않게 불용어에 넣었다 — 예전에는 `#성심당대전역맛집 #빵지순례`에서 이름이 `빵지순례`가 됐다.

**지점 힌트로 맞는 지점 찾기(2026-12-14)**: 캡션·해시태그에서 상호만 뽑고 끄트머리의 지점·역·동네·호점(`대전역`·`성수역`·`안국`·`서면`·`2호점`)을 버리면, 지도 검색이 `성심당`만 보고 `성심당 본점`을 골라 본점 좌표·사진을 저장했다. 이제 그 힌트를 지도 검색 질의에 붙이고(`성심당 대전역`), **힌트를 담지 않은 후보는 버린다**(`성심당 본점`·`성심당 롯데백화점 대전점`). 힌트를 담은 후보가 없으면 이름을 덮지 않고 그대로 둔다(`땀땀`+`서면` → 부산본점에 붙이지 않음). 상호가 이미 힌트를 담고 있으면(`교촌치킨 둔산2호점`) 후보를 고를 때만 쓴다. 시·도 이름(`대전`·`부산`)은 지점을 가르지 못하므로 힌트로 쓰지 않는다. 지도 검색이 AI 없이도 같은 규칙으로 한 번 돌고, AI가 찾은 장소도 같은 힌트를 지킨다. 오프라인 10,000건 추출 결과는 이전과 같다(80.70%).

**지점 힌트 전국 확장·`상호+동네` 해시태그 복원(2026-12-14)**: 지점 힌트가 서울 일부·대전·서면 등 손으로 적은 목록에 머물러 지방 사용자에게는 본점이 계속 붙었다. 이제 (1) 권역별 상권 사전(`app/services/area_lexicon.py`, 서울·수도권·충청·영남·호남·강원·제주 299개 — `성수`·`연남`·`판교`·`서면`·`전포`·`동성로`·`수성못`·`상무지구`·`충장로`·`한옥마을`·`객리단길`·`경포`·`황리단길`·`애월`·`협재`), (2) 전국 법정동 사전(`app/services/legal_dong.py`, 행정안전부 법정동코드 기반 3,392개 `동`·`읍`·`면` 이름 — `봉명동`·`신창동`·`남천동`·`불당동`), (3) `~역`·`~리단길`·`~호점` 패턴으로 전국을 같은 규칙으로 본다. 사전에 없는 `카이센동`(메뉴)·`이우동` 같은 말은 동네로 보지 않는다 — 이름 끝이 `~동`인 상호(`#올데이우동`·`#빈티지양동`)를 동네로 오인해 이름을 자르지 않기 위해서다. 시·도 이름(`대전`·`경기`)은 여전히 힌트로 쓰지 않는다. 또 상호 뒤에 동네만 붙은 해시태그(`#땀땀서면`·`#카페온화연남`)는 통째로 지역 표기로 보여 이름이 `이름 미확인`이 되던 것을, 꼬리 동네를 떼어 상호(`땀땀`·`카페온화`)를 살리고 동네는 힌트로 넘긴다. 태그 자체가 이미 상호인 경우(`#성수족발`·`#부산집`·`#제주은희네해장국`)와 계정 시리즈 태그(`#밍그래광주`·`#밍그래동명동`)는 가르지 않는다. 오프라인 10,000건 추출 결과는 이전과 같다(정확 4,645 · 부분 3,425 · 오답 1,930 · 사용 가능 80.70%, 이름이 바뀐 건 0/10,000).

## 9. `GET /api/places/search`

가게명·주소로 장소 후보를 찾는다. 카카오 → 네이버 → Nominatim → 내장 동네 사전 순으로 시도하고,
모든 프로바이더가 실패하면 동네 중심 좌표(`approx`)를 돌려준다.

카카오는 **키워드 검색**(상호·지역)을 먼저 부르고, 결과가 비었거나 검색어가 주소처럼 보이면
**주소 검색**(도로명·지번)을 한 번 더 불러 두 결과를 이름+좌표로 합친다. 그래서 "성심당"처럼
상호로도, "대전 중구 대종로480번길 15"처럼 주소로도 한 엔드포인트에서 후보를 받는다.
앱의 `+ 담기 → 직접 검색` 탭이 이 응답을 그대로 쓰고, 고른 후보의 `lat`·`lng`를
`POST /api/places`에 넣어 저장한다(서버는 좌표가 있으면 다시 지오코딩하지 않는다).

| 쿼리 | 기본 | 설명 |
|---|---|---|
| `q` | – (필수) | 가게명 또는 주소. 최대 80자 |
| `limit` | 5 | 1~10 |
| `lat` | – | 검색 기준 위도(내 위치·지도 중심). `lng`와 함께 줄 때만 쓴다 |
| `lng` | – | 검색 기준 경도 |

```bash
curl "http://127.0.0.1:8000/api/places/search?q=성수동%20어니언%20성수&limit=5&lat=37.5444&lng=127.0569"
```

```json
{
  "query": "성수동 어니언 성수",
  "provider": "kakao",
  "cached": false,
  "items": [
    {
      "name": "어니언 성수",
      "lat": 37.5444712312,
      "lng": 127.0569966676,
      "address": "서울 성동구 성수동2가 272-1",
      "road_address": "서울 성동구 아차산로9길 8",
      "phone": "02-1234-5678",
      "place_url": "http://place.map.kakao.com/1234567",
      "category": "음식점 > 카페 > 커피전문점",
      "category_group": "카페",
      "kakao_place_url": "http://place.map.kakao.com/1234567",
      "region": "성수동",
      "source": "kakao",
      "precision": "exact",
      "distance": 120
    }
  ],
  "warnings": [],
  "providers": { "setting": "auto", "chain": ["kakao", "naver", "nominatim", "offline"], "online": true }
}
```

| 필드 | 의미 |
|---|---|
| `provider` | 실제로 결과를 준 프로바이더(`kakao` \| `naver` \| `nominatim` \| `offline`) |
| `precision` | `exact`(상호 단위 좌표) \| `approx`(동네 중심) |
| `category` | 프로바이더 원문 업종(예: `음식점 > 카페 > 커피전문점`) |
| `category_group` | 땅콩 6종으로 접은 카테고리: `카페` \| `맛집` \| `술집` \| `쇼핑` \| `숙소` \| `기타` |
| `kakao_place_url` | 카카오 장소 페이지(없으면 `null`). `place_url`과 같은 값 |
| `region` | 이름·주소에서 읽은 동네(내장 상권 사전에 있을 때만, 없으면 `null`) |
| `phone` | 전화번호(프로바이더가 줄 때만) |
| `cached` | 캐시(`geocode_cache`, TTL 기본 7일)에서 나온 결과인지 |
| `distance` | `lat`·`lng`를 줬을 때 그 지점에서 이 후보까지의 거리(m). 없으면 프로바이더가 준 값 또는 `null` |
| `warnings` | 프로바이더 실패·키 없음 사유. 실패는 오류가 아니고 다음 프로바이더로 넘어간다 |

### 정렬(제일 찾는 가게가 1번)

`items`는 이름이 맞는 정도를 먼저 보고, 같으면 거리로 줄 세운다. 공백은 무시한다.

| 순위 | 조건 |
|---|---|
| 1 | 이름이 검색어와 정확히 같다(`성심당`) |
| 2 | 입력한 이름으로 시작한다(`성심당` → `성심당 롯데백화점점`) |
| 3 | 이름이 검색어의 앞·뒤에 통째로 들어 있다(`성수동 어니언 성수` → `어니언 성수`) |
| 4 | 이름이 검색어로 끝난다(`카페` → `온더보더 카페`) |
| 5 | 이름 가운데에 검색어가 들어 있다 |
| 6 | 글자가 엇비슷하다(유사도 0.55 이상) |

같은 순위에서는 ① 걸리는 글자가 많은 쪽 → ② `lat`·`lng` 기준으로 가까운 쪽 →
③ 상호 좌표(`exact`)가 동네 중심(`approx`)보다 위 순서다. 그래서 `lat`·`lng`를 주면
같은 이름의 지점이 여럿일 때 지금 보고 있는 지도에 가까운 지점이 위로 온다.

- 한도는 **사용자별로 따로** 센다(로그인·게스트 `owner_id`, 로그인 전에는 클라이언트 IP). 기본 분당 20회
  (`PLACE_SEARCH_RATE_LIMIT`), 넘으면 `429 rate_limited`와 `Retry-After`. 한 사람이 다 써도 다른 사람은 그대로 쓴다.
- 서버 전체에는 훨씬 여유 있는 별도 한도(사용자 한도의 40배, 최소 120)를 둔다. 넘으면 같은 429지만
  문구가 `지금 접속이 많아요…`다. **캐시 히트는 레이트리밋에 세지 않는다**(응답 `cached: true`).
- 같은 질의(공백·대소문자 정규화)는 SQLite 캐시를 먼저 본다. 캐시는 검색어로만 나누고,
  정렬은 요청마다 `lat`·`lng` 기준으로 다시 한다.
- `lat`·`lng`는 정렬·거리 계산에만 쓰고 응답에 되돌려주지 않는다.
- API 키는 응답·로그·오류 메시지에 남기지 않는다.

## 10. `GET /api/recommendations`

| 쿼리 | 기본 | 설명 |
|---|---|---|
| `mood` | `any` | `any, rainy, sweet, solo, date, budget, quiet, late_night` (+ 한글 별칭 `비오는날`, `달달`, `혼밥`, `야식` …) |
| `limit` | 3 | 1~10 |

```bash
curl "http://127.0.0.1:8000/api/recommendations?mood=sweet&limit=2"
```

```json
{
  "mood": "sweet",
  "mood_label": "달달한 게 땡길 때",
  "items": [
    { "place": { /* Place */ }, "score": 0.86, "reason": "달달한 메뉴가 있는 디저트 · 평점 4, 아직 안 가본 곳" }
  ]
}
```

점수 구성: 기본 0.30 + 기분 태그 일치(최대 0.34) + 평점(최대 0.16) + 방문 전 가점 0.12 − 방문 완료 감점 0.10 + 메모/정확 좌표 소소한 가점. `score`는 0~1로 자른다.

## 11. 페이지 라우트

| 경로 | 설명 |
|---|---|
| `GET /` | 웹 앱(index.html) |
| `GET /share?url=&text=` | iOS Share Extension·딥링크용. 같은 앱을 열고 쿼리를 읽어 자동 추출 |
| `GET /static/*` | CSS/JS |
| `GET /privacy` | 개인정보 처리방침(스토어 심사 필수 공개 URL). 수집 항목·위치 처리·계정 삭제 방법(`DELETE /api/auth/me`)·문의처 |
| `GET /terms` | 서비스 이용약관. 무료 기본 기능, 광고 제거 1회 결제, 제휴 링크 고지 |
| `GET /support` | 고객 지원(App Store 필수 Support URL). 이용 방법·FAQ·계정 삭제·문의처 |

정책 페이지는 로그인 없이 열리고(`Cache-Control: public, max-age=600`), 심사용 URL 은 배포 도메인 그대로 쓴다:
`https://<도메인>/privacy` · `/terms` · `/support`([`app/legal.py`](../app/legal.py), 절차는 [`release-checklist.md`](release-checklist.md) 2장).

## 11-1. 공유 링크 분석 작업

공개 게시물에서 그 플랫폼의 이미지 CDN 주소를 확인하면 추출 초안과 `Place`의 `source_photo_url`로 전달한다. `photos`는 사용자가 올린 사진이고, 게시물 사진은 두 필드가 섞이지 않도록 별도로 전달한다. `POST /api/places/{id}/source-photo`로 이전에 저장한 본인 장소의 게시물 사진을 조회하고 보강할 수 있다. 결과는 `{"source_photo_url": null}` 또는 검증한 HTTPS 주소이며, 대상 장소가 없으면 404다. 공유 게시물 메뉴는 캡션이나 공개 본문에서 이름과 가격이 함께 확인된 항목만 반환한다.

### 분석 워커·다중 인스턴스(2026-12-19)

공유 링크 분석 작업은 `PLACE_ANALYSIS_WORKERS`개(기본 3, 최소 1)의 워커가 나눠 처리한다. 작업을
점유할 때 `worker_id`와 `lease_expires_at`을 적고, 처리 중에는 하트비트가 lease를 연장한다
(`PINMAP_ANALYSIS_LEASE_SECONDS`, 기본 300초 · `PINMAP_ANALYSIS_HEARTBEAT_SECONDS`, 기본 60초).
서버 시작 시 복구(`recover_running`)는 **lease가 만료됐거나 lease가 없는 옛 행의 `updated_at`이
오래된** 작업만 `queued`로 되돌리므로, 다른 인스턴스가 정상 처리 중인 작업을 중복 실행하지 않는다.

`GET /api/places/{id}/venue-photo`는 본인 지도에 저장한 장소의 매장 사진 **1장**을 돌려준다. **네이버 플레이스 사진만** 쓴다(2026-12-13 서우 님 결정 — Google Places 폴백 없음). 사진이 있으면 `/venue-photos/naver-{placeId}` 토큰으로 주고 `{"photo_path": "/venue-photos/서명된경로", "attribution": {"provider": "naver", "display_name": "네이버 플레이스", "photo_uri": "https://m.place.naver.com/restaurant/{placeId}/home"}}`를 반환한다. 네이버에 사진이 없으면 `{"photo_path": null, "attribution": null}`이고 앱은 사진 자리를 비운다. 응답은 장소별 개인 정보라 `Cache-Control: private, no-store`다.

`GET /api/places/{id}/venue-photos`는 상세 갤러리용 **사진 여러 장(최대 6)** 을 준다. 응답은 `{"venue_photos": {"photos": [{"url": "https://search.pstatic.net/common/?src=…&type=f640_480", "width": 3610, "height": 3610}], "total": 54, "source": "naver_place", "attribution": {"provider": "naver", "display_name": "네이버 플레이스", "photo_uri": "https://m.place.naver.com/restaurant/16054749/home"}} | null}`이다. 네이버는 가게가 올린 사진(`business`)을 먼저 두고 방문자 사진을 이어 붙이며, 영상은 넣지 않는다. 사진 주소는 네이버 이미지 서버의 640px 썸네일이라 앱이 서버를 거치지 않고 바로 받는다(원본 2.3MB → 70KB). **네이버 플레이스에 사진이 없으면 `null`**이다(구글 사진 폴백 없음 — 2026-12-13).

네이버 자료는 **가게를 처음 한 번만** 받아 `venue_cache`에 담는다(사진·메뉴 14일, 영업시간 1일, 실패는 6시간 재시도하지 않음). 저장(`POST /api/places`·`/api/places/batch`)·상세·목록 응답 뒤 백그라운드 선반입이 **사진·메뉴·영업시간을 한 번의 네이버 상세 응답으로 함께** 담아 둔다. 사진·메뉴·영업시간을 동시에 부르는 상세 화면과 앱의 프리페치는 가게별 잠금으로 네이버를 **한 번만** 긁고 나머지는 그 결과를 기다려 캐시를 재사용한다. 캐시 조회는 세 구역을 **한 번의 DB 질의**(`venue_cache_get_many`)로 읽고, 방금 읽은 줄은 서버 메모리에 60초 담아 다시 DB도 읽지 않는다(`PINMAP_VENUE_MEMO_SECONDS`, 0이면 끔) — 2026-12-13 실서버 실측에서 히트 응답이 0.9초 → 0.2초대로 줄었다. 429를 받으면 서버가 10분간 네이버를 부르지 않고, `NAVER_PLACE_ENABLED=0`이면 네이버 경로를 쓰지 않는다(사진·메뉴는 `null`).

사진 출처는 네이버 플레이스 하나다(`attribution.photo_uri` = 그 가게의 네이버 플레이스 페이지). 예전 구글 사진 경로가 발급한 서명 토큰은 만료(10분) 전까지만 열린다.

**가게 찾기 — 지점명·수식어 유연 매칭(2026-12-14)**: 저장한 이름과 네이버 상호가 조금 달라도, 같은 도로명·건물번호(시·도 표기 무시)이거나 400m 안에 그 가게 하나뿐이면 같은 곳으로 본다. 받아 주는 차이는 (1) `반점`↔`본점` 같은 지점 표기, (2) 같은 번호의 지점에 동네 이름이 더 붙은 이름(`차백도 부산1호점`↔`차백도 부산서면1호점` — 더 붙은 동네가 저장한 지역·주소에 있어야 한다), (3) 업종·메뉴 수식어(`남도항아리`↔`남도항아리보쌈` — 같은 주소나 100m 안, 수식어가 후보 업종·저장 지역에 있을 때), (4) 네이버 이름 끝에 붙은 소개말·거리 이름(`bd버거`↔`bd버거 성수역연무장길 점심저녁`), (5) 이름 끝의 소개말·지점 `점`만 다른 경우(`#성심당대전역맛집`↔`성심당 대전역점`), (6) `&`로 이어 붙인 업종·메뉴 낱말(`본죽 대전둔산점`↔`본 죽&비빔밥 대전둔산점`), (7) 동네 이름만 적은 지점명에 건물 이름이 더 붙은 이름(`파리바게뜨 둔산점`↔`파리바게뜨 둔산타임월드점` — 100m 안에 하나뿐일 때, 꼬리가 `타워`·`월드`·`백화점` 같은 건물 이름일 때만)이다. **지점 번호가 둘 다 있고 다르면 절대 붙이지 않는다**(`교촌치킨 둔산1호점`↔`…둔산2호점`). 이름이 같아지는 후보가 둘 이상이면 붙이지 않는다(다른 지점 사진이 붙지 않게). 매칭 실패는 10분만 캐시에 묶는다.

목록·상세 응답의 `Place.venue_photo_path`는 **항상 `null`**이다(2026-12-13 — 구글 지점 id로 서명 경로를 만들지 않는다). 매장 사진은 `/api/places/{id}/venue-photos`(갤러리)와 `/venue-photo`(한 장)로 받고, 앱은 직접 올린 사진(`photos`)이나 게시물 썸네일(`source_photo_url`)이 없을 때 네이버 사진을 카드 썸네일·상세 대표로 쓴다.

`GET /api/places/{id}/opening-hours`는 확실한 지점 하나의 영업시간을 **네이버 플레이스 → Google Places** 순서로 조회한다. 응답은 `{"opening_hours": {...} | null}`이며, 어느 쪽에도 정보가 없거나 상호·주소가 모호하면 `null`이다(앱은 배지를 그리지 않는다). `opening_hours`에는 `business_status`(`OPERATIONAL | CLOSED_TEMPORARILY | CLOSED_PERMANENTLY`), `open_now`, `utc_offset_minutes`(현지 시각 계산용, 기본 540), `periods`(정규 영업시간; `open_day` 0=일요일, `open_minute` 자정 기준 분, 닫는 시각이 없으면 24시간), `current_periods`, `weekday_descriptions`, `source`(`naver_place` | `google_places`), `fetched_at`이 들어간다. 네이버는 브레이크타임·라스트오더·정기휴무까지 주므로 `weekday_descriptions`가 `"10:30–21:30 (브레이크 15:00–17:00, 라스트오더 14:30)"`, 휴무일은 `"정기휴무 (매주 월요일)"`처럼 온다. 네이버 결과는 DB에 1일, 구글 결과는 프로세스에 6시간 캐시한다.

`GET /api/photos/{id}`(직접 올린 사진·방문 사진)는 원본과 썸네일(`?w=300`·`?w=900`) 모두 `Cache-Control: private, no-store`로 내려 기기·프록시 캐시에 남기지 않는다(계정 전환 뒤 이전 사진이 보이면 안 된다). 앱도 이 주소는 `expo-image` `cachePolicy="none"`으로 그리고, 로그아웃·세션 만료 때 메모리·디스크 캐시를 비운다.

`GET /venue-photos/{token}/image?w=800`은 같은 토큰으로 **사진 바이트**를 바로 준다. 토큰이 `naver-…`이면 네이버 640px 썸네일을, 아니면 구글 장소 사진을 받아 준다. 앱은 웹뷰 위젯 대신 이 주소를
일반 이미지로 그린다(앱·OS 캐시 사용, `Cache-Control: private, max-age=600`). 서버는 장소의 첫 사진을 7일 동안 메모리에
담아 두고(구글 약관의 사진 보관 30일 이내), 제공처가 실패하면 404로 답한다(앱은 기존 웹뷰 표시로 한 번 더 시도한다). 사진은 저장 장소의 DB에 복사하지 않는다.

연결할 사진이 없거나 지점이 모호하면 `{"photo_path": null}`을 반환한다. 지도 지점의 `include_photo=true`도 같은 규칙을 쓴다. 저장 장소가 없거나 다른 사용자의 장소면 404다. 모바일은 같은 API 서버의 `photo_path`를 열어 사진과 필수 출처를 표시한다. 경로는 발급 후 10분간 쓸 수 있다. 사진은 저장 장소의 DB에 복사하지 않는다.

`GET /api/places/{id}/venue-menu`는 본인 지도에 저장한 가게의 메뉴를 **네이버 플레이스에서만** 준다(2026-12-13 서우 님 결정 — 헤이유미 폴백 제거). 가격이 있는 메뉴만 보내고(네이버는 `name`·`price`·`price_text`·`description`·`image`를 주고 설명·메뉴 사진이 붙는다), `menu_source.label`은 `네이버 플레이스`, `as_of`는 네이버 메뉴 갱신일이다. 네이버에 메뉴가 없으면 `{"venue_menu": null}`이고 앱은 메뉴 자리를 비운다.

응답은 `{"venue_menu": {"menus": [{"name": "쌀소금빵", "price": 2600}], "menu_source": {"label": "네이버 플레이스", "url": "https://m.place.naver.com/restaurant/16054749/home", "as_of": "2026-11-22"}}}` 또는 `{"venue_menu": null}`이다. 다른 사용자의 장소는 404다. 네이버를 부를 수 없거나(오프라인·차단) 메뉴가 없으면 앱은 기존 저장 메뉴와 공공 메뉴(착한가격업소)를 계속 표시한다. 응답 헤더는 `Cache-Control: private, no-store`다. `GET /api/places/map-symbol`에 `include_menu=true`를 붙이면 같은 `venue_menu`를 요청한다.

상호 끝의 `점` 표기 차이와 도로명 주소 뒤에 붙은 법정동 표기 차이는 지점이 하나일 때만 허용한다. 건물번호, 건물동, 층, 호는 지점 구분에 사용한다.

`GET /api/places/map-symbol?q=장소명&lat=37.587&lng=127.001`은 누른 지점의 이름과 좌표를 [소상공인시장진흥공단 상가정보](https://www.data.go.kr/data/15083033/fileData.do)와 [건강보험심사평가원 병의원·약국 자료](https://www.data.go.kr/data/15051059/fileData.do)의 2026년 3분기 자료와 대조한다. 좌표 100m 이내에서 이름이 일치하는 주소가 하나일 때 `place`에 공개 자료의 이름·주소·좌표·업종·`source_url`과 확인된 전화번호·메뉴를 반환한다. 자료에 전화번호가 있는 병의원·약국은 저장 장소 응답에도 선택 항목 `phone`을 포함한다. 이미 내 지도에 있으면 `saved`에 기존 장소를 담는다. 미확인·동명이점이면 `place`와 `saved`는 `null`이다. `include_photo=true`는 미저장 장소의 매장 사진을 **네이버 플레이스에서만** 확인하고 `photo_path`에 서명된 사진 경로를, `attribution`에 네이버 출처를 돌려준다(없으면 둘 다 `null`).

`POST /api/places/map-symbol`은 로그인·게스트 사용자에게 `q`, `lat`, `lng`, 카드에 표시한 `name`과 `address`를 받아 지점을 다시 확인한다. 지점이 달라졌거나 확인되지 않으면 409를 반환한다. 확인한 장소를 저장하면 `{"place": Place, "created": true}`를 반환하고, 같은 장소에 대한 재요청은 기존 장소와 `created: false`를 반환한다.

저장 장소에 표시할 메뉴가 비어 있으면 행정안전부 착한가격업소 등록현황에서 메뉴명과 원화 가격을 보강한다. 음식점·카페의 상호와 도로명 주소를 대조해 지점이 하나로 확인될 때만 `menus`에 넣고, `menu_source`에 `label`, `url`, `as_of`(원본 기준일)를 함께 전달한다. 불일치하거나 가격이 없거나 서로 다른 가격으로 등재된 항목은 표시하지 않는다. 저장된 메뉴와 메모는 변경하지 않는다. 외부 요청 없이 서버에 포함된 분기 자료를 읽으며, 수록 시점이 183일을 지나면 가격을 숨긴다.

`GET /api/health`의 `menu_catalog`로 기준일(`as_of`), 경과 일수(`age_days`), 색인된 상호·주소 조합 수(`entries`), 실제 표시 가능 여부(`available`)를 확인한다.

분기 자료를 갱신할 때는 [공공데이터포털의 최신 CSV](https://www.data.go.kr/data/15172358/fileData.do)에서 외식업의 `구분`, `업소명`, `주소`, `착한가격메뉴 품목1~4`, `착한가격메뉴 가격1~4` 열만 UTF-8 CSV로 남긴 뒤 gzip으로 압축한다. `app/resources/fair_price_menus_YYYYMMDD.csv.gz`와 서비스의 `SNAPSHOT_DATE`를 같은 기준일로 교체한다.

서버 키는 `GOOGLE_PLACES_API_KEY`(예전 이름 `GOOGLE_PLACES_SERVER_KEY`도 인식)에 넣고 Places API (New)로 제한한다. 사진은 서버가 바이트로 프록시하므로 브라우저 키는 예전 위젯 페이지(`GET /venue-photos/{token}`)에만 필요하다(운영 도메인·Maps JavaScript API·Places UI Kit로 제한, `GOOGLE_PLACES_WIDGET_KEY`). 키가 없거나 `GEOCODE_PROVIDER=offline`이면 사진 조회를 조용히 건너뛴다(오류 없음).

### 매장 사진: 구글 Places 채우기는 쓰지 않는다 (레거시)

2026-12-13부터 **사진·메뉴는 네이버 플레이스만** 쓴다. 저장·목록·상세의 구글 사진 자동 채우기(`_fill_venue_photos`)는 없앴고, 응답 뒤에는 네이버 선반입(`_prefetch_naver_venues`)만 돈다(사진·메뉴·영업시간을 한 번의 네이버 응답으로 함께 담는다).

`app/services/venue_photos.py`와 `places_budget`(하루 상한·오류 쿨다운)은 **예전에 발급한 서명 토큰·웹뷰 경로**(`GET /venue-photos/{token}`, `/image`)를 위해 남아 있다. 아래 `GOOGLE_PLACES_*`·`PINMAP_VENUE_PHOTO_*`·`PINMAP_PLACES_*` 환경변수도 그 경로에만 영향을 준다(새 사진·메뉴 조회에는 쓰이지 않는다).

| `KAKAO_REST_API_KEY` | – | 카카오 developers REST API 키. `Authorization: KakaoAK …`로만 서버가 사용 |
| `NAVER_CLIENT_ID` / `NAVER_CLIENT_SECRET` | – | 네이버 developers 지역 검색 키 |
| `GEOCODE_CACHE_TTL` | `604800` | 지오코딩 캐시 TTL(초). `0`이면 캐시 비활성 |
| `PLACE_SEARCH_RATE_LIMIT` | `20` | 사용자별 `/api/places/search` 분당 한도(2단계에서 5 → 20) |
| `PLACE_SEARCH_GLOBAL_RATE_LIMIT` | 한도의 40배(최소 120) | 서버 전체 한도(외부 API 보호용 별도 버킷) |
| `PLACE_SEARCH_RATE_WINDOW` | `60` | 한도 창(초) |
| `GEOCODE_NOMINATIM` | `1` | `0`이면 Nominatim을 체인에서 제외 |
| `NOMINATIM_MIN_INTERVAL` | `1.0` | Nominatim 최소 호출 간격(초) |
| `OPENAI_API_KEY` | – | 선택. 있으면 애매한 추출만 `gpt-6-luna`로 보완하고 캡처를 비전으로 읽는다. 없으면 규칙 추출만(0원) |
| `OPENAI_MODEL` | `gpt-6-luna` | AI 보완·비전에 쓰는 모델 이름 |
| `NAVER_PLACE_ENABLED` | `1` | `0`이면 네이버 플레이스 사진·메뉴·영업시간 조회를 끄고 Google·공공데이터만 쓴다(장애·차단 시 킬 스위치) |
| `NAVER_PLACE_RATE_LIMIT` | `30` | 사용자별 네이버 가게 조회 분당 한도(캐시 미스일 때만 센다) |
| `EXTRACT_CAPTURES_RATE_LIMIT` | `10` | 사용자별 `/api/places/extract-captures` 분당 한도(배치 단위, 하루 차감과 별개) |
| `POSTHOG_PROJECT_API_KEY` | – | 있으면 서버가 하루 AI 사용량 집계 이벤트를 PostHog로 보낸다(없으면 no-op) |
| `POSTHOG_HOST` | `https://us.i.posthog.com` | PostHog 수집 주소 |

키를 설정하지 않으면 어떤 요청도 카카오·네이버로 나가지 않고 기존 근사 좌표로 동작한다.
`OPENAI_API_KEY`가 없어도 AI 관련 요청은 나가지 않으며, 있어도 규칙 결과가 확실하면
(`confidence >= 0.75`, `coord_accuracy == "exact"`) 호출하지 않는다 — 대부분의 링크·캡션은 0원이다.
AI 호출은 실패·타임아웃(8초)해도 규칙 결과를 그대로 돌려줘 흐름이 끊기지 않는다.

## 14. 인증 (로그인·계정 삭제)

모바일 앱은 Apple/Google이 준 identity token 또는 카카오·네이버의 **인가 코드**를 서버에 보내고,
서버가 프로바이더 API로 검증한 뒤 **자체 액세스 토큰**을 발급한다. 이후 모든 요청은
`Authorization: Bearer <access_token>`을 쓴다.

웹 UI(`app/static/`)에는 아직 로그인 화면이 없어서 토큰 없이 **로컬 체험 범위**로만 동작한다. 따라서
`PINMAP_AUTH_REQUIRED=true`인 배포에서는 웹 UI 대신 모바일 앱을 쓴다(웹 로그인은 후속 작업).

| 환경변수 | 기본 | 설명 |
|---|---|---|
| `PINMAP_AUTH_SECRET` | – | 액세스 토큰 HMAC 키. `PINMAP_AUTH_REQUIRED=true`면 **필수**(없으면 서버가 뜨지 않는다) |
| `PINMAP_AUTH_REQUIRED` | `false` | `true`면 토큰 없는 요청을 `401 unauthorized`로 거절 |
| `PINMAP_TOKEN_TTL` | `604800` | 액세스 토큰 유효 기간(초, 기본 7일) |
| `PINMAP_APPLE_CLIENT_ID` | – | Apple 토큰 `aud`(앱 번들 id). 설정 시 검사 |
| `PINMAP_APPLE_TEAM_ID` / `PINMAP_APPLE_KEY_ID` / `PINMAP_APPLE_PRIVATE_KEY` | – | 계정 삭제 시 Apple `/auth/revoke`용 client secret(ES256) 서명 키. 셋 다 있어야 교환·회수한다 |
| `PIN_COMMENT_REPORT_HIDE_THRESHOLD` | `3` | 코멘트를 자동으로 가리는 신고 수 |
| `GOOGLE_CLIENT_ID` | – | 구글 코드 교환용 웹 OAuth 클라이언트 ID와 토큰 `aud`. 기존 `PINMAP_GOOGLE_CLIENT_ID`도 호환 |
| `GOOGLE_CLIENT_SECRET` | – | 구글 인가 코드 교환용 서버 시크릿 |
| `GOOGLE_REDIRECT_URI` | 요청의 콜백 주소 | 프록시 뒤에서 외부 콜백 주소를 고정할 때 사용 |
| `KAKAO_REST_API_KEY` | – | 카카오 REST API 키(= 인가 URL의 `client_id`). 설정해야 `/api/auth/kakao`가 동작한다 |
| `KAKAO_CLIENT_SECRET` | – | 카카오 Client Secret(콘솔에서 "사용함"으로 켰을 때만) |
| `NAVER_CLIENT_ID` | – | 네이버 개발자센터 Client ID |
| `NAVER_CLIENT_SECRET` | – | 네이버 Client Secret(`NAVER_CLIENT_ID`와 **둘 다** 있어야 동작) |
| `PINMAP_ALLOW_GUEST_LOGIN` | `true` | 게스트(체험) 로그인 허용 |
| `PINMAP_ALLOW_DEV_TOKENS` | `false` | 개발용 identity token(HS256) 허용. **운영에서는 끈다** |
| `GOOGLE_PLACES_API_KEY` | – | 매장 사진·영업시간용 Places API (New) 서버 키. 예전 이름 `GOOGLE_PLACES_SERVER_KEY`도 인정. 없으면 조용히 건너뛴다 |
| `PINMAP_VENUE_PHOTO_FILL` | `1` | (레거시) 예전 구글 사진 채우기 스위치 — 새 사진·메뉴는 네이버 플레이스만 쓴다 |
| `PINMAP_VENUE_PHOTO_OWNERS` | – | 매장 사진을 자동으로 채울 테스트 계정(소유자 id, 쉼표 구분). 비면 아무도 자동 채우기·조회 시 자동 확인을 하지 않는다 |
| `PINMAP_VENUE_PHOTO_ALLOW_ALL` | `false` | `1`이면 모든 계정에 자동 채우기를 연다(개발·테스트 전용) |
| `PINMAP_PLACES_SEARCH_DAILY_CAP` | `300` | 구글 Places 검색(Text Search) 하루 상한(서버 전체). `0`이면 호출하지 않는다 |
| `PINMAP_PLACES_DETAILS_DAILY_CAP` | `300` | 구글 Places 상세(사진 출처) 하루 상한. `0`이면 호출하지 않는다 |
| `PINMAP_PLACES_MEDIA_DAILY_CAP` | `300` | 구글 사진 다운로드(Photo Media) 하루 상한. `0`이면 호출하지 않는다 |
| `PINMAP_PLACES_COOLDOWN_SECONDS` | `60` | 429·5xx·타임아웃 뒤 그 호출을 쉬는 시간(초) |
| `PINMAP_PLACES_COOLDOWN_MAX_SECONDS` | `900` | 실패가 이어질 때 쿨다운이 늘어나는 최대치(초) |

설정 여부는 `GET /api/meta.auth_providers`(`{apple, google, kakao, naver}`)로 앱에 알려 준다.
**키 값 자체는 응답에 나가지 않는다.**

### `GET /api/auth/config`

로그인 전에도 호출할 수 있다. `providers`는 서버의 제공자별 설정 상태다. `client_ids`는 브라우저 인가 URL에 쓸 공개 OAuth 식별자이며, 등록되지 않은 값은 `null`이다. 카카오 공개 식별자는 `PINMAP_PUBLIC_KAKAO_CLIENT_ID`로 별도 지정한다. 서버용 API 키와 OAuth 비밀키는 반환하지 않는다.

### 14.1 `POST /api/auth/apple`

```bash
curl -X POST http://127.0.0.1:8000/api/auth/apple -H 'Content-Type: application/json' \
  -d '{"identity_token": "<Apple identityToken JWT>", "display_name": "서우", "email": "me@privaterelay.appleid.com"}'
```

- Apple 공개 키(`https://appleid.apple.com/auth/keys`)로 RS256 서명·`iss`·`exp`·(설정 시)`aud`를 검증한다.
- `sub`가 사용자 식별자다. 처음 로그인이면 `users`에 행을 만들고, 다시 로그인하면 같은 사용자를 돌려준다.
- Apple은 이름·이메일을 **최초 로그인에서만** 주므로, 이후 요청에서 비어 있으면 기존 값을 유지한다.
- `authorization_code`(Apple `authorizationCode`)를 함께 보내면 서버가 `https://appleid.apple.com/auth/token`에서
  refresh_token 으로 바꿔 보관한다. 계정 삭제 때 Apple `/auth/revoke`로 로그인 연결까지 끝내기 위한 것이다(5.1.1(v)).
  교환이 실패해도 로그인은 그대로 성공한다. 서버에는 `PINMAP_APPLE_TEAM_ID`·`PINMAP_APPLE_KEY_ID`·`PINMAP_APPLE_PRIVATE_KEY`(.p8 PEM)가 필요하다.

### 14.2 `POST /api/auth/google`

```bash
curl -X POST http://127.0.0.1:8000/api/auth/google -H 'Content-Type: application/json' \
  -d '{"id_token": "<Google ID token>"}'
```

`{id_token}` 또는 `{code, redirect_uri, code_verifier?}`를 받는다.
인가 코드는 서버에서 `https://oauth2.googleapis.com/token`에 보내 ID 토큰으로 교환한다.
두 경로 모두 Google JWKS로 토큰을 검증한 뒤 앱 액세스 토큰을 발급한다.
앱은 HTTPS 콜백이 돌려준 ID 토큰을 이 경로에 보낸다.

### 14.3 `POST /api/auth/kakao`

인가 코드를 받거나(`code`+`redirect_uri`), 이미 받은 액세스 토큰을 넘긴다(`access_token`).

```bash
curl -X POST http://127.0.0.1:8000/api/auth/kakao -H 'Content-Type: application/json' \
  -d '{"code": "<인가 코드>", "redirect_uri": "pinmap://auth/kakao"}'

curl -X POST http://127.0.0.1:8000/api/auth/kakao -H 'Content-Type: application/json' \
  -d '{"access_token": "<카카오 액세스 토큰>"}'
```

1. 코드 흐름이면 `POST https://kauth.kakao.com/oauth/token`(`grant_type=authorization_code`)으로
   토큰을 교환한다. `KAKAO_CLIENT_SECRET`이 있으면 함께 보낸다.
2. `GET https://kapi.kakao.com/v2/user/me`(Bearer)로 `id`·`kakao_account.email`·
   `kakao_account.profile.nickname`을 읽는다.
3. `users`에 `provider='kakao'`, `provider_sub=str(kakao_id)`로 upsert하고 앱 JWT를 준다.

- 외부 호출은 `app/http_retry.py` 정책을 따른다(4xx는 재시도 안 함, 5xx·전송 오류만 3회까지).
- 잘못된 코드·만료된 토큰은 `401 invalid_token`, 서버에 키가 없으면 `503 provider_not_configured`,
  `code`와 `access_token`이 둘 다 없거나 `redirect_uri`가 빠지면 `400 invalid_request`.

### 14.4 `POST /api/auth/naver`

네이버는 `state`가 필수다.

```bash
curl -X POST http://127.0.0.1:8000/api/auth/naver -H 'Content-Type: application/json' \
  -d '{"code": "<인가 코드>", "state": "<state>", "redirect_uri": "pinmap://auth/naver"}'
```

1. 코드 흐름이면 `GET https://nid.naver.com/oauth2.0/token`(`grant_type=authorization_code`,
   `client_id`·`client_secret`·`code`·`state`)으로 토큰을 교환한다. 네이버는 오류도 HTTP 200 +
   `error` 필드로 돌려줄 수 있어 본문까지 확인한다.
2. `GET https://openapi.naver.com/v1/nid/me`(Bearer)로 `response.id`·`email`·`name`(`nickname`)을 읽는다.
3. `users`에 `provider='naver'`, `provider_sub=response.id`로 upsert하고 앱 JWT를 준다.

### 14.5 `POST /api/auth/guest`

```bash
curl -X POST http://127.0.0.1:8000/api/auth/guest -H 'Content-Type: application/json' -d '{"display_name": "체험"}'
```

로그인 없이 둘러보는 계정. 호출할 때마다 새 사용자를 만드므로, 앱은 받은 토큰을 저장해 계속 쓴다.
게스트마다 AI 무료 한도가 새로 생기므로, 같은 IP에서는 **분당 5회·하루 40회**까지만 발급한다.
넘으면 `429 rate_limited`(+`Retry-After`)이고, 이 한도는 `/api/auth/quick`의 게스트 경로에도 똑같이 적용된다.
(`GUEST_LOGIN_RATE_LIMIT`·`GUEST_LOGIN_DAILY_LIMIT`로 조정)

초대 링크로 들어왔으면 `invite_code`(추천코드)·`party_code`(파티 초대 코드)를 함께 보낸다.
가입과 동시에 혜택·파티 참여까지 끝나고, 실패해도 로그인은 그대로 성공한다(응답에 `referral`·`party`가 붙는다).

### 14.6 응답 (14.1~14.5 공통)

```json
{
  "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "token_type": "Bearer",
  "expires_in": 604800,
  "user": { "id": "us_1a2b3c4d5e", "provider": "kakao", "email": "me@example.com", "display_name": "서우", "ad_free": false, "referral_code": "PN-AB3K", "created_at": "2026-12-01T12:00:00+09:00" },
  "referral": { "applied": true, "reward": { "label": "초대 보상 땅콩 패스 7일", "status": "active", "active_until": "2026-12-09T12:00:00+09:00" } },
  "party": { "joined": true, "invite_code": "k7m2q9", "title": "이번 주 토요일 성수 모임", "id": "pt_1a2b3c4d5e" }
}
```

`user.provider`는 `apple` \| `google` \| `kakao` \| `naver` \| `guest`. `referral`·`party`는 초대 코드를 함께
보냈을 때만 붙는다(둘 다 실패해도 로그인은 성공하고 `applied:false`/`joined:false`와 이유를 준다).

### 14.7 `GET /api/auth/me`

```json
{ "user": { /* 위 user */ }, "stats": { "total": 12, "before": 5, "visited": 7, "samples": 0 } }
```

토큰 필수. 없거나 만료면 `401`.

### 14.8 `DELETE /api/auth/me`

App Store 심사 필수 항목. 계정과 그 계정이 저장한 장소를 **한 트랜잭션으로** 지운다.

```json
{ "deleted": true, "user_id": "us_1a2b3c4d5e", "apple_revoked": true, "apple_revoke_skipped": false, "places_deleted": 12, "collections_deleted": 0, "parties_deleted": 1, "folders_deleted": 0, "users_deleted": 1 }
```

- Apple 계정이고 보관한 refresh_token 이 있으면 삭제 전에 Apple `/auth/revoke`로 연결을 해제한다.
  `apple_revoked`는 실제 해제 여부, `apple_revoke_skipped`는 토큰·서버 키가 없어 건너뛰었는지다. 회수 실패에도 삭제는 200.
- 삭제 뒤 같은 토큰으로 오는 모든 요청은 `401 unauthorized`다(계정 행이 없어서). 같은 소셜 계정으로
  다시 로그인하면 **새 user_id**로 가입된다(옛 데이터는 돌아오지 않는다).

### 14.8-1 `POST /api/auth/link` — 게스트 장소를 로그인 계정으로 이어가기

게스트로 저장한 장소·폴더·사진·메모·코멘트·파티를 새 소셜 계정으로 옮기고 새 토큰을 준다.

```json
{ "provider": "apple", "identity_token": "<Apple identityToken>", "authorization_code": "<선택>", "guest_token": "<선택>" }
```

- 게스트 신원은 `Authorization: Bearer <게스트 토큰>` 또는 본문 `guest_token`. 게스트가 아니면 `400 not_guest`.
- 새 계정 자격 증명은 1초 로그인과 같다. 처음 보는 계정이면 이 요청에서 만든다.
- 응답에 `linked: {places_moved, places_merged, folders_moved, photos_moved, comments_moved, parties_moved, shared_maps_moved, likes_moved}`와 `guest_user_id`가 붙는다.
- 같은 가게를 대상 계정이 이미 갖고 있으면 비어 있는 메모·별점·방문 기록만 채워 합치고 사본은 지운다.
- 추천코드·추천 혜택·광고 제거는 대상에 없을 때만 가져간다. 게스트 행은 지운다(옛 게스트 토큰은 401).

### 14.8-2 `POST /api/auth/apple/notifications` — Apple 서버 알림(S2S)

`{ "payload": "<JWS>" }`를 받는다. 헤더 `x5c` 체인(잎→중간→루트, `Apple Root CA`)과 `iss`·`aud`를 확인한다.
`credential-revoked`면 보관 토큰을 지우고, `account-deleted`면 계정 데이터도 지운다. 모르는 계정·이벤트도 `200 {received, type, handled}`.

### 14.9 실사용을 위한 콘솔 설정

앱은 `expo-linking` 만으로 인가 URL → 시스템 브라우저 → 딥링크를 처리한다(새 네이티브 모듈 없음).
따라서 아래 Redirect URI 를 각 콘솔에 그대로 등록해야 실제 로그인이 된다.

| 프로바이더 | 콘솔 | 앱에 넣는 값(공개) | 서버 설정 | 등록할 Redirect URI |
|---|---|---|---|---|
| 카카오 | [카카오디벨로퍼스](https://developers.kakao.com) › 내 애플리케이션 | `EXPO_PUBLIC_KAKAO_CLIENT_ID`(= REST API 키) | `KAKAO_REST_API_KEY`, (켰다면) `KAKAO_CLIENT_SECRET` | `https://pinmap-api.onrender.com/api/auth/kakao/callback` |
| 네이버 | [네이버 개발자센터](https://developers.naver.com) › 내 애플리케이션 | `EXPO_PUBLIC_NAVER_CLIENT_ID` | `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | `https://pinmap-api.onrender.com/api/auth/naver/callback` |
| 구글 | [Google Cloud Console](https://console.cloud.google.com) › APIs & Services › Credentials | `EXPO_PUBLIC_GOOGLE_CLIENT_ID`(웹 OAuth 클라이언트) | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `https://pinmap-api.onrender.com/api/auth/google/callback` |
| 애플 | Apple Developer › Identifiers(Service ID/앱 id) | – (`expo-apple-authentication`) | `PINMAP_APPLE_CLIENT_ID` | – (네이티브) |

- 카카오는 카카오 로그인을 활성화하고 위 표의 HTTPS 주소를 Redirect URI에 등록한다.
- 네이버는 네이버 로그인과 필요한 정보 제공 항목을 켜고 위 표의 HTTPS 주소를 콜백 URL에 등록한다.
- 구글은 웹 OAuth 클라이언트에 위 표의 HTTPS 주소를 승인된 리디렉션 URI로 등록한다. 서버와 앱의 클라이언트 ID가 같아야 한다.

### 14.10 `GET /api/auth/{provider}/callback`

카카오·네이버와 구글의 기존 토큰·오류 쿼리는 순서와 중복을 유지해 `pinmap://auth/{provider}`로 전달한다.
구글 인가 코드가 오면 서버가 교환한 `id_token`과 원래 `state`를 전달한다.
교환에 실패하면 `error`와 `error_description`을 전달한다. 콜백은 모두 302와 `Cache-Control: no-store`를 반환한다.


## 15. `GET /api/rankings`

여러 사용자가 저장한 장소를 `canonical_place_key`로 묶어 센 인기 순위. **집계 수치와 장소 정보만**
돌려주고 저장자 식별자는 넣지 않는다. 샘플 시드(`is_sample=1`)는 제외한다.

| 쿼리 | 기본 | 설명 |
|---|---|---|
| `limit` | 20 | 1~50 |
| `period` | `all` | `all` \| `week`(최근 7일 저장) \| `month`(최근 30일) |
| `region` | – | 지역(동네) 이름 정확 일치 |
| `category` | – | `맛집 \| 카페 \| 술집 \| 쇼핑 \| 숙소 \| 기타` |

인증 토큰이 있으면 각 항목에 **내 지도 저장 여부**(`already_saved`, `my_place_id`)가 함께 온다.
토큰이 없어도(로컬 체험 범위) 조회는 된다.

```bash
curl "http://127.0.0.1:8000/api/rankings?period=week&region=성수동&limit=10"
```

```json
{
  "items": [
    {
      "rank": 1, "key": "kakao:1234567", "save_count": 12, "user_count": 9,
      "trend": { "previous_save_count": 8, "change": 4 },
      "last_saved_at": "2026-12-01T11:30:00+09:00", "place_id": "pl_9f3a1c2e",
      "name": "어니언 성수", "region": "성수동", "address": "서울 성동구 아차산로9길 8",
      "category": "카페", "menus": [{ "name": "팡도르", "price": 7000 }],
      "summary": "성수동 붐비는 골목 안, 오래된 공장을 고친 카페.",
      "tags": ["데이트", "분위기"], "lat": 37.5445, "lng": 127.0557,
      "coord_accuracy": "approx", "station": "2호선 뚝섬역 2번 출구",
      "source_url": "https://place.map.kakao.com/1234567", "source_platform": "kakao_map",
      "has_coords": true, "coord_label": "37.5445, 127.0557",
      "already_saved": false, "my_place_id": null, "sponsored": false
    }
  ],
  "total": 1, "limit": 10, "period": "week",
  "filters": { "region": "성수동", "category": null },
  "min_users": 3, "empty": false, "seeded": false, "message": null,
  "generated_at": "2026-12-01T12:00:00+09:00"
}
```

- 정렬: `save_count` → `user_count` → 최근 저장 순. 한 사람이 여러 번 저장한 곳은 `user_count`가 1이라 밀린다.
- 익명(토큰 없이) 저장은 `save_count`에는 들어가고 `user_count`에는 들어가지 않는다(COUNT DISTINCT).
- `trend`: 지난 같은 길이 구간(지난주/지난달)의 저장 수와 증감. `period=all`이면 `null`.
- **표본 가드**: 서로 다른 저장자가 `min_users`(`PINMAP_RANKING_MIN_USERS`, 기본 3)명 미만인 곳은 순위에서 뺀다.
  한 명만 저장한 장소를 "인기"로 노출하면 개인 취향이 드러나기 때문이다.
- 순위를 만들 만큼 데이터가 없으면 `items: []`, `empty: true`와 안내 `message`를 **정상 응답**으로 돌려준다.
- **출시 초기 시드**: 표본이 모자라 순위가 비면 서버가 에디터 후보를 채운다(`seeded: true`, 각 항목 `seed: true`,
  `save_count`·`user_count` 0, `place_id` null). 후보의 이름·주소·좌표는 배포 이미지의 공공데이터 카탈로그에서
  확인된 지점만 쓰고, 확인되지 않으면 그 후보는 빠진다. `PINMAP_RANKING_SEED=0` 이면 끈다.
- `sponsored`는 수익화 자리다. 지금은 항상 `false`이고, 광고 항목은 화면에서 항상 "광고" 라벨을 붙인다.
- 집계 결과는 60초 캐시(`PINMAP_RANKING_CACHE_TTL`)를 쓰고, 장소 저장·수정·삭제가 생기면 즉시 무효화된다.
- 응답에는 저장자 식별자(`owner_id`·`user_id`·이메일·닉네임)가 없다(`tests/test_rankings.py`로 고정).

## 15-1. `POST /api/rankings/{key}/save` · `POST /api/rankings/save`

랭킹 카드의 **1탭 담기**. 랭킹 항목을 내 지도에 그대로 복사한다
(이름·주소·좌표·카테고리·메뉴·태그·`source_url`, `status=before`, 별점·메모는 비움).

- 경로형: `POST /api/rankings/kakao:1234567/save`
- 본문형: `POST /api/rankings/save` `{ "key": "kakao:1234567" }`

| 상황 | 응답 |
|---|---|
| 처음 담음 | `201 { "created": true, "place": {…}, "place_id": "pl_…", "key": "kakao:…" }` |
| 이미 내 지도에 같은 `canonical_place_key` | `200 { "created": false, "place": {기존 장소…} }` (중복 없음, 멱등) |
| 순위가 빈 동안 보여 준 에디터 후보(`seed:…`) | `201 { "created": true, … }` (공공데이터의 주소·좌표로 내 장소가 된다) |
| 랭킹에도 없고 내 지도에도 없음 | `404 not_found` |

```bash
curl -X POST "http://127.0.0.1:8000/api/rankings/kakao:1234567/save" \
  -H "Authorization: Bearer $TOKEN"
```

## 15-2. 공유 지도·코스 (issue #11)

내 지도·코스를 링크 한 줄로 보내고, 받은 사람이 **통째로 자기 지도에 담는** 바이럴 흐름.
공유 링크는 `slug`(혼동하기 쉬운 `0·o·1·l·i`를 뺀 8자리)로 만들고, `/m/{slug}` 웹 페이지가
카카오톡·문자·트위터 미리보기(OG)를 서버에서 채운다.

**개인정보 경계**: 공유 응답에는 계정 식별자(`owner_id`·이메일·닉네임)와 내 지도 전체 목록이 없다.
메모·별점은 `include_notes: true`로 **공유자가 허용했을 때만** 나간다(기본 비공개).
샘플 시드 장소는 공유 대상에서 뺀다. 폐기한 링크는 `404`다.

### 15-2-1. `POST /api/collections` → 201

```json
{
  "title": "성수동 데이트 코스",
  "description": "골목 카페 3곳과 저녁 코스",
  "region": "성수동",
  "tag": "데이트",
  "category": "카페",
  "place_ids": ["pl_9f3a1c2e", "pl_1a2b3c4d"],
  "include_notes": false
}
```

- `place_ids`가 있으면 **손으로 고른 코스**(내 장소 id만 유효, 남의 id는 무시),
  없으면 `region`·`tag`·`category` 필터에 맞는 내 장소 전체.
- `title`은 필수(1~60자). 하나도 고르지 못하면 `400 empty_collection`.

응답:

```json
{
  "slug": "k4m2nq8p",
  "title": "성수동 데이트 코스",
  "description": "골목 카페 3곳과 저녁 코스",
  "region": "성수동",
  "place_count": 2,
  "include_notes": false,
  "view_count": 0,
  "clone_count": 0,
  "created_at": "2026-12-01T10:00:00+09:00",
  "url": "/m/k4m2nq8p",
  "share_url": "https://pinmap.example.com/m/k4m2nq8p",
  "deep_link": "pinmap://m/k4m2nq8p",
  "items": [ { "id": "pl_…", "name": "어니언 성수", "already_saved": true, "my_place_id": "pl_…", "note": null, "rating": null, "…": "…" } ]
}
```

### 15-2-2. `GET /api/collections` · `DELETE /api/collections/{slug}`

- 목록: `{ "items": [ {slug, title, description, region, place_count, include_notes, view_count, clone_count, created_at, url, share_url, deep_link} ], "total": 1 }` (최신 순, 내 것만)
- 폐기: 소유자만 가능. `200 { "deleted": true, "slug": "k4m2nq8p" }`, 남의 링크·없는 링크는 `404 share_not_found`.
- 계정을 지우면(`DELETE /api/auth/me`) 그 사람의 공유 링크도 함께 폐기된다(`collections_deleted`).

### 15-2-3. `GET /api/collections/{slug}` — 공개 열람

로그인 없이 열린다(`PINMAP_AUTH_REQUIRED=true`여도 `.m` 미리보기용으로 열람 가능, 담기는 로그인 필요).
토큰을 보내면 그 사람 기준 `already_saved`/`my_place_id`가 채워진다.
소유자가 자기 링크를 미리 볼 때는 `view_count`가 오르지 않는다.

```bash
curl "http://127.0.0.1:8000/api/collections/k4m2nq8p"
```

### 15-2-4. `GET /m/{slug}` — 웹 미리보기(OG)

서버가 아래 메타 태그를 채워 내려준다. 카카오톡 카드 제목은 `"{코스 이름} · {장소 수}곳"`,
설명은 `"{지역} · 장소 N곳 | 대표 장소 3곳 | 링크 한 번으로 통째로 내 지도에"` 형태다.

```html
<meta property="og:type" content="website" />
<meta property="og:title" content="성수동 데이트 코스 · 2곳" />
<meta property="og:description" content="장소 2곳 | 어니언 성수, 익선동 온천집 | 링크 한 번으로 통째로 내 지도에" />
<meta property="og:image" content="https://pinmap.example.com/static/og-share.png" />
<meta property="og:url" content="https://pinmap.example.com/m/k4m2nq8p" />
<meta name="twitter:card" content="summary_large_image" />
```

- 페이지 안의 **"통째로 내 지도에 담기"** 버튼이 `POST /api/collections/{slug}/clone`을 부른다.
- `pinmap://m/{slug}` 앱 딥링크도 함께 들어 있다(앱이 열면 코스 미리보기 → 담기 화면).
- 없는·폐기된 링크는 `404` + "공유 링크를 찾을 수 없어요" 페이지(계정 정보 없음).

### 15-2-5. `POST /api/collections/{slug}/clone` — 통째로 내 지도에 담기

```json
{
  "slug": "k4m2nq8p",
  "created_count": 2,
  "skipped_count": 1,
  "total": 3,
  "message": "2곳을 내 지도에 담았어요 (1곳은 이미 있어요)",
  "places": [ { "id": "pl_…", "name": "어니언 성수", "status": "before", "…": "…" } ]
}
```

- 이미 내 지도에 같은 `canonical_place_key`가 있으면 **건너뛴다**(멱등: 같은 링크를 다시 담아도 중복 없음).
- 복사본은 `status=before`, 별점 0, 메모는 공유자가 허용한 경우에만.
- `clone_count`는 **실제로 담아 간 횟수**만 센다(이미 다 있어서 아무것도 담기지 않은 호출은 제외).
- 같은 링크를 다시 담아도 중복이 생기지 않는다(멱등).

## 15-3. 근처 장소 조회 (issue #12)

### `POST /api/discover/nearby-events`

사용자가 주변 행사를 조회할 때 `{"lat": 37.54, "lng": 127.05}`를 보낸다. 좌표는 소수점 셋째 자리로 반올림해 한국관광공사 TourAPI 조회에만 쓰고 땅콩 서버에 저장하지 않는다. 반경 5km에서 진행 중이거나 7일 안에 시작하는 일정 중 시작일과 종료일이 확인된 행사만 반환한다.

- 응답은 `items`, `source_url`, `status`다. 항목은 `id`, `name`, `address`, `start_date`, `end_date`, `lat`, `lng`, `distance_m`, `image_url`을 담는다. `image_url`은 한국관광공사 대표 이미지의 HTTPS 주소 또는 `null`이다.
- `TOUR_API_SERVICE_KEY`가 없거나 오프라인 설정이면 `unconfigured`, 제공처 조회가 실패하면 `unavailable`과 공식 행사 일정 링크를 반환한다.

### `GET /api/places/nearby`

| 쿼리 | 기본 | 설명 |
|---|---|---|
| `lat`, `lng` | (필수) | 현재 위치. 위도 -90~90, 경도 -180~180 |
| `radius_m` | 500 | 50~5,000m |
| `status` | `before` | `before` \| `visited` \| `all`(`all`은 방문 전을 먼저, 그 안에서 거리순) |
| `limit` | 10 | 1~50 |

```bash
curl "http://127.0.0.1:8000/api/places/nearby?lat=37.5445&lng=127.0557&radius_m=500"
```

```json
{
  "items": [
    { "id": "pl_9f3a1c2e", "name": "어니언 성수", "has_coords": true, "distance_m": 128, "distance_label": "130m", "…": "…" }
  ],
  "total": 1,
  "matched": 1,
  "radius_m": 500,
  "status": "before",
  "limit": 10
}
```

- 각 항목은 Place + `distance_m`(Haversine, 미터) + `distance_label`(`130m`, `1.2km`).
- 좌표가 없는 장소(`has_coords=false`)는 지오펜스를 만들 수 없으므로 목록에서 뺀다.
- 요청한 사용자의 장소만 나간다(토큰의 소유자 범위).
- `total`은 실제로 내려준 개수(limit 적용 후), `matched`는 반경 안에서 찾은 전체 개수.

**개인정보**

- 현재 위치는 **거리 계산에만 쓰고 저장하지 않는다.** 응답에도 요청 좌표를 되돌려주지 않고(`center`·`origin` 없음)
  각 장소까지의 거리만 준다. 위치 이력 테이블도 없다(`tests/test_nearby.py`가 고정).
- 앱(iOS·Android)의 지오펜스와 알림 설정·이력은 기기에만 저장한다(`AsyncStorage`). 서버에는 저장 장소만 있다.
- 이 엔드포인트는 `GET` 쿼리로 좌표를 받으므로, 앱이 시작할 때 `uvicorn.access` 로거에 필터를 붙여
  이 경로의 쿼리를 `?<redacted>`로 지운다(`app/privacy.py`, 테스트로 고정). 경로·상태 코드는 그대로 남는다.
  뒤에 리버스 프록시나 APM을 둔다면 그쪽에서도 쿼리 로깅을 끄거나 마스킹한다.

## 15-4. 수익화 (issue #13)

### `POST /api/places/{id}/outbound`

길찾기·제휴 링크 클릭을 익명으로 센다. **누가 눌렀는지는 저장하지 않고** 장소·유형별 누적 수만 둔다.

```json
{ "type": "kakao_route" }
```

| `type` | 언제 |
|---|---|
| `kakao_route` | 카카오맵 길찾기 버튼 |
| `naver_route` | 네이버지도 길찾기 버튼 |
| `affiliate_booking` | 예약 제휴 링크 |

```json
{ "recorded": true, "type": "kakao_route", "count": 3 }
```

- 내 범위(토큰의 소유자)의 장소만 셀 수 있다. 다른 사람 장소 id면 `404 not_found`.
- 모르는 유형은 `422 invalid_request`.
- 저장 테이블은 `(place_id, event_type, count, updated_at)`뿐이다(`outbound_clicks`).
- 장소·계정을 지우면 그 장소의 카운터도 함께 지운다.

### `GET /api/billing/app-account-token`

광고 제거 결제를 이 계정에 묶는 StoreKit `appAccountToken`(UUID)을 준다. **토큰 필수**.
없으면 서버가 만들어 계정에 저장하고(계정마다 하나, 바뀌지 않는다), 다시 불러도 같은 값이다.

```json
{ "app_account_token": "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0" }
```

- 앱은 광고 제거를 살 때 이 값을 StoreKit 구매 요청의 `appAccountToken`으로 넣는다.
  Apple이 서명한 거래에 그 값이 남아, 계정을 바꿔도 다른 계정이 그 결제의 혜택을 받지 않는다.
- Google Play 결제도 같은 값을 `obfuscatedAccountId`로 넣는다(BillingFlowParams). Play는 조회 결과의
  `obfuscatedExternalAccountId`로 돌려주고, 서버가 그것을 이 값과 대조한다(Play 구매 토큰 자체에는 값이 없다).
- 아래 `POST /api/billing/ad-free/verify`는 영수증의 `appAccountToken`(Apple)이나
  `obfuscatedExternalAccountId`(Google)가 이 계정 값과 다르면 `409 account_token_mismatch`로
  거절한다(거래도 그 계정에 묶지 않는다).

### `POST /api/billing/ad-free/verify`

광고 제거 1회 결제(4,900원) 영수증을 검증하고 계정의 `ad_free`를 켠다. **토큰 필수**.

```json
{ "provider": "apple", "receipt": "<App Store 영수증>", "product_id": "com.seowoo.pinmap.ad_free", "restore": false }
```

`restore: true`는 사용자가 직접 **구매 복원**을 누른 요청이다. 계정 식별값이 없는 예전 Google Play
결제는 이 요청에서만 적용된다(자동 적용 금지).

```json
{
  "ad_free": true,
  "verified": true,
  "mode": "store",
  "provider": "apple",
  "product_id": "com.seowoo.pinmap.ad_free",
  "acknowledged": null,
  "user": { "id": "us_1a2b3c4d5e", "ad_free": true, "…": "…" },
  "message": "광고 제거를 적용했어요. 이제 광고 없이 써요."
}
```

| 상황 | 응답 |
|---|---|
| 검증 성공(스토어) | `200`, `mode: "store"` |
| 개발용 테스트 결제(`PINMAP_BILLING_TEST_MODE=true` 또는 로컬 인스턴스) | `200`, `mode: "test"` |
| 테스트 결제가 꺼져 있는데 `provider: test` | `403 test_mode_disabled` |
| 스토어 검증기 미연결 | `503 receipt_verifier_unavailable` |
| 위조·다른 상품 영수증 | `400 invalid_receipt` / `400 wrong_product` |
| 다른 계정에서 시작한 결제(`appAccountToken`·`obfuscatedExternalAccountId` 불일치) | `409 account_token_mismatch` |
| 계정 식별값이 없는 Play 결제를 자동 경로로 보냄(`restore` 없음) | `409 account_id_missing` |
| 같은 영수증을 다른 계정이 먼저 사용 | `409 receipt_already_used` |
| 빈 영수증 | `422 invalid_request` |

- 검증 실패 시 `ad_free`는 **바뀌지 않는다**. 성공한 뒤 같은 요청을 다시 보내도 결과가 같다(멱등).
- Google Play 거래는 이 계정에 적용한 **뒤** 승인(acknowledge)한다. 적용하지 못해 거절된 결제는
  승인하지 않으므로 그 계정으로 로그인했을 때 다시 받을 수 있다. 응답의 `acknowledged`는 승인 여부다
  (Apple·이미 승인된 거래는 `null`).
- `GET /api/auth/me`의 `user.ad_free`로 상태를 확인하고, 앱은 이 값이 `true`이면 광고 슬롯을 그리지 않는다.
- 실제 스토어 검증은 `app/services/billing.py`의 `set_receipt_verifier(provider, fn)`에 연결한다.
  운영 배포에서는 `PINMAP_BILLING_TEST_MODE=false`를 명시한다. Apple 쪽 검증기는
  `app/services/app_store.py`가 준비돼 있다(`PINMAP_APPLE_IAP_*` 키를 넣으면 서버가 시작할 때 연결된다).

### `GET /api/billing/quota`

오늘의 **AI 분석** 한도 상태. **토큰 필수**.

```json
{
  "quota": {
    "authenticated": true, "ad_free": false, "unlimited": false,
    "fair_use": false, "fair_use_daily_limit": null,
    "day": "2026-12-24", "used": 3, "limit": 5, "remaining": 2,
    "daily_free_limit": 5, "rewarded_bonus": 3, "rewarded_today": 0,
    "reward_max_per_day": 2, "rewards_left": 2, "reward_cooldown_left": 0,
    "reward_cooldown_seconds": 45, "daily_hard_limit": 15, "ad_free_daily_limit": 30,
    "resets_at": "2026-12-25T00:00:00+09:00", "resets_in_seconds": 43200
  }
}
```

- 세는 것은 **실제 OpenAI 분석이 일어난 요청만**이다. 지도 링크·직접 검색처럼 규칙만으로 끝나면 무제한이다.
- 한도 = `daily_free_limit`(5) + `rewarded_bonus`(3) × `rewarded_today`, 단 `daily_hard_limit`(15)을 넘지 않는다(최대 11회).
- `ad_free`(평생 광고 제거)는 무한이 아니라 `fair_use: true`, `limit: 30`(하루 공정사용 상한, `PINMAP_AI_AD_FREE_DAILY_LIMIT`)이다.
- 추천 7일 패스(`referral_pass: true`)도 `fair_use: true`, `limit: 15`(하루 상한)다. 공정사용 계정은 `rewards_left: 0`.
- 하루는 한국 시간(`Asia/Seoul`) 0시에 초기화된다.

### `POST /api/billing/rewarded-quota`

보상형 광고를 **끝까지 본 뒤** 오늘 한도에 +3회를 더한다. **토큰 필수.** 본문 없음(빈 객체).

```json
{ "granted": true, "quota": { "remaining": 4, "rewarded_today": 1, "…": "…" },
  "message": "광고 보상으로 오늘 AI 분석 3회를 더 쓸 수 있어요." }
```

| 상황 | 응답 |
|---|---|
| 성공 | `200`, 오늘 한도 +3회 |
| 쿨다운(기본 45초) 안 재요청 | `429 rewarded_quota_cooldown` + `retry_after_seconds`, `Retry-After` 헤더 |
| 하루 상한(기본 2번) 초과 | `429 rewarded_quota_daily_max`, `resets_at` |
| `ad_free`·7일 패스 계정 | `409 ad_free_unlimited` |

### AI 한도 오류 — `429 ai_daily_limit_reached`

`POST /api/places/extract`·`/api/places/extract-captures`와 공유 시트 분석 작업이 AI를 부를
차례에 오늘 횟수를 다 썼으면 이 코드로 거절한다(OpenAI는 호출하지 않는다).

```json
{
  "error": {
    "code": "ai_daily_limit_reached",
    "message": "오늘은 여기까지! 광고를 보면 3번 더 저장할 수 있어요.",
    "remaining": 0,
    "resets_at": "2026-12-25T00:00:00+09:00",
    "quota": { "used": 5, "limit": 5, "remaining": 0, "daily_free_limit": 5, "…": "…" }
  }
}
```

- 응답 모양(`code`·`remaining`·`resets_at`·`quota`)은 기존 앱(`aiQuota.ts`)이 그대로 읽는다.
  `ad_free`·7일 패스가 공정사용 상한에 닿으면 같은 코드지만 `quota.fair_use: true`이고
  메시지는 "오늘은 여기까지! 내일 다시 이용해 주세요."다.
- 비동기 작업(`POST /api/place-analysis-jobs`)은 접수는 성공하고, 분석이 그 차례에 닿으면
  `status: "failed"`, `error.code: "ai_daily_limit_reached"`가 된다. 보상을 받은 뒤
  `POST /api/place-analysis-jobs/{id}/retry`로 같은 링크를 다시 분석하면 된다.
- 캡처 여러 장(`extract-captures`)은 **사진 2장당 1회(올림)**로 센다: 1~2장=1회, 3~4장=2회 … 10장=5회.
  남은 횟수가 필요한 단위보다 적으면 아무것도 차감하지 않고 통째로 막는다. 이때 응답(캡처는
  `ai_limit`, 나머지는 위 429)의 `remaining`은 아직 남아 있는 횟수다.

### 전체 AI 회로 차단기 — `429 ai_global_limit_reached`

그날 모든 계정의 추정 AI 원가 합계가 `PINMAP_AI_GLOBAL_DAILY_COST_KRW`(기본 10,000원) 이상이거나
호출 수가 `PINMAP_AI_GLOBAL_DAILY_CALL_CAP`(기본 0=끔) 이상이면, 개인 한도와 무관하게 모든 AI
호출을 멈춘다(폭주 청구 방지).

```json
{
  "error": {
    "code": "ai_global_limit_reached",
    "message": "지금은 AI 분석 사용이 많아 잠시 멈췄어요. 내일 다시 시도해 주세요.",
    "scope": "global_daily", "day": "2026-12-24", "ai_calls": 1234,
    "est_cost_krw": 10050.0, "cost_limit_krw": 10000, "reason": "cost"
  }
}
```

- 개인 한도와 다른 코드라 앱의 한도 시트(광고 보상)는 뜨지 않고 서버 안내 문장이 보인다.
- 캡처 일괄 읽기는 응답의 `ai_limit`에 같은 코드를 담고, AI 없이 만들 수 있는 카드만 돌려준다.


## 15-5. 동선 짜기 — `POST /api/route`

저장한 장소 2~12곳과 출발지(현재 위치 또는 검색 지점)를 주면 **최근접 이웃 + 2-opt**로
방문 순서를 정리해 구간별/총 이동 거리·시간과 지도 선 좌표를 돌려준다(핀맵 보완).

```json
{
  "place_ids": ["pl_a", "pl_b", "pl_c"],
  "start": { "lat": 37.55, "lng": 127.0, "label": "현재 위치" },
  "mode": "walk",
  "return_to_start": false
}
```

| 필드 | 설명 |
| --- | --- |
| `place_ids` | 내 지도(소유자 범위)의 장소 id 2~12개. 중복은 접는다 |
| `start` | 없으면 고른 첫 장소에서 출발한다 |
| `mode` | `walk`(도보 1.25m/s) \| `car`(차 5.5m/s) |
| `return_to_start` | true면 마지막 장소에서 출발지로 돌아오는 구간을 더한다 |

응답에는 `stops[]`(각 `order`, `segment_from_prev`, `cumulative_distance_m`, `route_links`),
`legs[]`, `total{distance_m, distance_label, duration_min, stop_count, return_leg}`,
`polyline[[lat,lng], …]`, `optimized`, `warning`이 담긴다. 좌표가 없는 장소가 있으면
`400 no_coords`, 남의 장소가 섞이면 `404 place_not_found`.
거리·시간은 **직선 거리와 평균 속도**로 계산한 어림값이다(실제 길찾기는 지도 앱 링크로 넘긴다).

## 15-5-a. 동선 실제 길찾기 — `POST /api/routes/directions`

동선의 인접 구간 `stops[i] → stops[i+1]`을 카카오 실제 길찾기(도보·대중교통·차)로 불러온다(2026-12-21).
서버 환경변수 `KAKAO_REST_API_KEY`를 `Authorization: KakaoAK …` 헤더로만 쓴다(코드에 하드코딩하지 않는다).

```json
{
  "mode": "transit",
  "stops": [
    { "name": "출발", "lat": 36.3542, "lng": 127.4285 },
    { "name": "도착", "lat": 36.3325, "lng": 127.4342 }
  ]
}
```

| 필드 | 설명 |
| --- | --- |
| `mode` | `walk`(도보) \| `transit`(대중교통: 지하철·버스) \| `car`(자동차) |
| `stops` | 2~6곳(`name`, `lat`, `lng`). 인접 구간마다 카카오 API를 한 번씩 부른다 |

인증은 `POST /api/route`와 같은 `Authorization: Bearer <token>`을 쓴다(게스트·로그인 토큰 모두 동작).

```json
{
  "mode": "transit",
  "mode_label": "대중교통",
  "provider": "kakao",
  "status": "ok",
  "legs": [
    {
      "from_index": 0,
      "to_index": 1,
      "distance_m": 4920,
      "duration_sec": 2283,
      "summary": "버스+지하철 · 38분 · 환승 1회 · 1,550원",
      "steps": [
        {
          "guidance": "일반 616 (효촌마을아파트 > 대동역3번출구)",
          "type": "bus",
          "distance_m": 2305,
          "duration_sec": 557,
          "stops": ["효촌마을아파트", "대동역3번출구"],
          "vehicles": [{ "name": "616", "type": "일반" }]
        }
      ],
      "path": [[36.3542, 127.4285], [36.35, 127.43], [36.3325, 127.4342]]
    }
  ],
  "total": { "distance_m": 4920, "duration_sec": 2283, "leg_count": 1 },
  "warning": null,
  "generated_at": "2026-12-21T…"
}
```

- `steps[]`: `guidance`, `type`(`walk`·`bus`·`subway`·`train`·`left`·`right`·`start`·`end`…), `distance_m`, `duration_sec`, 선택 `stops`(정류장·역 이름 목록), 선택 `vehicles`(버스 번호·지하철 노선명).
- `path`: 지도에 그릴 실제 경로 `[[위도, 경도], …]`. 카카오 원본 `[경도, 위도]`를 뒤집고, 240점을 넘으면 고르게 솎아 낸다. 시작·끝은 보낸 좌표에 맞춘다.
- `summary`: 도보는 `도보 52분 · 3.4km`, 대중교통은 타입·시간·환승·요금, 자동차는 시간·거리·택시비·통행료.
- 한 구간이 실패하면 `status: "partial"`과 `failed_legs: [{ from_index, to_index, reason }]`를 남기고 성공 구간만 `legs`에 담는다. 한도가 아닌 실패로 모두 실패하면 `502 directions_failed`.
- 캐시: 같은 `(mode, 출발·도착 좌표 소수점 5자리 ≈ 1.1m)` 구간은 10분간 인메모리 캐시로 답한다. 캐시로 답할 때도 `path` 첫·끝점은 이번 요청의 원래 좌표로 맞추므로 GPS 1m 안팎의 흔들림은 재조회하지 않고, 2m 이상 떨어진 다른 지점은 따로 조회한다. 캐시에 답한 구간은 아래 호출 한도에 세지 않는다.
- 호출 한도: 카카오 실제 호출 시도(재시도 포함)만 센다. **계정(`owner_id`)별·IP별 분당 20회**, **수단별 전체 일일 예산 도보 800·대중교통 800·자동차 5,000회**(KST 자정 초기화, 무료 일일 쿼터 도보 1,000·대중교통 1,000·자동차 10,000건보다 보수적). 일일 예산은 DB 표 `route_directions_daily_quota`의 (날짜 `YYYY-MM-DD` KST, 수단) 행에 원자적으로 차감한다(조건부 `UPDATE ... WHERE used + 1 <= 한도`). 그래서 서버가 재시작되거나 프로세스가 여러 개여도 합산이 유지되고, 동시 다발 요청에서도 한도를 넘지 않는다.
- 한도 도달 시: 해당 구간은 호출하지 않고 `failed_legs`에 `reason: "rate_limited"`(분당) 또는 `"daily_budget_exceeded"`(일일 예산)를 남긴다. 다른 구간이 성공했으면 `status: "partial"`, 모든 구간이 한도로 실패했으면 `200` with `status: "limited"`, `legs: []`, `failed_legs`를 돌려준다. 앱은 이때도 오류로 끊기지 않고 기존 직선 거리 추정 안내를 유지한다(`429`/`503` 응답도 직선 거리 추정으로 폴백).
- `KAKAO_REST_API_KEY`가 없으면 `503 directions_unavailable`(화면은 기존 직선 거리 추정으로 폴백).
- 요청 검증 실패(2곳 미만·7곳 이상·범위 밖 좌표·모르는 `mode`)는 `422 invalid_request`.

## 15-5-b. AI 자연어 코스 추천 — `POST /api/courses/recommend`

"오늘 대전 둔산동 데이트 코스 짜줘"처럼 **한 줄로 물으면** 지역·테마·분위기를 읽고
서로 다른 테마의 코스 **2~3개**를 돌려준다(트리플·마이로·데이트립식 흐름).

```json
{
  "prompt": "오늘 대전 둔산동 데이트 코스 짜줘",
  "theme": "데이트",
  "lat": 36.3504,
  "lng": 127.3845,
  "mode": "walk",
  "limit": 3
}
```

| 필드 | 설명 |
| --- | --- |
| `prompt` | 자연어 요청(1~200자). 동네(예: `성수동`, `대전 둔산동`)와 테마를 함께 읽는다 |
| `theme` | 선택. 빠른 칩: `데이트` \| `카페투어` \| `맛집탐방` \| `저녁술집` \| `혼자산책` |
| `lat`·`lng` | 선택. 현재 위치를 출발지로 삼는다(둘 다 보내야 한다) |
| `mode` | `walk`(기본) \| `car` |
| `limit` | 만들 코스 수 2~3(기본 3) |

동작
- 입력 문장에서 동네·테마(데이트·카페·맛집·술집·산책)와 분위기 태그(조용한·야경·가성비·사진맛집·데이트·웨이팅)를 읽는다.
- 후보는 ① 내가 저장한 곳 중 그 동네/키워드에 맞는 곳 + ② 카카오·네이버 장소 검색(`precision=exact`만)을 합친다.
  검색 키가 없거나 실패하면 저장한 곳만으로 코스를 만든다(오프라인·CI에서도 동작).
- 코스마다 방문 순서는 `POST /api/route`와 같은 **최근접 이웃 + 2-opt**다.

응답

```json
{
  "prompt": "오늘 대전 둔산동 데이트 코스 짜줘",
  "region": "대전 둔산동",
  "region_short": "둔산동",
  "parsed": { "themes": ["date"], "moods": [], "region_names": ["둔산동", "대전 둔산동"] },
  "courses": [
    {
      "id": "date-1",
      "theme": "date",
      "theme_label": "데이트",
      "title": "둔산동 데이트 코스",
      "description": "맛집에서 한 끼 하고 카페에서 쉬고, 마지막은 가볍게 걷는 순서예요.",
      "summary": "둔산동 국밥집 → 둔산동 로스터리 → … 3곳",
      "stops": [
        {
          "order": 1,
          "place_id": "pl_9f3a1c2e",
          "name": "둔산동 국밥집",
          "category": "맛집",
          "address": "대전 서구 둔산동",
          "region": "둔산동",
          "lat": 36.3512,
          "lng": 127.3782,
          "is_saved": true,
          "source": "saved",
          "source_url": null,
          "segment_from_prev": { "distance_m": 0, "distance_label": null, "duration_min": 0 },
          "links": { "kakao": { "app": "kakaomap://route?ep=36.3512,127.3782&by=car", "web": "https://map.kakao.com/…" }, "naver": { "app": "nmap://route/public?…", "web": "https://map.naver.com/…" } }
        }
      ],
      "total": { "distance_m": 820, "distance_label": "820m", "duration_min": 11, "stop_count": 3, "saved_count": 3, "new_count": 0 },
      "polyline": [[36.3512, 127.3782], [36.3501, 127.3766], [36.3493, 127.3794]],
      "mode": "walk",
      "mode_label": "도보"
    }
  ],
  "count": 3,
  "saved_used": 4,
  "external_found": 0,
  "warnings": ["대전 둔산동 장소 검색 결과가 없어 내가 저장한 곳으로만 짰어요."],
  "warning": "직선 거리와 평균 속도로 계산한 어림값이에요. 실제 길찾기는 지도 앱에서 확인해 주세요.",
  "generated_at": "2026-12-02T00:10:00+09:00"
}
```

- `stops[].is_saved=false`인 곳은 앱의 **"이 코스 내 지도에 한꺼번에 담기"** 버튼으로
  `POST /api/places/batch`에 그대로 넣어 저장한다(이름·주소·좌표·카테고리·`source_url`).
- `lat`·`lng` 중 하나만 보내면 `400 no_location`. 코스를 만들 수 없으면 `courses=[]`와 `warnings`로 이유를 알린다.
- 거리·시간은 직선 거리와 평균 속도(도보 1.25m/s·차 5.5m/s)로 계산한 어림값이다.

## 15-6. 장소 사진 — `POST /api/places/{id}/photos`

음식·분위기 사진을 붙인다(base64, 장소당 5장, 한 장 2MB 이하). 응답에는 픽셀 대신
추측하기 어려운 사진 id로 만든 `<img>` 주소만 담는다.

```json
{ "data_base64": "iVBORw0KGgo…", "mime": "image/jpeg", "caption": "웨이팅 20분", "width": 1024, "height": 1024 }
```

- `POST /api/places/{id}/photos` → 201 `{photo, photos[], photo_count}`. 5장을 넘으면 `400 photo_limit`,
  이미지 시그니처가 아니면 `400 unsupported_photo`, 2MB 초과는 `413 photo_too_large`.
- 저장 전 서버가 큰 사진을 줄인다(2026-12-24): 긴 변 1200px 초과 또는 200KB 초과 사진은 EXIF 방향을
  편 뒤 **긴 변 1200px·JPEG 품질 80**으로 다시 인코딩하고 `photo.width`·`height`·`byte_size`도 새 값으로
  돌려준다(투명 PNG는 PNG 유지, 전부 불투명한 PNG는 JPEG). 이미 작고 가벼운 사진은 원본 그대로다.
  `POST /api/places/batch`로 붙이는 캡처 사진도 같은 축소를 거친다.
- `GET /api/photos/{photo_id}` → 이미지 원본(bytes). 사진 id를 아는 사람만 열 수 있다(공유 링크와 같은 방식).
  `?w=200` 처럼 폭(40~1600)을 주면 카드용 썸네일(JPEG, 투명 PNG는 PNG)을 준다. 원본보다 크게 늘리지 않고,
  잘못된 폭은 422 대신 원본으로 답한다. `Place.photos[].thumb_url`(=`/api/photos/{id}?w=200`)이 함께 온다.
- 사진 주소에는 이 사진 전용 서명과 만료(`e=`·`s=`)가 붙는다. 만료는 유효 시간의 절반을 한 칸으로 올림해서
  **같은 칸 안의 재요청(30초 폴링하는 파티·공유 지도)은 같은 주소**를 받는다 — 이미지 캐시가 그대로 살아 있다.
  남은 유효 시간은 항상 원래 TTL의 절반 이상이고, 칸이 넘어가거나 만료가 지나면 새로 받아야 한다.
- `DELETE /api/places/{id}/photos/{photo_id}` → `{deleted, photos[], photo_count}`.
- `Place.photos[]`·`photo_count`는 목록·상세·공유 지도 어디에서나 함께 온다.

## 15-7. 공유 핀 좋아요·한줄 코멘트 — `/api/collections/{slug}/places/{place_id}/…`

링크를 받은 사람이 핀마다 하트와 한 줄을 남긴다. 로그인 없이도 되고, 서버는 **누가 눌렀는지를
계정과 연결해 남기지 않는다**(로그인 사용자 `u:{user_id}`, 비로그인 기기 `a:{viewer_key}`).

- `POST …/like` `{ "liked": true | false | null, "viewer_key": "…" }` → `{place_id, like_count, liked_by_me}`.
  본문의 `liked`를 비우면 토글이다. 비로그인데 `viewer_key`가 없으면 `400 viewer_key_required`.
- `POST …/comments` `{ "body": "웨이팅 20분", "author_name": "민지" }` → 201 `{comment, comments[], comment_count}`.
  `body`는 1~120자, `author_name`은 20자(비우면 `익명`). 계정 이름은 자동으로 쓰지 않는다.
- `DELETE /api/collections/{slug}/comments/{comment_id}` → 쓴 사람 또는 공유 지도 주인만 지운다.
- `POST /api/collections/{slug}/comments/{comment_id}/report` `{ "viewer_key": "…" }` → 남의 코멘트 신고.
  같은 사람은 여러 번 눌러도 한 번만 세고, 3회(`PIN_COMMENT_REPORT_HIDE_THRESHOLD`)에서 `hidden=1`로 자동 숨김한다.
  응답 `{reported, comment_id, report_count, hidden, duplicate}`. `/api/shared-maps/{share_token}/…`도 같은 처리다.
- 욕설·비하, 링크·연락처·반복 같은 광고·스팸은 `400 comment_blocked`(`app/services/content_filter.py`).
- 코멘트에 `author_key`(계정·닉네임을 노출하지 않는 해시)와 `hidden`이 붙는다. 숨겨진 글은 목록에서 빠지되 쓴 사람에게는 남는다.
- `GET /api/collections/{slug}?viewer_key=…` 응답의 각 아이템에 `photos[]`, `like_count`,
  `liked_by_me`, `comments[]`가 붙는다. 링크를 폐기하면 좋아요·코멘트도 함께 지운다.

## 15-8. 캡처 일괄 담기 — `POST /api/places/extract-captures` · `POST /api/places/batch`

사진첩의 스크린샷을 **최대 10장** 고르면 장소 후보를 만들고, 후보 카드를 한 번에 저장한다.
(Central Save + 피드맵에서 가져온 흐름. 앱은 홈·담기 시트의 **캡처로 담기**에서 들어간다.)

### `POST /api/places/extract-captures`

```json
{
  "captures": [
    { "data_base64": "iVBORw0KGgo…", "mime": "image/png",
      "text_hint": "📍성수동 어니언 성수\n주말 웨이팅 30분", "name_hint": null }
  ]
}
```

- `captures`는 1~10장(`422`). 한 장 2MB 이하, JPEG·PNG·WEBP·HEIC만(`400 unsupported_photo`·`413 photo_too_large`).
- **분당 10회**(`EXTRACT_CAPTURES_RATE_LIMIT`, 배치 요청 단위). 넘으면 `429 rate_limited`와 `Retry-After`.
  한 배치는 비전 읽기 5병렬로 16초 안팎(최악 80초)이라 정상 사용자는 1분에 3~4회를 넘기기 어렵다.
  이 한도는 요청 빈도만 막고 **하루 차감(`used`) 방식은 바꾸지 않는다**.
- 캡션에 도쿄·시부야 같은 **해외 신호**가 있는데 지도 검색이 국내 좌표만 찾으면 좌표를 비우고
  `coord_accuracy: null`, `needs_review`에 `coords`를 넣는다(검증 안 된 좌표를 `exact`로 보이지 않는다).
  이름·메뉴처럼 캡션에서 읽은 값은 그대로 둔다. 해외 지오코딩은 아직 하지 않는다.
- `text_hint`가 없고 `OPENAI_API_KEY`가 있으면 캡처 이미지를 `gpt-6-luna` **비전 입력**으로 보내
  화면 속 상호명·동네·카테고리·핵심 메뉴를 JSON으로 읽고, 읽은 `name + region`으로 카카오 로컬 검색을
  한 번 더 돌려 실제 좌표(`exact`)까지 맞춘다(`provider: openai_vision`, `text_source: vision`).
- 키가 없으면 OCR 엔진(`tesseract`)이 이미지 글자를 읽고, 그것도 없으면 `text_hint`·`name_hint`만 쓴다.
  둘 다 없으면 **상호명을 직접 넣는 카드**를 준다(`has_name: false`, `needs_review: ["name", …]`). 흐름은 끊기지 않는다.
- 응답은 이미지를 되돌려주지 않는다(앱이 원본을 들고 있다가 저장할 때 사진으로 붙인다).

```json
{
  "provider": "offline_rules",
  "ocr_available": false,
  "count": 1,
  "named_count": 1,
  "items": [
    {
      "index": 0,
      "draft": { "name": "어니언 성수", "region": "성수동", "address": null, "category": "카페",
                 "ai_summary": { "headline": "성수동 카페 · 팡도르", "bullets": [] },
                 "tags": ["웨이팅"], "…": "Place와 같은 필드" },
      "candidates": [],
      "confidence": 0.82,
      "needs_review": ["address", "coords"],
      "warnings": ["이 환경에서는 캡처의 글자를 읽지 못했어요. 카드에서 상호명을 넣으면 사진과 함께 저장돼요."],
      "text_read": "📍성수동 어니언 성수 주말 웨이팅 30분",
      "text_source": "text_hint",
      "has_name": true,
      "photo": { "mime": "image/png", "width": null, "height": null }
    }
  ],
  "warnings": ["…"]
}
```

`text_source` ∈ `text_hint | vision | ocr | none`, `provider` ∈ `openai_vision | tesseract | offline_rules`.
비전이 동네·메뉴만 읽고 상호명을 못 읽으면 `name: null`로 두고 앱의 확인 카드가 채운다.

**AI 일일 한도에 막혔을 때**(429 `ai_daily_limit_reached`):

- 한도 신호를 빈 카드로 덮지 않고 응답의 `ai_limit`에 담아 돌려준다(앱은 이 값으로 `AiQuotaSheet`를 띄운다).

```json
{
  "count": 2, "named_count": 1,
  "items": [
    { "index": 0, "has_name": false, "ai_limited": true,
      "warnings": ["오늘 무료 AI 읽기 횟수를 다 써서 이 캡처는 AI로 읽지 못했어요. 상호명을 넣으면 사진과 함께 저장돼요."] },
    { "index": 1, "has_name": true, "draft": { "name": "어니언 성수", "…": "…" } }
  ],
  "ai_limit": { "code": "ai_daily_limit_reached", "remaining": 0,
               "resets_at": "2026-12-08T00:00:00+09:00", "message": "오늘 무료 AI 분석을 다 썼어요. …" }
}
```

- AI가 필요 없는 캡처(붙인 글자·상호명만으로 확실한 캡처)는 한도와 상관없이 그대로 읽힌다.
- 한도에 막힌 캡처는 AI 없이(붙인 글자·상호명만으로) 한 번 더 읽어 만들 수 있는 카드는 남긴다(`ai_limited: true`).
- 한 장의 일반 오류(비전 타임아웃 등)도 그 카드만 빈 후보로 두고 나머지 결과는 그대로 돌려준다(부분 성공).

### `POST /api/places/batch` → 201

```json
{
  "skip_existing": true,
  "items": [
    { "place": { "name": "어니언 성수", "region": "성수동", "category": "카페", "tags": ["브런치"] },
      "photo": { "data_base64": "iVBORw0KGgo…", "mime": "image/png", "caption": "캡처로 저장" } }
  ]
}
```

```json
{ "created": [ /* Place */ ], "skipped": [ { "index": 0, "place_id": "pl_…", "name": "어니언 성수" } ],
  "failed": [ { "index": 1, "code": "unsupported_photo", "message": "…" } ],
  "count": 1, "skipped_count": 1, "failed_count": 1, "total": 2 }
```

- 항목은 최대 10곳. 한 항목이 실패해도 나머지는 계속 저장한다(부분 성공).
- `skip_existing`(기본 `true`)이면 내 지도에 같은 가게(`canonical_place_key`)가 있을 때 새로 만들지 않고 `skipped`로 알린다.
- `photo`를 주면 **그 캡처 원본이 장소의 첫 사진**이 된다(`place_photos`, 장소당 5장 규칙 그대로).
  나중에 "왜 저장했는지"가 사진 한 장으로 남는다.

## 15-9. 파티(모임) 공동 지도 · 투표 · 취향 매칭 (모임 기능)

파티 하나에 **초대 코드**(6자, 헷갈리는 0·o·1·l·i 제외)를 발급한다. 코드를 아는 사람은 로그인 전에도
후보·득표를 **미리 구경**할 수 있고, 참여·투표는 게스트/소셜 토큰(1초 진입)으로 한다.
응답 어디에도 계정 id·다른 사람의 저장 장소 id는 나가지 않는다.

### `POST /api/parties` → 201

```json
{ "title": "이번 주 토요일 성수 모임", "memo": "성수 골목 카페 위주로", "meet_date": "2026-12-05 15:00" }
```

```json
{
  "id": "pt_1a2b3c4d5e", "invite_code": "k7m2q9", "title": "이번 주 토요일 성수 모임",
  "memo": "성수 골목 카페 위주로", "meet_date": "2026-12-05 15:00",
  "member_count": 1, "place_count": 0, "is_member": true,
  "deep_link": "pinmap://party/k7m2q9",
  "share_url": "https://pinmap-api.onrender.com/party/k7m2q9",
  "share_text": "이번 주 토요일 성수 모임 · 2026-12-05 15:00\n초대 코드: k7m2q9 (1명)\n같이 갈 곳, …\nhttps://pinmap-api.onrender.com/party/k7m2q9",
  "viewer": { "authenticated": true, "is_member": true, "can_vote": true },
  "members": [ { "name": "서우", "joined_at": "…", "is_owner": true, "is_me": true, "match": null } ],
  "items": [],
  "match": { "overlap_count": 0, "match_percent": 0, "overlap_places": [] }
}
```

### `GET /api/parties` · `GET /api/parties/{code}`

- `GET /api/parties`: 내가 만들었거나 참여한 파티 요약 목록(`items`, `total`).
- `GET /api/parties/{code}`: 초대 코드로 상세. **토큰 없이도** 열린다(공개 미리보기).
  `viewer.authenticated=false`면 `match`는 `null`이다. `PN-` 접두사·대문자·공백은 무시한다.

### `POST /api/parties/{code}/join`

```json
{ "display_name": "민지" }
```

초대 코드로 합류(멱등). 응답은 `joined:true`와 파티 상세 전체다.

### `POST /api/parties/{code}/places` → 201 (이미 있는 곳이면 200)

```json
{ "place_id": "pl_1a2b3c4d" }
```
```json
{ "name": "새 후보", "region": "성수동", "category": "카페", "note": "여기 가자" }
```

- `place_id`는 **내 저장 장소**만 올릴 수 있고, 이름·동네·좌표를 복사한다(샘플 시드는 거절).
- 이름으로 올리면 좌표가 없을 때 오프라인/카카오 지오코딩으로 한 번 채운다.
- 같은 가게(`canonical_place_key`)는 파티에 한 번만 올라간다(`created:false`).

### `POST /api/parties/{code}/places/{item_id}/vote`

```json
{ "liked": true }
```

`여기 가고 싶어! ❤️` 투표. `liked`가 없으면 토글, `true/false`면 그 상태로 맞춘다(같은 사람 여러 번 → 한 표).
**파티원만** 누를 수 있다(미리보기만 한 사람은 `403 not_member`). 응답:

```json
{ "item_id": "pi_…", "vote_count": 2, "voted_by_me": true,
  "items": [ { "rank": 1, "name": "어니언 성수", "vote_count": 2, "voted_by_me": true, "place_id": null, "mine": false, … } ],
  "message": "여기 가고 싶어! ❤️" }
```

`items`는 득표 내림차순(동점이면 먼저 올린 순)이고 `rank`로 1·2·3등 배지를 그린다.

### `POST /api/parties/{code}/route?limit=4&mode=walk`

표를 받은 상위 후보(최대 8곳)로 동선을 짠다. 파티원만. 투표한 곳이 2곳 미만이면 `400 not_enough_places`.
응답은 `POST /api/route`와 같은 모양(`stops`·`legs`·`total`·`polyline`)에 `party_invite_code`가 붙는다.

### 취향 매칭률 · 겹치는 찐맛집 (`match`)

`GET /api/parties/{code}`의 `match`(나 vs 다른 멤버 전원)와 `members[].match`(나 vs 그 멤버):

```json
{ "overlap_count": 2, "match_percent": 33,
  "overlap_places": [ { "name": "어니언 성수", "region": "성수동", "category": "카페",
                        "match_type": "same_place", "distance_m": 0,
                        "my_place_id": "pl_…", "their_place_id": "pl_…" } ] }
```

- 같은 가게: `canonical_place_key`가 같거나, 좌표가 **정확한**(`exact`·`manual`) 두 곳이 100m 안.
  동네 대표 좌표(`approx`)만 있는 곳은 거리로 묶지 않는다(같은 동네 가게가 전부 겹치게 되므로).
- `match_percent = 겹침 ÷ 합집합 × 100`(자카드). 내가 10곳·친구가 1곳이고 그 1곳이 겹칠 때 100%라고
  말하지 않기 위해서다.

### 초대 웹 페이지 — `GET /party/{code}` · `GET /join?ref=`

카카오톡·문자에 링크를 붙였을 때 앱이 없어도 보이는 페이지다(OG 메타 포함, 로그인 불필요).

- `/party/{code}`: 파티 이름·초대 코드·후보 상위 5곳 + `pinmap://party/{code}` 버튼. 없는 코드면 404.
- `/join?ref=PN-AB3K`: 추천코드와 "둘 다 7일 패스" 안내 + `pinmap://join?ref=…` 버튼. 형식이 틀리면 404.
- `share_text`(파티)에는 `/party/{code}` 주소가 함께 들어가고, `share_url` 필드로도 준다(절대 주소는 요청 host 기준).

## 15-10. 추천코드(레퍼럴) — `/api/referrals`

### `GET /api/referrals/me`

```json
{
  "code": "PN-AB3K", "invited_count": 2, "applied_code": null,
  "reward": { "label": "초대 보상 땅콩 패스 7일", "days": 7, "status": "none", "active_until": null },
  "share_text": "내 코드 넣고 땅콩 시작하면 둘 다 혜택!",
  "deep_link": "pinmap://join?ref=PN-AB3K",
  "invite_url": "https://pinmap-api.onrender.com/join?ref=PN-AB3K"
}
```

토큰 필수. 코드가 없으면 처음 요청할 때 만들어 계정에 붙는다(`user.referral_code`).

### `POST /api/referrals/apply`

```json
{ "code": "PN-AB3K" }
```

- 자기 자신 금지(`400 own_code`), 1회 제한(`409 already_applied`), 없는 코드(`400 code_not_found`),
  형식 오류(`400 invalid_code`).
- 성공하면 **나와 코드 주인 둘 다** 7일 패스를 받는다(이미 남은 기간이 더 길면 늘리지 않는다).
- 응답은 `applied:true` + 내 추천 요약(`code`는 내 코드, `applied_code`가 내가 넣은 코드) + 최신 `user`.

### `POST /api/auth/quick` — 1초 진입

```json
{ "provider": "guest", "display_name": "서우", "invite_code": "PN-AB3K", "party_code": "k7m2q9" }
```

`provider`는 `guest`\|`apple`\|`google`\|`kakao`\|`naver`. 그 방식의 자격 증명(`identity_token`·`id_token`·
`code`+`redirect_uri`·`access_token`)을 함께 보내면 **한 호출로** user 생성·토큰 발급·혜택·파티 참여가 끝난다.
닉네임·약관 화면을 따로 두지 않기 위한 문이다(응답은 14.6과 같고 `referral`·`party`가 붙는다).

## 15-11. 공유·초대 웹 관심 클릭·ref 계측 (D-1, 2026-12-18)

앱이 출시되기 전에는 공유 링크를 받은 사람이 누를 것이 '앱에서 열기'뿐이었다. 그래서 공유·초대 웹
(`/m`·`/p`·`/f`·`/party`)에 **`🥜 출시 알림 신청`** 버튼을 두고 클릭만 센다. 이메일·전화번호·기기 id를
받지 않으므로 개인정보 처리방침의 수집 항목이 늘지 않는다.

- `PINMAP_APP_STORE_URL`(예: `https://apps.apple.com/kr/app/id6842753859`)을 넣으면 같은 버튼이
  **설치 링크**(`install_click`)로 바뀐다. 출시 당일 환경변수만 채우면 된다.
- ref id는 공유물을 가리키는 짧은 문자열이다: `m-<slug>`·`p-<slug>`·`f-<code>`·`party-<code>`.
  링크(`?ref=`)와 딥링크(`pinmap://m/<slug>?ref=m-<slug>`)에 실려 다니고, API 응답의 새 필드
  `ref`·`share_url_ref`·`deep_link_ref`로도 나간다(기존 `share_url`·`deep_link`는 그대로).
- 상단에는 `땅콩 · 저장한 곳을 같이 가는 계획으로`를 고정한다(D-7).

### `POST /api/share/interest`

```json
{ "kind": "interest", "target": "m:ab12cd34", "ref": "m-ab12cd34" }
```

```json
{ "recorded": true, "kind": "interest", "target": "m:ab12cd34", "ref": "m-ab12cd34", "count": 3 }
```

로그인 없이 부를 수 있다(IP당 분당 60회). `kind`는 `interest`\|`install_click`이고, `target`은
`m:`\|`p:`\|`f:`\|`party:` + 키다(형식이 틀리면 `web`으로 센다). `count`는 그 날·그 공유물의 누적 수다.

### `POST /api/attribution/first-open`

```json
{ "ref": "m-ab12cd34", "platform": "ios" }
```

앱 첫 실행 어트리뷰션(다음 빌드에서 앱이 부를 자리). 지금은 서버 뼈대만 있고 `app_open`은 0으로 남는다.
기기 id·계정을 받지 않고 `ref`·플랫폼만 센다. `ref` 형식이 틀리면 `400 invalid_ref`.

### `GET /api/share/interest/summary?days=7`

```json
{ "summary": { "since": "2026-12-12", "days": 7, "totals": { "interest": 12 }, "by_channel": { "web": 12 } }, "app_store_url": null }
```

최근 1~90일 합계만 준다(공유물·방문자 단위 목록은 주지 않는다). 로그인 없이 볼 수 있다.

## 16. 저장소 전환 (SQLite ↔ PostgreSQL)

| 환경변수 | 기본 | 설명 |
|---|---|---|
| `INSTA_PLACE_DB` | `app/data/places.db` | SQLite 파일 경로 |
| `DATABASE_URL` | – | `postgresql://…`가 있으면 SQLite 대신 PostgreSQL. Supabase·Fly Postgres 모두 이 형식 |

- 스키마: SQLite는 `app/db.py`가 기존 파일에 `owner_id`·`canonical_place_key`·`users.ad_free`를 `ALTER TABLE`로 채우고,
  비어 있는 정규화 키를 자동으로 계산해 넣는다. PostgreSQL은 `docs/migrations/001_init_postgres.sql`과
  같은 DDL을 시작 시 적용한다(이미 만든 DB는 `002_outbound_and_ad_free.sql`·`003_pindmap_parity.sql`·`004_tags_and_capture.sql`·`005_parties_referrals.sql`).
  공유 링크는 `shared_collections`(slug·장소 id 배열·열람/담김 수), 익명 클릭 수는 `outbound_clicks`,
  파티는 `parties`·`party_members`·`party_places`·`party_votes`, 추천코드는 `users.referral_code`에 저장한다.
- 기존 SQLite 데이터 이전: `docs/migrations/README.md`, `scripts/copy_sqlite_to_postgres.py`.
- `GET /api/health`의 `db` 값은 `places.db` 또는 `postgres:호스트/DB명`(비밀번호 없음).

## 사용자 지도 폴더

폴더 관리 요청은 내 지도 범위에서 처리한다. 다른 사용자의 폴더는 `404 folder_not_found`다.

| 메서드 | 경로 | 요청과 응답 |
| --- | --- | --- |
| GET | `/api/folders` | `{items, total}`. 폴더당 장소 미리보기 최대 3곳 |
| POST | `/api/folders` | `{title, emoji?, place_ids?}` → 201, 폴더 상세 |
| GET | `/api/folders/{id}` | 폴더 상세. `items`에 메모를 포함한 내 장소 전체 |
| PATCH | `/api/folders/{id}` | `{title?, emoji?}` → 폴더 상세. `emoji: null`로 제거 |
| DELETE | `/api/folders/{id}` | `{deleted: true, id}`. 내 지도에 저장한 장소는 유지 |
| POST | `/api/folders/{id}/places` | `{place_ids: [...]}` 또는 `{place_id}` → 폴더 상세 |
| DELETE | `/api/folders/{id}/places/{place_id}` | 폴더 상세. 장소는 유지 |
| POST | `/api/folders/{id}/share` | `{share_code, share_url, deep_link, share_text, place_count, title, emoji}`. 기존 코드 재사용 |
| DELETE | `/api/folders/{id}/share` | 공유 폐기 후 폴더 상세. 기존 링크는 404 |
| GET | `/api/shared-folders/{code}` | 공개 `{title, emoji, place_count, items, shared_by: null}` |
| POST | `/api/shared-folders/{code}/import` | 로그인 필요. `{created_count, skipped_count, total, message, places}` |
| GET | `/f/{code}` | 카카오톡 OG·장소 카드·앱 열기 버튼이 있는 HTML. 잘못된 코드는 404 |

폴더는 `id, title, emoji, place_count, place_ids, created_at, updated_at, share_code, share_url, deep_link, items`를 반환한다.
미리보기에는 `id, name, category, region, photos, lat, lng`가 들어간다.
제목은 앞뒤 공백을 제거한 뒤 1~40자다. 빈 제목은 `400 empty_title`이다.
이모지는 1~8자다. 담을 때 다른 사람의 장소를 건너뛰고, 유효한 장소가 없으면 `400 no_places`다.
같은 장소를 다시 담으면 기존 순서를 유지한다. 계정 삭제 응답에는 `folders_deleted`가 포함된다.

공유 링크는 `/f/{code}`와 `pinmap://f/{code}`를 쓴다. 공개 장소는
`name, region, address, category, menu, summary, ai_summary, tags, lat, lng, coord, photos, route_links, affiliate`만 제공한다.
`menu`는 메뉴 목록이고 `coord`는 좌표 정확도다. 로그인한 열람자에게는 `already_saved`를 제공한다.
공유 폴더를 내 지도에 담을 때 같은 정규화 키의 장소는 건너뛴다. 개인 메모와 방문 도장은 새 장소에 옮기지 않는다.

## 3단계(재밌음·바이럴) 엔드포인트

### 장소 1곳 공유 (#20·#21·#22·#26)

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| POST | `/api/places/{id}/share` | 내 장소 하나를 링크로 만든다 `{include_notes?, include_visits?}` → 201. 같은 공개 범위로 다시 부르면 같은 링크. 응답은 `PlaceShare`. |
| GET | `/api/shared-places/{slug}` | 로그인 없이 공유 장소 열람. 남의 링크를 열면 `view_count`가 오른다. |
| DELETE | `/api/shared-places/{slug}` | 소유자만 폐기. 지운 링크는 곧바로 404. |
| GET | `/p/{slug}` | 공유 장소 웹 페이지(OG 메타 포함). 흰 카드로 사진·카테고리·주소·메뉴와 **네이버/카카오 지도** 버튼, `pinmap://p/{slug}`('땅콩 앱으로 보기')를 보여 준다(2026-12-17). |
| GET | `/og/place/{slug}/card.png` | 1200×630 동적 OG 카드(PNG). 그리지 못하면 `/static/og-share.png`로 307. |
| GET | `/og/place/{slug}/story.png` | 1080×1920 인스타 스토리 카드(PNG). |
| GET | `/og/collection/{slug}/card.png` | 공유 코스의 동적 OG 카드. `/m/{slug}`의 `og:image`가 이 주소다. |

`PlaceShare`는 `slug, url(/p/…), share_url, deep_link(pinmap://p/…), card_url, story_url, name, region, address, category, summary, tags, menus, lat, lng, has_coords, coord_label, note, rating, visited, visit_verdict, include_notes, include_visits, place_count, view_count, created_at, photo_ids`를 준다.
메모·별점은 `include_notes`, 방문 기록(`visited`·`visit_verdict`)은 `include_visits`를 켰을 때만 값이 있다(기본 비공개). 계정 id는 어느 응답에도 없다.
공유 장소는 **만든 시점의 이름·좌표·메뉴를 떠 둔다**. 나중에 내 장소 이름을 바꿔도 보낸 카드는 바뀌지 않는다.

### 앱 '의견 보내기' — `POST /api/feedback` → 201

앱 안에서 보낸 한 줄 피드백(버그 제보·기능 제안·기타)을 DB에 쌓는다(별도 구글폼 없이).

```json
{ "category": "bug", "message": "사진이 안 떠요", "app_version": "0.2.0", "build": "1217", "platform": "ios" }
```

- `category`: `bug` · `idea` · `etc`(기본 `etc`). 그 밖의 값은 `422`.
- `message`: 앞뒤 공백을 떼고 1~1000자. 빈 값은 `422`.
- 로그인 전에도 보낼 수 있다(토큰이 없거나 만료돼도 익명으로 저장). 같은 네트워크에서 분당 10건까지(`FEEDBACK_RATE_LIMIT`).
- 응답: `{"ok": true, "id": "fb_…", "created_at": "…"}` — 이름·이메일·계정 id는 응답에 넣지 않는다.
- `user_id`는 서버에만 남고, 계정을 지우면 NULL로 끊는다(글은 제품 개선에 남기고 작성자 연결만 제거).

### 나의 기록 (#19)

`GET /api/records` → `{totals{saved, visited, love, ok, skip, again}, top_regions[{name,count,visited}], top_categories, monthly_visits[{month,count}], monthly_saved, recent_visits[{place, visited_at, visit_verdict, visit_note}], share_text}`.

### 계절 테마 (#29) · 발견 (#48) · 또 갈래요 취향 (#57)

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/api/themes?month=12` | `{month, themes[{id,title,emoji,subtitle,accent,seasonal,region}]}`. 그 달 테마가 앞에 온다. |
| GET | `/api/themes/{id}?limit=12` | 테마에 맞는 장소. 내 저장 장소를 먼저, 모자라면 여러 사람이 담은 공개 장소로 채운다. 항목은 `DiscoveryPlace`. |
| GET | `/api/recommendations/taste?limit=6` | `{'또 갈래요'}` 취향(태그·카테고리·동네)으로 아직 안 가 본 곳. `{profile, items[{place, reason, source}], total, message}`. |
| GET | `/api/discover?lat=&lng=&limit=6` | 둘러보기 피드 `{themes, hot, new, nearby, taste, taste_profile, friends, friend_count}`. |

`DiscoveryPlace`는 Place + `reason, source(saved|public), key, save_count, already_saved, my_place_id`다. `key`가 있으면 `POST /api/rankings/{key}/save`로 1탭 담기.
공개 추천은 **서로 다른 저장자 2명 이상**인 곳만 쓴다(한 사람의 취향이 드러나지 않게). 순위가 비면 공공데이터로 확인된 에디터 시드로 채운다.

### 가벼운 친구 (#25)

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| POST | `/api/collections/{slug}/follow` | 공유 지도를 만든 사람을 따라간다 → `{following: true, name, message}`. 내 지도는 400 `self_follow`. |
| DELETE | `/api/collections/{slug}/follow` | 따라가기 그만두기 → `{following: false, removed}`. |
| GET | `/api/friends` | `{items[{name, followed_at, shared_count, latest_slug, latest_title, latest_at}], total}` |
| GET | `/api/friends/feed?limit=10` | 친구들이 공개한 공유 지도(최신 순). |

공유 링크 응답(`GET /api/collections/{slug}`)에는 `following`·`mine`이 추가된다. 링크만으로는 만든 사람의 이름·계정 id가 드러나지 않는다(따라가기를 누른 사람에게만 이름이 보인다).
공유 만들기(`POST /api/collections`)에 `include_visits`가 추가됐다(기본 false). 켜면 항목에 `visited`·`visit_verdict`가 실린다(#26).

### 약속 → 캘린더 (#24)

`GET /api/parties/{code}/calendar.ics` → `text/calendar`(.ics). 만나는 날을 종일 일정(`DTSTART;VALUE=DATE`)으로 넣고 초대 링크·코드를 설명에 담는다. 날짜가 없거나 `YYYY-MM-DD`가 아니면 `400 no_meet_date`.

### 파티 실시간 (#23)

`GET /api/parties/{code}` 응답에 `revision`이 추가됐다. 후보·투표·멤버·날짜가 바뀌면 값이 달라진다. 앱은 화면이 열려 있는 동안 30초마다 이 값만 비교해 "민지가 1곳 추가했어요" 같은 한 줄을 띄운다.
