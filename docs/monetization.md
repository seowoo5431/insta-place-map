# 수익화 정책 — 길찾기 · 제휴 링크 · AI 무료 한도 · 광고 제거 (issue #13)

핀맵의 수익화는 **사용자가 저장한 곳에 실제로 가게 만드는 마지막 한 걸음**을 돕는 선에서만 한다.
광고와 제휴는 항상 라벨을 붙이고, 순위·추천 결과를 돈으로 바꾸지 않는다.

## 1. 길찾기 연결 (무료)

| 항목 | 내용 |
|---|---|
| 노출 | 장소 상세의 **🗺️ 카카오맵 길찾기** · **🧭 네이버지도 길찾기** 버튼 |
| 전달 정보 | 가게명·좌표뿐. 사용자 계정·기기 정보는 지도 서비스로 넘어가지 않는다 |
| 동작 | 앱 스킴(`kakaomap://`, `nmap://`)을 먼저 열고, 앱이 없으면 웹 지도(`https://map.kakao.com/link/to/…`, `https://map.naver.com/p/directions/…`)로 폴백 |
| 측정 | 클릭 수만 익명 카운터(`outbound_clicks`)로 센다. 누가 눌렀는지는 저장하지 않는다 |

## 2. 예약·주변 제휴 링크

- 제휴 링크는 **서버 환경변수로 설정한 경우에만** 장소 상세에 나타난다(기본 비활성).
  - 식당·카페·디저트·바 → `PINMAP_CATCHTABLE_PARTNER_URL`(또는 `PINMAP_NAVER_BOOKING_PARTNER_URL`)
  - 숙소·여행(이름·태그에 호텔·펜션 등) → `PINMAP_YEOGI_PARTNER_URL`(또는 `PINMAP_YANOLJA_PARTNER_URL`)
- 링크 형식은 `https://…?keyword={query}`처럼 `{query}` 자리에 가게명을 퍼센트 인코딩해 넣는다.
  `https`가 아니거나 `{query}`가 없는 템플릿은 **만들지 않는다**(`app/services/affiliate.py`).
- 화면에는 항상 **`제휴` 라벨**을 붙이고 `rel="sponsored noopener"`로 연다. 라벨을 숨기거나
  배경색만 바꿔 눈에 띄지 않게 하는 표현은 쓰지 않는다.
- 제휴 링크가 없는 장소는 기존 `source_url`(원본 게시물)만 보여 준다.
- 예약 가능 여부·가격은 파트너 서비스가 정한다. 핀맵은 예약을 대행하지 않고 링크만 연결한다.

### 설정 예시

```bash
export PINMAP_AFFILIATE_ENABLED=true
export PINMAP_CATCHTABLE_PARTNER_URL='https://app.catchtable.co.kr/ct/shop/search?keyword={query}&utm_source=pinmap'
export PINMAP_YEOGI_PARTNER_URL='https://www.yeogi.com/domestic-accommodations?keyword={query}&utm_source=pinmap'
```

실제 제휴 코드·정산은 파트너 계약으로 받은 값을 위 주소에 넣는다. 코드가 없는 검색 주소를
`제휴`라고 표시하지 않도록, 설정하지 않은 파트너는 링크를 만들지 않는다.

## 3. 광고와 '광고 제거' 1회 결제

| 항목 | 내용 |
|---|---|
| 슬롯 | 모바일 하단 배너(`AdBannerSlot`) 한 자리. `PINMAP_ADMOB_ENABLED=false`(기본)면 광고 대신 '광고 없는 클린 모드' 안내만 보인다 |
| 라벨 | 광고에는 항상 **`광고`** 배지를 붙인다 |
| 랭킹 | `sponsored` 항목은 순위 번호를 받지 않고 `광고` 배지만 단다(순위 조작 금지). 유료 노출은 순위와 분리한다 |
| 결제 | **✨ 평생 광고 제거 4,900원** 1회 결제. 계정(`users.ad_free`)에 귀속된다 |
| 계정 묶기 | 앱은 `GET /api/billing/app-account-token`으로 계정별 UUID를 받아 StoreKit 구매의 `appAccountToken`으로 보낸다. Apple이 서명한 거래에 그 값이 남고, 서버는 검증할 때 이 계정의 값과 대조해 다르면 409 `account_token_mismatch`로 거절한다(계정을 바꿔도 다른 계정이 결제 혜택을 받지 않는다) |
| 검증 | 앱은 스토어 영수증만 보내고, 서버가 검증한 뒤에만 `ad_free`를 켠다(`POST /api/billing/ad-free/verify`) |
| 즉시 반영 | 검증 성공 응답의 `ad_free`로 앱이 광고 슬롯을 즉시 숨긴다 |
| 복원 | 새 기기에서 로그인하면 `GET /api/auth/me`의 `user.ad_free`로 복원된다. `appAccountToken`이 없는 예전 결제는 앱이 자동으로 붙이지 않고, 사용자가 '구매 복원'을 눌렀을 때만 검증·적용한다 |

