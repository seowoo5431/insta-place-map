# 개인정보·심사 준비 자료 **초안** (9차 C) — 2026-12-18

> 이 문서는 **초안**이다. App Store Connect 의 App Privacy 등록, 개인정보처리방침 게시, 심사 제출은
> 서우 님 결정 사항이므로 **아무것도 제출·등록하지 않았다**. 코드에서 확인한 사실만 적고,
> 확인하지 못한 것은 "미확인"으로 표시했다.

## 1. 어떤 데이터가 어디로 가는가

### 1-1. 우리 서버(직접 운영) — Render `pinmap-api.onrender.com`, Postgres

계정·장소 데이터의 원본이 여기에 있다. 표 이름은 `app/db.py` 의 스키마에서 확인했다.

| 데이터 | 저장 위치(테이블·필드) | 언제 생기나 |
| --- | --- | --- |
| 로그인 식별자 | `users.provider`, `users.provider_sub` (카카오·네이버·구글·애플의 사용자 id) | 로그인 |
| 이메일 | `users.email` (제공자가 주면 저장. 애플은 이메일 가리기 선택 시 릴레이 주소) | 로그인 |
| 표시 이름 | `users.display_name` | 로그인 |
| 애플 로그인 회수 토큰 | `users.apple_refresh_token`, `apple_refresh_token_at` | 애플 로그인(계정 삭제 때 회수용) |
| 장소 | `places` — 이름·동네·주소·카테고리·대표 메뉴·한줄 소개·AI 요약·태그·메모·별점·방문 여부·방문 소감·좌표(위도/경도)·좌표 정확도·원문 링크(`source_url`)·원문 글(`source_text`)·원문 사진 주소·출처 플랫폼 | 저장 |
| 장소 사진 | `place_photos.data_base64` (이미지 본문을 DB 에 그대로), `mime`, `caption`, `width/height`, `byte_size` | 사진 붙이기 |
| 폴더·공유 폴더 | `collections`, `collection_places`, `collection_members`(공동 편집자) | 폴더 만들기·공유 |
| 공유 링크 | `place_shares`, `shared_collections`(slug), `shared_view_days`(익명 조회수) | 공유 링크 만들기 |
| 공유 시트 분석 작업 | `place_analysis_jobs` — 붙여넣은 글·URL·추출 결과·상태, `analysis_push_deliveries` — 푸시 토큰(`ExpoPushToken[...]`)·영수증 id | 공유/붙여넣기 분석 |
| AI 사용량 | `ai_daily_usage` — 계정별 하루 호출 수(일일 한도) | 추출·요약 |
| 결제(광고 제거) | `ad_free_purchases` — 스토어 거래 id·상품 id·계정 토큰 | 인앱결제 |
| 제휴 클릭 | `outbound_clicks` — 장소 id·제휴처·시각(익명 집계) | 제휴 링크 열기 |
| 파티·동선 | `parties`, `party_members`, `party_places`, `party_votes` | 파티 만들기·투표 |
| 좋아요·코멘트 | `pin_likes`, `pin_comments`, `pin_comment_reports` | 공유 핀에 반응 |
| 팔로우 | `follows` | 친구 추가 |
| 지역·장소 캐시 | `geocode_cache`, `venue_cache` (주소·좌표·사진/메뉴 캐시) | 검색·사진 조회 |

### 1-2. 외부 서비스

