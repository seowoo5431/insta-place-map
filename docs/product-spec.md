# 인스타 장소 저장 & 개인화 지도 (MVP) — 구현 스펙

이 문서는 구현의 단일 기준(single source of truth)이다. 서버는 FastAPI + SQLite, 프론트는 의존성 없는 정적 HTML/CSS/JS.

## 1. 제품 한 줄 정의
인스타그램에서 본 맛집·카페 링크(또는 캡션 텍스트)를 붙여넣으면 → 장소 정보(가게명·지역·카테고리·대표 메뉴·한줄 소개·태그·좌표)로 정리해 → 내 지도와 리스트에 쌓이고 → 취향·기분에 맞춰 추천해 주는 개인용 앱.

## 2. 디렉터리 구조
```
app/
  __init__.py
  main.py            # FastAPI 앱, 라우트, 정적 파일
  db.py              # SQLite 연결/스키마/시드/CRUD
  models.py          # Pydantic 요청·응답 모델
  services/
    __init__.py
    extractor.py     # 인스타 URL/텍스트 → 장소 초안
    geocode.py       # 좌표 매핑 (Nominatim + 내장 오프라인 폴백)
    recommender.py   # 취향 점수 · 기분별 추천
  static/
    index.html
    app.css
    app.js
tests/
  conftest.py
  test_api.py
  test_extractor.py
  test_recommender.py
docs/
  product-spec.md
  api.md
  ios-app-store-roadmap.md
```

## 3. 데이터 모델 (`places` 테이블)
| 필드 | 타입 | 설명 |
|---|---|---|
| id | TEXT PK | `pl_` + 8자리 hex |
| name | TEXT NOT NULL | 가게명 |
| region | TEXT | 동/구 단위 지역명 (예: `성수동`) |
| address | TEXT | 도로명/지번 주소 (있으면) |
| category | TEXT | `맛집 \| 카페 \| 술집 \| 쇼핑 \| 숙소 \| 기타` |
| menus | TEXT(JSON) | `[{"name":"트러플 파스타","price":18000}]` price는 null 허용 |
| summary | TEXT | 한줄 소개 |
| tags | TEXT(JSON) | 추천 태그 배열, 아래 TAG_VOCAB만 사용 |
| note | TEXT | 개인 한줄 메모 |
| rating | INTEGER | 0~5 (0=미평가) |
| status | TEXT | `before`(방문 전) \| `visited`(방문 완료) |
| lat / lng | REAL | 좌표 (없으면 NULL) |
| coord_accuracy | TEXT | `exact` \| `approx` \| `manual` \| NULL |
| source_url | TEXT | 원본 링크 |
| source_text | TEXT | 원본 캡션/텍스트 |
| is_sample | INTEGER | 1이면 데모 샘플 |
| created_at / updated_at | TEXT | ISO8601 (KST 오프셋 포함) |

### 태그 사전 (`TAG_VOCAB`)
`혼밥, 데이트, 디저트, 가성비, 분위기, 조용한, 야경, 웨이팅, 사진맛집, 커피, 브런치, 술집, 노포, 루프탑, 야식, 건강식`
그 외 태그는 저장 시 버린다(추출기에도 이 사전만 사용).

### 카테고리 분류 규칙(요약)
`술집/와인/칵테일/이자카야/호프` → 술집 · `디저트/케이크/빙수/베이커리/도넛/마카롱/아이스크림` → 카페(세부 업종 베이커리·디저트) · `카페/커피/라떼/에스프레소` → 카페 · `식당/맛집/파스타/국밥/고기/스시/라멘/브런치` → 맛집 · `쇼핑/편집샵/소품샵/마켓` → 쇼핑 · `숙소/호텔/게스트하우스/펜션` → 숙소 · 그 외 → 기타. (예전 값 식당·디저트·바는 저장 시 새 값으로 옮긴다.)

## 4. REST API (`/api`)
모든 응답은 JSON. 오류는 `{"error": {"code": "...", "message": "..."}}` + 적절한 HTTP 상태.

### `GET /api/health`
`{"status":"ok","version":"0.1.0","places":<int>}`

### `GET /api/places`
쿼리: `tag`(태그 하나 또는 `전체`/생략), `status`(`before`|`visited`|생략), `category`, `q`(이름·지역·메모·태그 부분일치), `sort`(`recent`|`rating`|`name`, 기본 recent), `limit`(기본 200).
응답: `{"items":[PlaceView...],"total":<int>,"filters":{...}}`
`PlaceView` = place row + `menus`/`tags`가 파싱된 배열.

