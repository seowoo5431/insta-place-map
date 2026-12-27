# Android(Google Play) 결제 — 구버전 앱 차단과 기존 구매자 복원

2026-12-07 확인 기준. iOS 결제(StoreKit)와 달리 **Google Play 결제는 아직 켜지지 않았다.**
이 문서는 (1) 지금 상태의 근거, (2) 구버전·신버전 앱이 서버에서 어떻게 다르게 취급되는지,
(3) Android 결제를 켜기 전에 넣어야 할 구버전 차단·복원 경로를 정리한다.

## 1. 지금 상태 (확인한 근거)

| 확인한 것 | 결과 |
|---|---|
| 운영 서버 `https://pinmap-api.onrender.com/openapi.json` | `main`(f52ab84)과 경로 91개·스키마가 **완전히 같다**. `restore` 필드도 이미 배포돼 있다 |
| `/api/health` | `version: 0.1.0`(앱 라벨), `db: postgres` |
| `/api/meta`의 `monetization.ad_free` | `test_mode: false`, `apple_verifier_ready: true`, **`google_verifier_ready: false`** |
| 서버의 Google 검증기 | 꺼져 있다 → Android 결제 검증 요청은 지금 모두 `503 receipt_verifier_unavailable` (아래 2절 실측) |
| 앱의 Play 결제 코드 | 없다. `mobile/package.json`에 `react-native-iap`·`expo-in-app-purchases` 없음, `setStoreReceiptProvider()`를 실제로 연결하는 곳 없음(`mobile/src/services/monetization.ts`는 개발용 영수증을 만든다) |
| Play 제출 설정 | `mobile/eas.json`의 `submit`에 iOS만 있고 Android 없음, `.github/workflows`에도 Play 업로드 없음 |
| Play 스토어 공개 목록 | `play.google.com/store/apps/details?id=com.seowoo.pinmap` → **404** |
| 2026-12-02 EAS 개발용(Dev Client) APK | 바이너리의 `AndroidManifest.xml`에 **`com.android.vending.BILLING` 권한이 없다** → Play 결제를 부를 수 없는 빌드다 |

**결론: 지금 Google Play로 실제 결제를 할 수 있는 Android 앱 버전은 없다.**
(내부 테스트 트랙에 올린 적이 있다면 공개 목록에는 안 보이지만, 앱에 Play Billing 코드가 없고
서버 검증기도 꺼져 있어 어느 쪽으로도 결제가 성립하지 않는다.) 그래서 "구버전 결제 차단"은
지금 당장의 운영 사고가 아니라 **Android 결제를 켜기 전에 반드시 갖춰야 할 순서**다.

## 2. 서버가 구버전·신버전을 구분하는 방법

지금 서버는 **앱 버전을 모른다**(앱이 버전 헤더를 보내지 않는다). 구분 신호는 요청 본문 두 가지뿐이다.

- `obfuscatedAccountId`: 결제를 시작할 때 앱이 넣는 이 계정의 `app_account_token`. Play가 조회 결과의
  `obfuscatedExternalAccountId`로 돌려준다.
- `restore: true`: 사용자가 직접 '구매 복원'을 눌렀다는 표시.

| 클라이언트 | 하는 일 | 서버 응답 | 혜택 | Play 승인 |
|---|---|---|---|---|
| 구버전 | 결제(계정 식별값 없음) | `409 account_id_missing` | 없음 | 안 함(3일 뒤 자동 환불) |
| 구버전 | '구매 복원'(restore 없음) | `409 account_id_missing` — 복원 불가 | 없음 | 안 함 |
| 신버전 | 결제(계정 식별값 포함, 일치) | `200` | 적용 | 적용 뒤 1회 |
| 신버전 | 다른 계정의 결제 | `409 account_token_mismatch` | 없음 | 안 함 |
| 신버전 | 복원(`restore: true`) — 예전 결제 | `200` | 적용 | 적용 뒤 1회 |
| 신버전 | 복원(`restore: true`) — 남의 결제 | `409 account_token_mismatch` | 없음 | 안 함 |

실제 운영 서버에서 확인한 값(계정 하나를 잠시 만들어 확인한 뒤 삭제):

```
POST /api/billing/ad-free/verify  {"provider":"google", …}          → 503 receipt_verifier_unavailable
POST /api/billing/ad-free/verify  {"provider":"google", …, "restore":true} → 503 receipt_verifier_unavailable
POST /api/billing/ad-free/verify  {"provider":"apple",  …}          → 400 invalid_receipt  (Apple 검증기는 살아 있다)
```

이 표의 동작은 `tests/test_android_billing_versions.py`(6개)가 대역 Play로 고정한다.

## 3. 구버전 앱에서 새 결제를 막는 방법

서버는 결제 **창을 띄우는 일**을 막을 수 없다. Play 결제는 앱의 BillingClient가 띄우고, 서버는
끝난 결제의 토큰만 검증한다. 그래서 막는 일은 두 겹으로 둔다.

