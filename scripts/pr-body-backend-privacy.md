## 왜

출시 전 QA와 개인정보 감사(2026-12-06)에서 나온 **서버 쪽** 문제만 모았습니다. 화면(모바일)은 `handoff/pickle-20261205` 에만 반영했고, 이 PR 은 Render 에 배포되는 `main` 이 같은 응답·검증 규칙을 쓰게 합니다.

## 바뀐 것

### 1. 인앱결제(광고 제거) 검증
- **샌드박스 폴백**: App Store Server API 조회가 production 에서 404(거래 없음)면 `api.storekit-sandbox.itunes.apple.com` 를 자동으로 한 번 더 봅니다. TestFlight·App Store 심사 결제가 `invalid_receipt` 로 막히던 문제.
- **영수증 재사용 차단**: 새 테이블 `ad_free_purchases`(transaction_id PK)로 거래 하나를 계정 하나에 묶습니다. 다른 계정이 먼저 쓴 거래는 `409 receipt_already_used`, 같은 계정 재시도는 멱등 200.

### 2. 영업시간 배치(`POST /api/places/hours`)
- 레이트리밋을 **요청 1회**로 셉니다. 예전에는 미캐시 장소마다 세서 21곳부터 429(`venue_hours_batch`)가 났습니다.

### 3. 프라이버시(감사 문서 3종)
- **발견·테마·취향 추천**: `public_place_view` 화이트리스트로만 응답. `note`·`rating`·`visit_note`·`visit_verdict`·`visited`·`visited_at`·`status`·`source_text`·`source_url`·`source_photo_url`·`ai_summary`·사진 전부 제거. 내 지도(`GET /api/places`, `/api/places/{id}`)는 그대로.
- **사진(`GET /api/photos/{id}`)**: 주인·지금 공개 링크로 나간 장소·그 장소가 올라간 파티의 멤버만. 앱이 이미지 요청에 헤더를 못 붙이므로 사진 주소에 사진별 서명(`?s=`)을 붙였고, 서명 없는 id만으로는 404.
- **공유 지도**: 사진 설명(`caption`) 제거(사진 자체는 그대로).
- **파티**: 비멤버(비로그인 포함)에게는 제목·테마·명수·후보 이름·득표만. `memo`·`meet_date`·`end_date`·`members`·`photos`·`cover_photo`·`items[].note`·`added_by_name`·`share_text`·`match` 는 멤버 전용.
- **파티 `.ics`**: 멤버 전용(403). 브라우저용으로 1시간짜리 서명 티켓이 붙은 `calendar_url` 을 멤버 응답에 넣었습니다.

## 테스트
- 새 파일: `tests/test_privacy_leaks.py`(4역할: 소유자·로그인 비멤버·비로그인·참여 멤버), `tests/test_launch_hardening.py`(샌드박스 폴백·재사용 차단·25곳 배치).
- 기존 테스트 중 새 계약에 맞춰 고친 곳: `test_parties.py`(멤버로 열기), `test_phase3_api.py`(.ics 403), `test_photos.py`·`test_photo_thumbs.py`(서명 붙은 사진 주소).
- `pytest` 전체 통과, `ruff` 통과.

## 배포 후 확인
- `GET https://pinmap-api.onrender.com/api/health` 200
- 비로그인 `GET /api/photos/<임의 id>` → 404
- 비로그인 `GET /api/parties/<code>` → `memo=null`, `members=[]`, `.ics` 403