### `POST /api/places`
본문 `PlaceCreate`: `name`(필수), 나머지 선택. 서버가 id/시간 생성. 좌표가 없으면 `region`으로 지오코딩 시도(실패 허용). 응답 201 + PlaceView.

### `GET /api/places/{id}` → PlaceView 또는 404 `not_found`

### `PATCH /api/places/{id}`
수정 가능: `name, region, address, category, menus, summary, tags, note, rating, status, lat, lng, coord_accuracy`.
`lat`/`lng`를 함께 주면 `coord_accuracy="manual"`. 빈 본문 400. 응답 PlaceView.

### `DELETE /api/places/{id}` → `{"deleted":true,"id":"..."}` / 404

### `POST /api/places/extract`
본문 `ExtractRequest`:
```json
{ "url": "https://www.instagram.com/p/XXXX/", "text": "캡션 붙여넣기...", "save": false }
```
- `url`·`text` 둘 다 없으면 400 `empty_input`.
- `url`이 있으면 인스타 공개 메타(og:title/og:description) 파싱을 시도하고, 실패/차단 시 `text`(또는 url만)로 폴백. 인스타가 아닌 URL도 일반 og 파싱 시도.
- `save=true`이면 추출 결과를 바로 저장하고 `place` 포함.

응답:
```json
{
  "draft": {
    "name":"...", "region":"...", "address":null, "category":"카페",
    "menus":[{"name":"말차 크림 라떼","price":6500}],
    "summary":"...", "tags":["데이트","디저트","분위기"],
    "lat":37.5445,"lng":127.0557,"coord_accuracy":"approx",
    "source_url":"...","source_text":"..."
  },
  "confidence": 0.72,
  "warnings": ["인스타그램이 로그인 벽으로 응답해 캡션을 읽지 못했어요. 캡션을 붙여넣으면 정확도가 올라가요."],
  "signals": {"has_url":true,"fetched_source":"instagram_og|generic_og|none","text_length":312,
              "name_source":"marker|header|keyword|fallback","matched_district":"성수동"},
  "needs_review": ["name","address"],
  "seek_text": true
}
```
`seek_text`: 서버가 본문을 못 읽어 사용자가 캡션을 붙여넣어야 하는 상태.

### `GET /api/recommendations?mood=&limit=3`
`mood` ∈ `rainy, sweet, solo, date, budget, quiet, late_night, any`. 미지정 시 `any`.
응답: `{"mood":"sweet","mood_label":"달달한 게 땡길 때","items":[{"place":PlaceView,"score":0.87,"reason":"디저트 태그 · 평점 5 · 방문 전"}]}`
이미 방문 완료한 곳은 감점, 방문 전은 가점.

### `GET /api/meta`
`{"tags":[...],"categories":[...],"moods":[{"key":"rainy","label":"비 오는 날"},...],"stats":{"total":n,"before":n,"visited":n,"samples":n}}`

### 페이지 라우트
- `GET /` → `static/index.html`
- `GET /share?url=&text=` → 같은 index (JS가 쿼리를 읽어 추출 화면 자동 실행)
- `/static/*` 정적 파일

## 5. 추출기(extractor) 요구사항
우선순위:
1. 인스타 공개 메타: `https://www.instagram.com/p/{shortcode}/` 에 모바일 UA로 GET → `og:title`, `og:description`, `og:image`, `twitter:description` 추출. 로그인 벽/빈 응답이면 실패 처리(차단으로 간주).
2. 캡션 텍스트 정규화: 이모지·해시태그·언급 제거한 본문 + 해시태그 목록 분리.
3. 가게명 추정 신뢰도 순:
   - `📍`·`📌`·`🏠`·`🗺️`·`▪️`·`•`·`▶` 등 마커 뒤 첫 줄(같은 줄에 주소가 있으면 주소만 떼어 냄)
   - 유튜브·블로그 제목(`[지역] 상호명`, `지역 맛집 상호명`)
   - `상호`, `업체명`, `가게`, `매장`, `가게명`, `이름` 라벨 뒤 값
   - 캡션 첫 줄이 2~20자이고 지역/카테고리 단어 없음 → 후보
   - `[성수] OO카페` 처럼 대괄호 지역 표기
   - 해시태그 상호(`#대전성심당` → `성심당`, 신뢰도 낮음, 후보·폴백용)