1. **클라이언트 게이트 (필수, 1차)** — Android 앱은 `BillingClient.launchBillingFlow` 직전에
   서버가 주는 최소 지원 버전과 자기 버전을 비교한다. 낮으면 결제 버튼을 잠그고 "업데이트 후
   구매할 수 있어요" + 스토어 링크만 보여 준다. OTA(Expo Updates)로는 네이티브 결제 코드를 바꿀 수
   없으므로, **결제를 켜는 빌드 자체가 신버전**이어야 한다(구버전에는 결제 코드가 없어서 이 게이트도
   의미가 없다 — 자연히 막힌다).
2. **서버 헤더 게이트 (2차)** — 앱이 `X-App-Version`·`X-App-Platform`을 보내게 하고, 서버는
   `provider=google`에서 (a) 헤더가 없거나 최소 버전 미만이고 `restore`가 아니면
   `409 update_required`로 거절하고 **승인하지 않는다**(3일 뒤 자동 환불), (b) `restore: true`는
   통과시킨다. 헤더는 위조할 수 있으므로 이건 '실수 방지'이지 보안 경계가 아니다. 진짜 경계는
   여전히 `obfuscatedExternalAccountId` 대조다.
3. **안내 문구** — 구버전에서 결제가 시작돼 409를 받으면 "결제가 적용되지 않았어요. 3일 안에
   자동으로 취소·환불돼요. 앱을 업데이트한 뒤 '구매 복원'을 눌러 주세요."로 끝맺는다.

서버가 지금도 하는 일(그대로 유지): 계정 식별값이 없는 결제를 자동 적용하지 않고, 적용하지 못한
결제를 승인하지 않는다. 이 두 가지가 "돈만 나가고 혜택은 없는" 상태를 3일 안에 스스로 풀리게 한다.

## 4. 기존 구매자 복원 경로

- **지금 Play 결제는 0건**이다(1절 근거). 없던 구매자를 위한 이관 작업도 없다.
- 앞으로 계정 식별값이 없는 결제(예: 구버전이 마지막으로 남긴 결제)는 **신버전 앱의 '구매 복원'**
  (`restore: true`)에서만 적용된다. 적용한 뒤 Play에 승인하고, 그 거래는 그 계정 하나에 묶인다
  (`409 receipt_already_used`). 복원을 다시 눌러도 두 번 승인하지 않는다.
- 구버전 앱만 쓰는 사용자는 복원이 막힌다. 서버가 헤더 없는 요청을 '복원'으로 간주하면 풀 수 있지만,
  그건 계정 확인을 사실상 푸는 것이라 권하지 않는다. **강제 업데이트로 신버전 앱을 쓰게 하는 쪽**이
  맞다.
- 서버가 미리 해 둘 수 있는 이관은 없다. 구매 기록은 Play에만 있고, 앱이 복원을 호출해야 서버가 본다.

## 5. Android 결제를 켜는 순서

1. Play Console에 앱(`com.seowoo.pinmap`)과 인앱 상품(`com.seowoo.pinmap.ad_free`, 4,900원) 등록,
   내부 테스트로 설치 확인. 개인 개발자 계정은 비공개 테스트 12명·14일이 지나야 프로덕션 신청이 된다
   (`docs/release-checklist.md` 5절).
2. Render에 `PINMAP_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`을 넣고 `/api/meta`의
   `google_verifier_ready`가 `true`가 되는지 확인한다. **지금은 false라서, 이걸 켜지 않으면 모든
   Android 결제가 503으로 끝난다.**
3. 앱에 Play Billing을 붙인다: `BillingFlowParams.setObfuscatedAccountId(<app_account_token>)`,
   복원은 `restore: true`, 승인은 서버가 적용 뒤에 한다(앱이 직접 승인하지 않는다).
4. 최소 지원 버전을 정하고 1·2절의 게이트를 넣는다. 그 버전 이상에서만 결제 UI를 그린다.
5. 라이선스 테스터로 확인한다: (a) 신버전 결제 → 광고 제거 적용·승인 1회, (b) 기기에서 계정을 바꿔
   같은 결제를 보냄 → `account_token_mismatch`·승인 없음, (c) 직전 내부 빌드(구버전)로 결제 시도 →
   게이트에서 막히고, 서버로 와도 409·승인 없음(3일 뒤 환불).

## 6. 다시 확인하는 명령

```bash
# 결제: 구버전·신버전 경로 (실제 청구 없음, Play API는 대역)
python -m pytest tests/test_android_billing_versions.py -q

# DB 업그레이드: 예전 place_photos(kind 없음) + 초기화 2회 (실제 PostgreSQL)
PINMAP_TEST_POSTGRES_URL=postgresql://postgres:postgres@127.0.0.1:5432/pinmap_test \
  python -m pytest tests/test_photo_kind_upgrade.py -q
```

`PINMAP_TEST_POSTGRES_URL`이 없으면 PostgreSQL 쪽 테스트는 이유를 남기고 건너뛴다(SQLite 쪽은 항상 돈다).
CI에서도 돌리려면 `.github/workflows/ci.yml`에 `postgres:16` 서비스를 띄우고 이 값을 주는 잡을
추가한다(이번 변경은 GitHub App의 `workflows` 권한이 없어 워크플로 파일을 올리지 못해 따로 둔다).