| 서비스 | 무엇이 나가나 | 코드 근거 | 켜짐 조건 |
| --- | --- | --- | --- |
| **OpenAI** (`api.openai.com`) | 게시물 본문(캡션·og 제목 같은 읽은 글)과 장소명/지역 — 이름·주소·메뉴 보완을 요청. 좌표·계정 id·이메일은 보내지 않는다 | `app/services/ai_extractor.py:140-205`, 호출 조건 `app/services/extractor.py:2521-2535` | 서버 env `OPENAI_API_KEY` |
| **네이버 지도/장소** | 지도 타일·검색은 앱(기기)에서 네이버 지도 SDK(`@mj-studio/react-native-naver-map`)로 직접 그린다. 장소 사진·메뉴·영업시간은 서버가 `m.place.naver.com` 을 읽어 캐시한다 | `mobile/app.config.ts`(지도 client id), `app/services/naver_place.py` | 지도 client id / `NAVER_PLACE_ENABLED` |
| **카카오·네이버·구글·애플 로그인** | 로그인 코드·토큰 교환. 애플은 계정 삭제 때 `/auth/revoke` 로 연결 해제 | `app/auth.py` | 각 제공자 키 |
| **PostHog** | 정해진 이벤트 이름 + 짧은 속성(문자/숫자/참거짓). 장소 이름·주소·좌표·링크·검색어·메모는 싣지 않고, 계정 id(또는 설치 때 만든 임의 문자열)만 쓴다 | `mobile/src/services/analytics.ts:1-80` | 빌드 env `EXPO_PUBLIC_POSTHOG_KEY` (없으면 no-op) |
| **Sentry** | 오류 메시지·JS 스택·앱 버전·빌드·플랫폼. 사용자가 쓴 글·계정 id 는 싣지 않는다 | `mobile/src/services/errorMonitoring.ts:1-30` | 빌드 env `EXPO_PUBLIC_SENTRY_DSN` (없으면 no-op) |
| **Google AdMob** | 광고 요청(기기 광고 id 등은 SDK 기본 동작) | `mobile/app.config.ts`(`react-native-google-mobile-ads`), `mobile/src/components/AdBannerSlot.tsx` | 광고 단위 id(없으면 Google 테스트 id) |
| **Apple App Store / Google Play** | 인앱결제 영수증 검증·거래 id | `app/services/billing.py`, `mobile/src/services/iap.ts` | 유료 판매 켜짐 |
| **Expo(OTA)** | 업데이트 번들 요청(기기·앱 버전 수준) | `mobile/app.config.ts`(updates) | OTA 켜짐 |
| **제휴처**(캐치테이블·네이버 예약·여기어때·야놀자) | 사용자가 링크를 눌렀을 때만 그 주소로 이동(그 시점부터는 그 서비스의 정책) | `app/services/affiliate.py` | 제휴 URL env |

### 1-3. 기기에만 있는 것

| 데이터 | 위치 | 지우는 길 |
| --- | --- | --- |
| 로그인 세션 토큰 | iOS 키체인·Android 암호화 저장소(`expo-secure-store`) | 로그아웃·계정 삭제 |
| 마지막 붙여넣기(링크·캡션) | AsyncStorage `ttangkong.paste-draft.v1` | 저장이 끝나면 자동 삭제(`mobile/src/services/pasteDraft.ts`) |
| 분석 결과 대기열 | AsyncStorage `pinmap.analysis.reviews.v1:*` | 결과 저장·삭제 시 |
| "확인 필요" 이유 메모 | AsyncStorage `pinmap.reviewNote.v1:<placeId>` | 장소 삭제·확인 시 |
| 테마·모션 설정 | AsyncStorage | 설정에서 변경 |

## 2. 계정 연결과 삭제 경로

- **연결**: 카카오·네이버·구글·애플 중 하나로 로그인하면 `users.provider`/`provider_sub` 로 묶인다.
  게스트 → 로그인 이어가기는 서버가 게스트 계정의 장소를 새 계정으로 옮긴다(`app/main.py` `/api/auth/link`).
- **계정 삭제 경로**: 앱 안 `계정` 화면에서 삭제 → `DELETE /api/auth/me` — `app/main.py:699-708`.
  `db.delete_user`(`app/db.py:1489`~)가 한 트랜잭션으로 사용자·장소·사진·폴더 멤버십·분석 작업·푸시 기록·결제 기록·좋아요/코멘트·파티·공유 링크·팔로우를 지운다.
  애플 계정이면 저장해 둔 refresh token 으로 애플 쪽 연결도 회수한다(`_revoke_apple_before_delete`).
- **지우지 못하는 것**: 서버 접속 로그(요청 경로에서 개인정보를 지우는 필터는 있음 — `app/privacy.py`),
  외부 서비스(PostHog·Sentry·AdMob·스토어)가 자기 정책으로 보관하는 기록, 백업이 있다면 그 사본.
  → 방침에 "외부 서비스의 보관 기간은 각 서비스 정책을 따른다"를 적어야 한다.

## 3. App Privacy 라벨 **초안** (등록하지 않음)

Apple 의 데이터 유형에 맞춰 코드에서 확인한 것만 적는다. "사용자에게 연결됨"은 로그인 계정 id 로 묶이는지 여부다.

