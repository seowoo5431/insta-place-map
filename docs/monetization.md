# 수익화 정책 — 길찾기 · 제휴 링크 · 광고 제거 (issue #13)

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
| 검증 | 앱은 스토어 영수증만 보내고, 서버가 검증한 뒤에만 `ad_free`를 켠다(`POST /api/billing/ad-free/verify`) |
| 즉시 반영 | 검증 성공 응답의 `ad_free`로 앱이 광고 슬롯을 즉시 숨긴다 |
| 복원 | 새 기기에서 로그인하면 `GET /api/auth/me`의 `user.ad_free`로 복원된다 |

- 운영 배포에서는 `PINMAP_BILLING_TEST_MODE=false`를 명시하고 `app/services/billing.py`의
  `set_receipt_verifier("apple"|"google", fn)`에 App Store/Google Play 검증기를 연결한다.
  테스트 모드는 로컬/체험 인스턴스에서만 기본으로 켜진다.
- 앱 안에서 광고 제거를 판매하는 경로 외에 외부 결제 페이지로 유도하지 않는다(App Store 3.1.1).
- 광고 SDK를 붙일 때는 아동 대상 설정을 끄고, 맞춤 광고를 쓰지 않는 경우 비맞춤 광고로 요청한다.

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

## 6. App Store 심사 체크리스트

- [x] 디지털 상품(광고 제거)은 인앱 결제로만 판매 — 3.1.1
- [x] 구매 복원 경로: 로그인 계정의 `GET /api/auth/me` → `user.ad_free`
- [x] 광고·제휴 라벨 상시 표시, 순위와 광고 분리 — 2.3.1(정확한 메타데이터), 5.1.4(아동) 확인
- [x] 계정 삭제 제공 — 5.1.1(v)
- [ ] AdMob SDK 연결 시 App Tracking Transparency 필요 여부 검토(맞춤 광고를 켤 때만)
- [ ] 실제 스토어 영수증 검증기 연결 및 샌드박스 결제 테스트

참고: [App Store Review Guidelines — In-App Purchase](https://developer.apple.com/app-store/review/guidelines/#in-app-purchase),
[5.1.4 Kids](https://developer.apple.com/app-store/review/guidelines/#kids)