4. 지역: 130여 개의 서울·수도권·전국 주요 상권 사전 매칭(`성수동`, `연남동`, `홍대`, `을지로`, `한남동`, `망원동`, `익선동`, `해운대`, `광안리` …), `구` 단위 보조. 본문에 없으면 `위치:` 라벨·해시태그 지역(`#성수카페`)에서 보충.
5. 카테고리: 위 분류 규칙(본문·제목 기준). 해시태그 업종 단어는 본문에 단서가 없을 때만 보조. `category_detail`로 술집·베이커리·브런치·디저트·전시·팝업을 함께 알려 주되 `category` 5종은 유지.
6. 메뉴: `메뉴`, `추천`, `대표메뉴`, `시그니처` 라벨 줄, `이름 12,000원` 패턴, 줄바꿈/`·`/`,` 구분. 라벨 블록 안에서는 `7,000`처럼 `원`을 뺀 가격도 허용. 최대 5개.
7. 태그: 해시태그 + 본문 키워드(`혼밥`, `데이트`, `가성비`, `조용`, `야경`, `디저트`, `브런치`, `웨이팅` 등) 매핑. 2~5개.
8. 한줄 소개: 본문에서 가장 정보량 많은 문장(길이 15~80자) 하나, 없으면 `"{region} {category}"` 조합.
9. 신뢰도: 필드 충족도 가중 평균(0.0~1.0). `needs_review`는 신뢰도 낮은 필드. 이름이 모호하면 `candidates`에 상위 후보 3개를 함께 내린다.
10. 유튜브: HTML 메타가 비거나 막히면 공식 oEmbed(`https://www.youtube.com/oembed?url=…&format=json`, 무료·키 불필요)로 제목·채널명을 보충하고 `fetched_source=youtube_oembed`로 남긴다. 4xx는 재시도하지 않는다.
11. 부분 성공(로그인 벽·본문 차단)이어도 초안이 나오면 "캡션(본문)도 같이 붙여넣으면 더 정확해요" 경고를 남겨 앱이 같은 입력란에서 재추출하게 한다.

## 6. 지오코딩
- 내장 오프라인 사전(상권명 → 대표 좌표)으로 즉시 `approx` 좌표.
- 네트워크 가능하면 Nominatim (`q={name} {region}`, `countrycodes=kr`, `limit=1`)로 `exact` 시도. 3초 타임아웃, UA 필수, 실패는 조용히 폴백.
- 테스트에서는 네트워크를 타지 않도록 `GEOCODE_PROVIDER=offline` 환경변수로 강제 가능.