| Apple 데이터 유형 | 수집 | 연결 | 추적 | 근거 |
| --- | --- | --- | --- | --- |
| 연락처 정보 — 이메일 | 예(제공자가 줄 때) | 예 | 아니오 | `users.email` |
| 연락처 정보 — 이름 | 예(표시 이름) | 예 | 아니오 | `users.display_name` |
| 사용자 콘텐츠 — 사진 또는 동영상 | 예 | 예 | 아니오 | `place_photos` |
| 사용자 콘텐츠 — 기타(메모·태그·장소·링크) | 예 | 예 | 아니오 | `places`, `place_analysis_jobs` |
| 위치 — 대략/정확 | 예(사용 중 위치, 주변 검색용) | 아니오(서버에 저장하지 않음) | 아니오 | `NSLocationWhenInUseUsageDescription` 문구와 `app/services/nearby` 경로 |
| 식별자 — 사용자 ID | 예 | 예 | 아니오 | `users.id`·`provider_sub` |
| 식별자 — 기기 ID | **미확인** — AdMob SDK 기본 동작에 달렸다. SDK 문서 확인 필요 | — | — |  |
| 사용 데이터 — 제품 상호작용 | 예(PostHog 이벤트) | 예(계정 id) | 아니오 | `analytics.ts` |
| 진단 — 크래시/기타 진단 | 예(Sentry) | 아니오(계정 id 미포함) | 아니오 | `errorMonitoring.ts` |
| 구입 — 구입 내역 | 예(광고 제거) | 예 | 아니오 | `ad_free_purchases` |
| 검색 기록 | 아니오(검색어를 서버에 저장하지 않음 — 요청에만 쓰고 캐시는 주소 단위) | — | — | `geocode_cache` 는 주소 키 |
| 광고 데이터 | **미확인** — AdMob 사용 시 해당. ATT(추적 허용) 문구가 없어 현재는 비추적 모드로만 동작해야 한다 | — | — | `app.config.ts` 에 `NSUserTrackingUsageDescription` 없음 |

> 확인 필요(서우 님 결정): ① 광고를 실제로 켤지(현재 테스트 id 폴백) ② PostHog·Sentry 키를 넣을지
> ③ 스토어 주소·지원 URL ④ 이메일 수집 여부 표기. 이 결정 전에는 라벨을 확정할 수 없다.

## 4. 개인정보처리방침에 들어가야 할 항목 (목록)

1. 수집 항목: 계정 식별자·이메일·표시 이름, 장소·사진·메모·태그, 원문 링크·글, 위치(사용 중, 비저장), 기기 푸시 토큰, 결제 거래 id, 이용 기록(PostHog), 오류 기록(Sentry).
2. 수집 목적: 장소 저장·지도 표시, 공유·폴더·파티, AI 보완, 알림, 광고 제거 결제, 오류·품질 개선.
3. 보관 기간과 파기: 계정 삭제 시 즉시 삭제(예외: 외부 서비스 정책·법령상 보존), 삭제 경로 안내(`계정 > 계정 삭제`).
4. 제3자 제공·처리 위탁: OpenAI, 네이버(지도·장소 정보), PostHog, Sentry, Google AdMob, Apple/Google 결제, Expo, 제휴처. 각각 **무엇이 나가는지**를 위 표대로 적는다.
5. 국외 이전: OpenAI·PostHog·Sentry·AdMob 서버 소재지와 이전 항목·목적.
6. 이용자 권리: 열람·정정·삭제·처리정지, 계정 삭제 방법, 문의 창구(이메일).
7. 아동: 만 14세 미만 가입 제한 여부.
8. 쿠키·광고 식별자: 앱에는 쿠키가 없고, 광고 SDK 식별자는 "광고 목적"으로 표기.
9. 방침 버전·시행일·변경 안내 방법.
10. (심사용) 앱 내에서 방침에 닿는 경로: `설정 > 약관·개인정보`(`mobile/src/components/LegalLinks.tsx`) — 링크 주소가 실제 게시 URL 인지 확인 필요.

### 4-1. 이미 있는 방침(`GET /privacy`, `app/legal.py`)과 코드의 차이

방침 페이지는 **이미 서버가 그리고 있다**(`app/legal.py`, `mobile/src/utils/legal.ts` → `<API 주소>/privacy`).
그 문서의 제3자 표에는 인스타·유튜브·네이버 블로그·카카오맵·네이버지도, 카카오/네이버 검색, Nominatim,
한국관광공사, OpenAI, AdMob, 스토어가 적혀 있다. 코드와 대조해 **아직 맞지 않는 곳**만 적는다.