- 운영 배포에서는 `PINMAP_BILLING_TEST_MODE=false`를 명시하고 `app/services/billing.py`의
  `set_receipt_verifier("apple"|"google", fn)`에 App Store/Google Play 검증기를 연결한다.
  Apple 쪽은 `app/services/app_store.py`가 준비돼 있다 — `PINMAP_APPLE_IAP_KEY_ID`·
  `PINMAP_APPLE_IAP_ISSUER_ID`·`PINMAP_APPLE_IAP_PRIVATE_KEY`(p8)·`PINMAP_APPLE_IAP_BUNDLE_ID`를
  넣으면 서버가 시작할 때 자동으로 연결한다. 키가 없으면 검증기는 연결되지 않고(503) 결제가 켜지지 않는다.
- 앱 안에서 광고 제거를 판매하는 경로 외에 외부 결제 페이지로 유도하지 않는다(App Store 3.1.1).
- 광고 SDK를 붙일 때는 아동 대상 설정을 끄고, 맞춤 광고를 쓰지 않는 경우 비맞춤 광고로 요청한다.

## 3-1. AI 분석 하루 무료 5회 + 보상형 광고(+3회×2) · 상한 15회 (2026-12-24 원가 방어 Phase 1)

| 항목 | 내용 |
|---|---|
| 무료 횟수 | 계정당 하루 **5회**(한국 시간 0시 초기화). 서버 환경변수 `PINMAP_AI_FREE_DAILY_LIMIT`로 조정 |
| 악용 상한 | 무료+보상을 모두 더해도 하루 **15회**(`PINMAP_AI_DAILY_HARD_LIMIT`). 무료 5 + 보상 3×2 = 최대 11회 |
| 세는 기준 | **실제 OpenAI 호출이 일어난 분석만**. 지도 링크·직접 검색·확실한 캡션은 세지 않는다 |
| 캡처 일괄 읽기 | `POST /api/places/extract-captures`는 **사진 2장당 1회(올림)** 차감. 1~2장=1회, 3~4장=2회 … 10장=5회 |
| 초과 응답 | `429 ai_daily_limit_reached` + 남은 횟수·리셋 시각(`docs/api.md` 15-4). 응답 모양은 기존 앱과 같다 |
| 보상형 광고 | 광고를 끝까지 보면 앱이 `POST /api/billing/rewarded-quota` → 오늘 +3회 |
| 어뷰징 완화 | 쿨다운 45초(`PINMAP_AI_REWARD_COOLDOWN_SECONDS`), 하루 최대 2번(`PINMAP_AI_REWARD_MAX_PER_DAY`) |
| 광고 제거 계정 | 무한이 아니라 공정사용 **하루 30회**(`PINMAP_AI_AD_FREE_DAILY_LIMIT`). 보상 버튼을 보여 주지 않는다 |
| 추천 7일 패스 | 무한이 아니라 하루 상한 **15회**(`PINMAP_AI_DAILY_HARD_LIMIT`)까지 |
| 전체 회로 차단기 | 모든 계정 합산 하루 추정 원가가 **10,000원**(`PINMAP_AI_GLOBAL_DAILY_COST_KRW`)을 넘으면 `429 ai_global_limit_reached`로 모든 AI 호출을 멈춘다(호출 수 상한 `PINMAP_AI_GLOBAL_DAILY_CALL_CAP`도 선택) |
| 앱 화면 | 한도에 닿으면 "오늘은 여기까지!" 시트에 **[광고 보고 더 저장하기]**(+3회) — 판매 중일 때만 **[평생 광고 제거 4,900원]** |
| Expo Go·웹 | 보상형 광고 SDK가 없는 환경에서는 광고 대신 "앱(TestFlight/스토어)에서 광고를 볼 수 있어요" 안내 |

- 광고 시청 사실은 아직 서버가 검증하지 않는다(앱이 신고). 1차 출시 후 AdMob **SSV**(서버 측 검증,
  `https://pinmap-api.onrender.com/api/billing/rewarded-quota`)를 연결하면 헤더 변조로 횟수를 늘리는 길이 닫힌다.
- 보상 횟수는 사용자·날짜별 한 줄(`ai_daily_usage`)로만 저장한다(분석 내용·검색어는 남기지 않는다).
- `PINMAP_AI_QUOTA_ENABLED=false`면 전 계정 무제한(로컬 실험용).
- 서버 원가 방어(2026-12-24): 업로드 사진은 저장 전 긴 변 1200px·JPEG 품질 80으로 다시 인코딩한다
  (`app/services/photo_thumbs.py` `shrink_for_storage`). 이미 작고 가벼운 사진은 원본 그대로다.

### AdMob 설정