## 7. 프론트엔드 (모바일 퍼스트 · 풀스크린 지도)
- 430px 앱 셸, 하단 탭 4개: **지도 / 저장 / 핫플 / 심기**. 지도는 셸 전체를 쓰고, 다른 탭은 흰 패널이 지도 위를 덮는다(각 패널 좌상단 `←`로 지도 복귀).
- 디자인 토큰(웹 UI): 퓨어 화이트 `#FFFFFF`, 쿨 그레이 `#F5F6F8`, 코랄 `#FF6B57`, 땅콩 오렌지 `#E08E45`, 잉크 `#111827`/`#4B5563`, 보더 `#EAECEF`. 간격 8px 그리드, 칩·버튼·탭 최소 44px 터치 영역.
- 모바일 디자인 시스템(`mobile/src/theme/tokens.ts`): 크림 `#FFFCF7` 바탕 · 땅콩 노랑 `#FFC93C` 채움(그 위 글자 `#3B2A00`, 대비 9:1) · 보조 글자 `#57493D`, 작은 안내 `#786A5C` · 구분선 `#F1E3CF`. 액센트는 코랄 `#FF7A6B`·민트 `#12855F` 두 색만. 모서리 12/16/20/26px, 화면 좌우 여백 20px, 본문 15px·제목 21~26px. 글자 대비는 `mobile/src/theme/theme.test.ts`가 WCAG AA(4.5:1)로 검사한다.
- 모바일 정보 밀도: 홈은 ①검색 알약 ②조용한 필터 한 줄 ③저장 시트뿐이고, 하단 독의 `담기`(땅콩 노랑 원)가 화면의 유일한 강조 버튼이다. 근처 알림·사용법·계정·새로고침은 시트의 `⋯` 안에 접어 두고, 지도 위 원형 버튼 3개는 없앴다. 글자는 아이콘 + 짧은 문구까지만 두고 설명은 필요한 순간에만 보여 준다.
- 링크 저장 경로: 공유 시트에서 넘어오면 `내 지도에 저장` 1탭, 홈에서 직접은 `담기 → 붙여넣고 초안 만들기 → 내 지도에 저장` 3탭(`mobile/src/utils/savePath.ts` — 탭 수를 테스트로 고정).
- 모션(`mobile/src/utils/feedback.ts`): 탭·화면 진입 150~250ms, 누르면 90ms 눌림, 저장 성공은 폭죽 1회(1.2초·최대 18알) + 저장 카드 + 성공 진동. 캐릭터는 앱 안 화면에 두지 않고 첫 화면(스플래시)에만 쓴다. 상시 루프는 없다. 기기 '동작 줄이기'나 앱 토글이 켜지면 장식 모션만 멈추고 저장·되돌리기·후보 선택은 그대로 동작한다.
- 지도 화면: 상단 플로팅 흰색 검색 알약(땅콩 마크 + 검색 + 공유)과 그 아래 필터 칩 한 줄(`전체, 안 간 곳, 다녀온, 카페, 맛집, 디저트`). `안 간 곳`은 방문 전 장소만 남기는 빠른 토글이다.
- 지도 핀: 카테고리 원형 아이콘 + 짧은 이름 라벨(겹치면 라벨만 접힘). 핀 탭 → 장소 바텀 시트.
- 지도 위 미니 시트: `저장한 곳 N곳` + 기분 추천(✨) + 전체 보기. 펼치면 목록이 지도 위에서 스크롤된다.
- 저장 뷰: 검색·필터·카드 리스트, 로딩 스켈레톤·오류 시 재시도·빈 상태 CTA.
- 핫플 뷰: 기간(이번 주/이번 달/전체)·카테고리·지역 칩, 1탭 담기.
- 심기 뷰: 링크 1개(또는 캡션) → 추출 초안 편집 → 저장.
- 첫 사용 3컷 온보딩: 메인 홈(`/`)에서 표시 플래그가 없을 때만. `건너뛰기`/`시작하기`를 누르면 `ttangkong.onboarding.v1`에 기록되어 다시 뜨지 않고, 지도의 `?` 버튼으로 다시 볼 수 있다. 공유 랜딩(`/m/{slug}`)·공유 딥링크(`?url=`)·자동화 브라우저(`navigator.webdriver`)에서는 뜨지 않는다. 모바일 홈도 같은 키를 AsyncStorage에 저장한다.
- 카드 상세 바텀 시트: 별점(0~5), 방문 상태 토글, 메모 입력, 길찾기·제휴 링크, 수정/삭제, `✕` 닫기.
- 한국어 UI, 다크 모드 대응(`prefers-color-scheme`).

## 8. 테스트
- `pytest` — 추출기 단위 테스트(인스타 캡션 4종, 빈 입력, 태그 사전 제한), API 통합 테스트(CRUD, 필터, 추출→저장, 추천, 404/400), 추천 로직 테스트.
- 테스트는 임시 SQLite(`tmp_path`) + `GEOCODE_PROVIDER=offline`으로 네트워크 없이 통과해야 한다.
- `ruff` 린트(설정은 pyproject), `python -m compileall` 검증.

## 9. CI (`docs/ci-workflow-sample.yml`)
워크플로는 저장소에 직접 커밋하지 않는다(GitHub App 권한에 `workflows` 없음). 아래 설정을 담은 `docs/ci-workflow-sample.yml`을 GitHub 웹에서 `.github/workflows/ci.yml`로 추가해 활성화한다.
`python-version: ["3.11","3.12"]` 매트릭스, `pip install -r requirements.txt -r requirements-dev.txt`, `ruff check app tests`, `python -m compileall app`, `pytest -q --cov` (커버리지 요약만), 아티팩트로 테스트 리포트 업로드.

## 10. iOS 출시 로드맵
`docs/ios-app-store-roadmap.md`: Expo(React Native) + EAS Build/Submit, Share Extension은 `expo-share-intent` 사용, `/share` 딥링크와 `POST /api/places/extract` 계약, App Store 심사 체크리스트(개인정보 처리방침, 데이터 수집 고지, 스크린샷 규격), 마일스톤 4단계.
