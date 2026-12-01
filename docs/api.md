# API 명세 — 핀맵 (v0.1.0)

Base URL: `http://127.0.0.1:8000` (로컬) · 배포 시 HTTPS 도메인
Content-Type: `application/json; charset=utf-8`
대화형 문서: 서버 실행 후 **`/docs`** (Swagger UI), **`/openapi.json`**

오류는 모든 엔드포인트에서 같은 모양이다.

```json
{ "error": { "code": "not_found", "message": "저장된 장소를 찾을 수 없습니다." } }
```

| HTTP | code | 의미 |
|---|---|---|
| 400 | `empty_input` | 추출 요청에 URL·텍스트가 모두 없음 |
| 400 | `empty_body` | PATCH에 수정할 필드가 없음 |
| 404 | `not_found` | 해당 id의 장소 없음 |
| 422 | `invalid_request` | 스키마 검증 실패(필드명·이유 포함) |
| 405/500 | `http_error` / `ui_missing` | 그 외 |

---

## Place 객체

```json
{
  "id": "pl_9f3a1c2e",
  "name": "어니언 성수",
  "region": "성수동",
  "address": "서울 성동구 아차산로9길 8",
  "category": "카페",
  "menus": [{ "name": "팡도르", "price": 7000 }, { "name": "아메리카노", "price": 6000 }],
  "summary": "성수동 붐비는 골목 안, 오래된 공장을 고친 카페.",
  "tags": ["데이트", "분위기", "사진맛집"],
  "note": "주말엔 웨이팅 길어요",
  "rating": 4,
  "status": "visited",
  "lat": 37.5445, "lng": 127.0557, "coord_accuracy": "approx",
  "source_url": "https://www.instagram.com/p/XXXX/",
  "source_text": "📍성수동 어니언 성수 …",
  "is_sample": false,
  "created_at": "2026-12-01T11:50:03+09:00",
  "updated_at": "2026-12-01T11:52:10+09:00",
  "has_coords": true,
  "coord_label": "37.5445, 127.0557"
}
```

- `category` ∈ `식당 | 카페 | 디저트 | 바 | 기타`
- `status` ∈ `before`(방문 전) | `visited`(방문 완료)
- `rating` 0~5 (0 = 미평가)
- `tags`는 사전 값만 저장된다: `혼밥, 데이트, 디저트, 가성비, 분위기, 조용한, 야경, 웨이팅, 사진맛집, 커피, 브런치, 술집, 노포, 루프탑, 야식, 건강식`
- `coord_accuracy` ∈ `exact`(Nominatim) | `approx`(동네 중심) | `manual`(사용자 보정)
- `has_coords`, `coord_label`은 서버가 붙여 주는 파생 필드

---

## 1. `GET /api/health`

```json
{ "status": "ok", "version": "0.1.0", "places": 4, "db": "places.db" }
```

## 2. `GET /api/meta`

UI가 필터·태그·기분 칩을 그릴 때 쓰는 메타데이터.

```json
{
  "tags": ["혼밥", "데이트", "디저트", "가성비", "분위기", "조용한", "야경", "웨이팅", "사진맛집", "커피", "브런치", "술집", "노포", "루프탑", "야식", "건강식"],
  "categories": ["식당", "카페", "디저트", "바", "기타"],
  "statuses": [{ "key": "before", "label": "방문 전" }, { "key": "visited", "label": "방문 완료" }],
  "moods": [{ "key": "any", "label": "지금 저장한 곳 전체" }, { "key": "rainy", "label": "비 오는 날" }, "…"],
  "stats": { "total": 4, "before": 2, "visited": 2, "samples": 4 },
  "version": "0.1.0"
}
```

## 3. `GET /api/places`

| 쿼리 | 기본 | 설명 |
|---|---|---|
| `tag` | – | 태그 하나. `전체`/생략이면 전체 |
| `status` | – | `before` \| `visited` |
| `category` | – | 카테고리 |
| `q` | – | 이름·지역·주소·메모·소개·태그 부분일치 |
| `sort` | `recent` | `recent` \| `rating` \| `name` |
| `limit` | 200 | 1~500 |

```bash
curl "http://127.0.0.1:8000/api/places?tag=데이트&sort=rating"
```

```json
{ "items": [ /* Place */ ], "total": 3, "filters": { "tag": "데이트", "status": null, "category": null, "q": null, "sort": "rating" } }
```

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
- `tags`에 사전에 없는 값이 오면 조용히 버린다(최대 5개).
- 카테고리 기본값은 `기타`, 상태 기본값은 `before`.