| 방침에 적힌 것 | 코드에서 확인한 것 | 판단 |
| --- | --- | --- |
| “수집하지 않는 정보: 연락처, **사진·카메라**, 마이크, 생년월일, 결제 카드 정보, 광고 식별자” (`app/legal.py:241`) | 장소 사진을 **서버 DB(`place_photos.data_base64`)에 저장**하고, 공유 링크 페이지에도 사진이 나간다(`app/share_page.py:514-517`) | **불일치** — 방침 문구를 “사진은 내가 붙인 장소 사진에 한해 저장”으로 고쳐야 한다(서우 님 결정) |
| 사진첩 권한 문구 “사진은 내 지도에만 저장돼요” (`mobile/app.config.ts`) | 위와 같이 서버에 올라가고 공유·폴더 공유로 다른 사람에게 보일 수 있다 | **불일치** — “내 지도와 내가 공유한 곳에만”으로 고치는 편이 안전 |
| 제3자 목록에 PostHog·Sentry 없음 | 키를 넣으면 켜진다(`EXPO_PUBLIC_POSTHOG_KEY`, `EXPO_PUBLIC_SENTRY_DSN`) | 키를 넣기 **전에** 방침에 두 서비스를 추가해야 한다 |
| “광고 식별자를 수집하지 않는다” | AdMob SDK 가 들어 있고, 지금은 Google 테스트 id 로만 동작 | 광고를 실제로 켜면 ATT/식별자 문구를 다시 판단해야 한다 |
| 국외 이전(OpenAI·AdMob 서버 소재지) 조항 | 문서에 별도 “국외 이전” 표가 보이지 않는다 | 항목 추가 검토 |

## 5. 권한 요청 문구 ↔ 실제 코드 사용 대조

`mobile/app.config.ts`(iOS `infoPlist`·플러그인 옵션, Android `permissions`)와 실제 호출부를 맞춰 봤다.

| 권한/문구 | 앱에 적힌 문구 | 실제 쓰는 곳(코드) | 대조 |
| --- | --- | --- | --- |
| 위치(사용 중) | `지도에서 내 위치를 보여 주고 주변 장소를 찾을 때 위치를 사용해요. 서버에는 저장하지 않아요.` | `PlaceMap.tsx`(`goToMe`), `HomeScreen.tsx`(`loadNearby` → `getCurrentLocation`) | 일치. 배경 위치·Always 문구는 `false` 로 지웠고 Android 도 `ACCESS_BACKGROUND_LOCATION` 차단 |
| 사진첩 | `저장한 장소에 음식·분위기 사진을 붙이기 위해 사진첩을 열어요. 사진은 내 지도에만 저장돼요.` | `mobile/src/services/photoPicker.ts`, `PhotoMemoField` | 문구는 "내 지도에만"이라고 하지만 실제로는 **서버(place_photos)에 올라가** 공유 링크·폴더 공유로 다른 사람에게도 보일 수 있다 → **문구 수정 필요**(서우 님 결정: 문구를 "내 지도와 내가 공유한 곳에만"처럼 고치거나, 공유 시 사진을 빼는 쪽) |
| 카메라 | 없음(`cameraPermission: false`) | 사용 안 함 | 일치 |
| 마이크 | 없음(`microphonePermission: false`, Android `RECORD_AUDIO` 차단) | 사용 안 함 | 일치 |
| 알림 | 시스템 기본 문구 | `analysisNotificationsNative.ts`(공유 분석 결과 알림) | 앱 안에서 켜는 버튼이 있어 목적 설명이 화면에 있다 |
| 연락처 | **요청하지 않음** | 주소록을 읽지 않는다(친구는 핸들·초대로만) | 일치 |
| Face ID | 없음(`faceIDPermission: false`) | 사용 안 함 | 일치 |
| 추적(ATT) | 없음 | AdMob 이 추적을 요청하지 않는 모드로만 동작해야 한다 | 광고를 켤 때 재확인 필요 |
| App Group(UserDefaults) | 프라이버시 매니페스트 `CA92.1` | 공유 확장·위젯이 App Group 으로 링크를 넘긴다 | 일치 |

## 6. 이번에 하지 않은 것

- App Store Connect App Privacy 등록, 개인정보처리방침 게시, 심사 제출: **하지 않았다**(서우 님 결정).
- 위 3·4·5의 "미확인" 항목은 코드만으로 확정할 수 없어 그대로 남겼다.