| 환경변수 | 쓰는 곳 | 기본값(없을 때) |
|---|---|---|
| `EXPO_PUBLIC_ADMOB_IOS_APP_ID` | `app.config.ts` → iOS AdMob App ID | Google 테스트 App ID |
| `EXPO_PUBLIC_ADMOB_ANDROID_APP_ID` | `app.config.ts` → Android AdMob App ID | Google 테스트 App ID |
| `EXPO_PUBLIC_ADMOB_BANNER_IOS_UNIT_ID` | 배너(하단 슬롯) | Google 테스트 배너 |
| `EXPO_PUBLIC_ADMOB_BANNER_ANDROID_UNIT_ID` | 배너(하단 슬롯) | Google 테스트 배너 |
| `EXPO_PUBLIC_ADMOB_REWARDED_IOS_UNIT_ID` | 보상형(AI +5회) | Google 테스트 보상형 |
| `EXPO_PUBLIC_ADMOB_REWARDED_ANDROID_UNIT_ID` | 보상형(AI +5회) | Google 테스트 보상형 |
| `PINMAP_ADMOB_ENABLED` | 서버 `/api/meta`의 광고 슬롯 사용 여부(앱 빌드도 같은 값을 읽는다) | `true` |

광고 단위 ID가 비어 있으면 앱은 **Google 공식 테스트 ID**로 폴백해 절대 크래시하지 않는다.
실제 수익은 AdMob 콘솔에서 만든 단위 ID를 넣고 EAS 빌드를 새로 낸 뒤부터 발생한다.

## 4. 아동·청소년

- 핀맵은 **만 14세 이상**을 대상으로 하는 개인 장소 저장 서비스이며, App Store 카테고리도
  아동(`Kids`)이 아니다.
- 만 14세 미만 사용자가 확인되면 광고 슬롯을 끄고 제휴 링크도 노출하지 않는다(향후 연령 확인
  화면을 넣을 때 `ad_free`와 같은 방식으로 계정 플래그를 둔다).
- 위치·연락처·생년월일은 수집하지 않는다. 근처 알림의 위치는 기기에만 저장된다.

## 5. 측정과 개인정보

- 길찾기·제휴 클릭은 `outbound_clicks(place_id, event_type, count, updated_at)`의 **누적 수**만 저장한다.
  사용자·기기·IP 식별자는 저장하지 않는다.
- 광고 노출·클릭 측정은 AdMob 대시보드에서 집계하며, 핀맵 서버로 개인 식별자를 보내지 않는다.
- 계정을 지우면 그 계정의 장소와 함께 클릭 카운터도 지운다.
- AI 호출 계측(3차 C, 2026-12-18): `ai_daily_usage`에 계정·하루 단위로 **숫자만** 더한다
  (`ai_calls`, `ai_images`, `tokens_in`, `tokens_out`, `est_cost_microusd`). 엔드포인트 라벨과
  모델 이름별 호출 수만 JSON(`endpoints`·`models`)으로 남기고, 프롬프트·이미지·응답 본문은
  저장하지 않는다. 원가 추정은 `gpt-6-luna` 입력 $0.10·출력 $0.50/1M 기준이며
  `AI_PRICE_IN_USD_PER_MTOK`·`AI_PRICE_OUT_USD_PER_MTOK`로 바꿀 수 있다.
  `POSTHOG_PROJECT_API_KEY`(또는 `EXPO_PUBLIC_POSTHOG_KEY`)가 있으면 같은 값을
  `server_ai_usage_daily` 이벤트로 **요청을 막지 않는 스레드**에서 보낸다(없으면 no-op).
  이 값의 하루 합계가 전체 회로 차단기(`PINMAP_AI_GLOBAL_DAILY_COST_KRW`, 기본 10,000원)의
  입력이다(2026-12-24 원가 방어 Phase 1).

## 6. App Store 심사 체크리스트

- [x] 디지털 상품(광고 제거)은 인앱 결제로만 판매 — 3.1.1
- [x] 구매 복원 경로: 로그인 계정의 `GET /api/auth/me` → `user.ad_free` + 앱의 `restorePurchases` 버튼
- [x] 광고·제휴 라벨 상시 표시, 순위와 광고 분리 — 2.3.1(정확한 메타데이터), 5.1.4(아동) 확인
- [x] 계정 삭제 제공 — 5.1.1(v)
- [x] AdMob SDK 연결(`react-native-google-mobile-ads`, App ID·배너·보상형) — 테스트 ID 폴백 포함
- [ ] App Tracking Transparency: 맞춤 광고를 켜지 않으면 불필요(비맞춤 광고로 요청)
- [ ] 실제 스토어 영수증 검증기 연결(`PINMAP_APPLE_IAP_*` 키) 및 샌드박스 결제 테스트

참고: [App Store Review Guidelines — In-App Purchase](https://developer.apple.com/app-store/review/guidelines/#in-app-purchase),
[5.1.4 Kids](https://developer.apple.com/app-store/review/guidelines/#kids)