## 5. `GET /api/places/{id}`

없으면 `404 not_found`.

## 6. `PATCH /api/places/{id}`

수정 가능 필드: `name, region, address, category, menus, summary, tags, note, rating, status, lat, lng, coord_accuracy, source_url`.
`lat`·`lng`를 함께 보내면 `coord_accuracy`가 `manual`로 바뀐다.

```bash
curl -X PATCH http://127.0.0.1:8000/api/places/pl_9f3a1c2e -H 'Content-Type: application/json' \
  -d '{"rating": 5, "status": "visited", "note": "팡도르 필수"}'
```

빈 본문(`{}`)은 `400 empty_body`.

## 7. `DELETE /api/places/{id}`

```json
{ "deleted": true, "id": "pl_9f3a1c2e" }
```

## 8. `POST /api/places/extract`

인스타 링크와/또는 캡션으로 장소 초안을 만든다. 저장은 하지 않는다(`save=true`면 저장까지).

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
    "menus": [{ "name": "팡도르", "price": 7000 }, { "name": "아메리카노", "price": 6000 }],
    "summary": "오래된 공장을 고친 카페예요",
    "tags": ["데이트", "분위기", "커피"],
    "lat": 37.5445, "lng": 127.0557, "coord_accuracy": "approx",
    "source_url": "https://www.instagram.com/p/XXXX/",
    "source_text": "…"
  },
  "confidence": 0.96,
  "warnings": [],
  "signals": {
    "has_url": true, "is_instagram": true, "fetched_source": "instagram_blocked",
    "text_length": 92, "name_source": "marker", "matched_district": "성수동",
    "hashtags": ["성수카페", "데이트", "분위기좋은카페"], "og_title": null
  },
  "needs_review": ["address", "coords"],
  "seek_text": false,
  "saved": null
}
```

| 필드 | 의미 |
|---|---|
| `fetched_source` | `instagram_og` \| `generic_og` \| `instagram_blocked` \| `none` |
| `name_source` | `marker` \| `label` \| `bracket` \| `quote` \| `region_first` \| `first_line` \| `fallback` |
| `confidence` | 0~1. 필드 충족도 가중 합(본문을 못 읽으면 0.75배) |
| `needs_review` | 사용자가 확인하면 좋은 필드 목록 |
| `seek_text` | `true`면 캡션 붙여넣기 UI를 띄운다 |
| `saved` | `save=true`일 때 저장된 Place, 아니면 `null` |

**동작 원리**: 인스타그램은 로그인 벽을 자주 내려 `og:description`이 비어 있다. 서버는 (1) 모바일 UA로 공개 메타를 먼저 시도하고, (2) 실패하면 받은 캡션을 한국어 휴리스틱(마커 `📍`, 라벨 `상호명:`, `[지역]`, 따옴표 가게명, 지역명 선두)으로 정리한다. 실패는 오류가 아니라 `warnings` + `needs_review`로 돌려주고, 사용자가 한 화면에서 고쳐 저장한다.

## 9. `GET /api/recommendations`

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

## 10. 페이지 라우트

| 경로 | 설명 |
|---|---|
| `GET /` | 웹 앱(index.html) |
| `GET /share?url=&text=` | iOS Share Extension·딥링크용. 같은 앱을 열고 쿼리를 읽어 자동 추출 |
| `GET /static/*` | CSS/JS |

## 11. 추출 휴리스틱 요약 (유지보수용)

| 필드 | 근거 |
|---|---|
| 가게명 | `📍/📌/⭐` 마커 줄 → `상호명:` 라벨 → `[지역] 이름` → 따옴표 이름 → 지역명으로 시작하는 줄 → 첫 줄 → 실패 시 `이름 미확인` |
| 지역 | 130여 개 상권 사전(서울·수도권·전국) + `성수`→`성수동` 별칭 |
| 카테고리 | 키워드 점수(바 → 디저트 → 카페 → 식당 순 우선) |
| 메뉴 | `이름 12,000원` 패턴(1,000~300,000원), `메뉴:`/`시그니처:` 라벨 아래 나열, 최대 5개 |
| 태그 | 해시태그 + 본문 키워드 → 표준 태그 사전(최대 5개) |
| 한줄 소개 | 10~80자 문장 중 가장 정보량 많은 것(주소·가격 문장 제외) |
| 좌표 | 내장 상권 좌표(`approx`) → Nominatim(`exact`, 3초 타임아웃) |
