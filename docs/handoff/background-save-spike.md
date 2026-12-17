# 공유 후 3탭·백그라운드 저장 기술 스파이크 (구름이 11차 D, 2026-12-18)

> 방향 승인(P0) / 구현(P1). 전면 재작성 없이 **현재 코드에서 어디까지 이미 되고, 무엇이 빠졌는지**를
> 코드 근거와 함께 정리하고 단계안을 제안한다. 가격·무료 한도·심사 제출·개인정보 방침 게시는
> 서우 님 결정 대기라 이 문서에서 바꾸지 않는다.

## 0. 결론 요약

| 질문 | 결론 | 근거 |
| --- | --- | --- |
| 1. 공유 시트에서 기본 폴더 기억·1탭 큐잉 | **가능(소~중)**. App Group UserDefaults·키체인 공유 구조가 이미 있고, 서버도 `folder_id`를 받는다. 빠진 것은 (a) 앱이 기본 폴더를 App Group에 써 두는 것, (b) 확장이 그 값을 읽어 `folder_id`에 넣는 것 두 곳뿐이다. | `ShareViewController.swift`, `TtangkongWidgetModule.swift`, `authStorage.ts`, `app/main.py` `/api/place-analysis-jobs/ios-share`, `/ios-share/folders` |
| 2. 앱 미열림 백그라운드 추출 | **이미 서버에서 된다**. 확장이 서버에 접수(202)하면 워커가 추출하고, 권한이 있으면 Expo 푸시로 결과를 알린다. iOS `URLSession background`·Silent Push·BGTask는 필수도, 신뢰할 수도 없다(아래 2-3). | `place_analysis_jobs.py`, `analysis_push.py`, `ShareViewController.swift`, `useShareReceiver.ts` |
| 3. 완료/확인 필요 알림만 + 권한 없을 때 받은함 배지 | **가능**. 알림 종류를 결과 2종(저장 완료 / 확인 필요)으로 줄이고, 앱 안 결과함·홈 배지(이미 있음)를 대안으로 둔다. 권한이 없으면 확장의 상단 배너도 `notify()`가 권한 검사로 조용히 건너뛴다. | `analysisNotificationsNative.ts`, `analysis_push.py` `PUSH_COPY`, `AnalysisInboxScreen.tsx`, `HomeScreen.tsx` `inboxDot` |
| 4. 첫 공유 직후 맥락 설명 후 알림 권한 요청 | **가능(소)**. 확장에서는 권한 창을 띄울 수 없으므로, 첫 공유 사실을 App Group에 표시해 두고 다음에 앱을 열었을 때 결과함/홈 카드에서 맥락과 함께 한 번 묻는다. 이때 이미 있는 "결과 알림 받기" 카드와 `registerIosShare(pushToken)` 흐름을 재사용한다. | `useShareReceiver.ts:234-252`, `AnalysisInboxScreen.tsx:53-67`, `ShareConfirmScreen.tsx:1418` |

핵심: **"앱을 열지 않고 저장"의 병목은 추출이 아니라 `manual_save=True` 정책과 알림 권한**이다.
현재 iOS 공유는 7차 점검에서 "항상 수동 저장"으로 고정돼 있어(`app/main.py` `create_ios_share`),
서버가 장소를 찾아도 앱에서 저장을 눌러야 핀이 생긴다. 쏙핀처럼 "공유 → 끝"이 되려면
자동 저장 게이트를 여는 제품 결정이 필요하다(3단계, 서우 님 승인 항목).

---

## 1. 공유 확장: 기본 폴더 기억 · 1탭 큐잉

### 지금 구조 (확인한 사실)

- **App Group**: `APP_GROUP_IDENTIFIER = 'group.com.seowoo.pinmap'` (`mobile/app.config.ts:14`).
  `withTtangkongNative.cjs`가 앱 entitlements에 App Group을 넣고, `expo-share-intent`는 같은
  `iosAppGroupIdentifier`로 확장 타깃을 만든다. `withIosShare.cjs`가 확장의 `ShareViewController.swift`를
  우리 코드로 덮는다(덮어쓰기 실패 시 빌드 실패).
- **App Group UserDefaults**: 확장은 `share.pending.v1`에 대기 큐를 쓴다(최대 20개, 각 항목에
  `url`·`text`·`idempotency_key`·`created_at`·`account_id`·`collection_id`). 앱은
  `TtangkongWidgetModule.swift`의 `peekPendingShares` / `removePendingShares`로 읽고 성공한 것만 지운다.
- **App Group 키체인**: 앱이 `expo-secure-store`로 `pinmap.ios.share`를 accessGroup
  `group.com.seowoo.pinmap`에 저장한다(`authStorage.ts:21-39`). 내용은
  `{credential, alerts, accountId}`. `credential`은 30일 유효한 공유 전용 JWT이고, 알림 권한이
  있으면 `push`(Expo 푸시 토큰) claim이 함께 들어간다(`app/main.py` `register_ios_share`).
- **확장이 폴더를 고르지 않는 이유**: `ShareViewController.swift`의 `submit()`이
  `folder_id: nil`로 고정하고 "폴더는 공유 시트에서 고르지 않는다(2026-12-07)"라고 적혀 있다.
  그래서 지금은 공유 시트에서 땅콩을 누르면 **추가 탭 없이** 바로 접수/큐잉되고 닫힌다(1탭).
- **서버는 폴더를 이미 받는다**: `POST /api/place-analysis-jobs/ios-share`가 `folder_id`를 받아
  작업에 저장하고(`place_analysis_jobs.create`), 저장(`/save`) 때
  `db.collection_add_places(folder_id, [place_id], owner_id)`로 권한을 확인해 담는다(권한 없으면
  조용히 넘어감). 저장 전 자동 저장 경로에서도 `folder_id`를 같은 방식으로 담는다
  (`place_analysis_jobs.py:387-390`). 앱 쪽 대기 큐 처리도 `collection_id`를 이미 해석한다
  (`pendingShareQueue.ts` `resolvePendingFolder`).
- **확장용 폴더 목록 API도 이미 있다**: `GET /api/place-analysis-jobs/ios-share/folders`가 공유 전용
  토큰으로 `{id,title,emoji,color}` 목록을 돌려준다(현재 확장에서는 쓰지 않음).

### 가능 여부와 설계

- **기본 폴더 기억은 가능**. 새 권한·라이브러리가 필요 없다.
  - 앱이 폴더 화면/설정에서 "공유할 때 기본 폴더" 1개를 고르면 App Group UserDefaults에
    `share.default_folder.v1 = {folder_id, title, account_id, updated_at}`로 써 둔다(계정 id 포함 —
    `pendingShareQueue.ts`가 다른 계정 항목을 자동 전송하지 않는 것과 같은 이유).
  - 확장은 `submit()`에서 키체인의 `accountId`와 같은 항목일 때만 그 `folder_id`를 함께 보낸다.
    폴더가 삭제됐으면 서버의 권한 확인이 조용히 무시하므로 링크를 잃지 않는다(대신 앱 결과 화면에서
    폴더를 다시 고르게 안내).
  - 사용자 입장에서 추가 탭은 0이다(공유 시트에서 땅콩 1탭 → 끝). "기본 폴더가 없으면 폴더 없이
    저장"으로 자연스럽게 떨어진다.
- **폴더를 공유 시트에서 매번 고르게 하는 안은 비추천**: 탭이 1개 더 늘고, 확장이
  `/ios-share/folders`를 호출하는 시간만큼 공유 시트가 길어져 12-07 결정("곧바로 닫기")과도
  어긋난다. 기본 폴더 1개 + 앱에서 변경이 3탭 원칙에 맞다.

### 1탭 큐잉의 한계

- 현재 확장은 **큐에 먼저 쓰고 → 서버 POST(10초 timeout) → 응답 뒤 닫기**다. 오프라인·401이면 큐에
  남고 "땅콩을 열면 이어서 담아요" 배너를 띄운 뒤 닫는다. 서버가 202를 주면 작업이 서버에 남으므로
  앱이 프로세스에서 정리돼도 분석은 이어진다.
- "즉시 닫기"를 더 밀려면 큐에 쓴 직후 닫고 서버 전송을 앱/백그라운드에 맡겨야 하는데, 앱이 안
  열리면 서버 접수·푸시가 그만큼 늦어진다. 현재의 10초 상한 동기 POST가 푸시 지연 면에서 낫다.
  필요하면 timeout을 5~8초로 줄여 체감만 줄이는 정도가 안전하다.

---

## 2. 앱 미열림 상태의 백그라운드 추출 제약과 실현 가능성

### 이미 되는 것

1. **추출은 서버가 한다**: 확장은 링크·텍스트만 넘기고(`POST /ios-share`, 202) 곧바로 닫는다.
   `place_analysis_jobs` 워커가 추출(평균 7.8초, 14건 실측)을 끝내고 결과를 `result_json`에 남긴다.
2. **완료 알림도 서버가 보낸다**: 권한이 있고 등록 때 Expo 푸시 토큰이 잡혀 있으면
   `analysis_push.enqueue` → `POST https://exp.host/--/api/v2/push/send`로 결과 상태별 푸시를 보낸다
   (`analysis_push.py` `PUSH_COPY`: saved / ready / needs_more_info / failed). 앱이 꺼져 있어도
   iOS가 알림을 띄운다.
3. **앱을 열었을 때 이어 받기**: `AnalysisQueue`가 서버 작업을 다시 조회하고, 앱은 활성 상태에서만
   2초 간격으로 대기 작업을 갱신한다(`useShareReceiver.ts`). 앱 안 결과함(`AnalysisInboxScreen`)과 홈
   배지(`HomeScreen.tsx` `inboxDot`)가 있다.
4. **Android는 이미 백그라운드 폴링 서비스**가 있다(`plugins/analysis-background/AnalysisBackgroundService.kt`,
   dataSync 전경 서비스, 최대 10분). iOS에는 같은 서비스가 없다 — iOS는 서버 푸시가 그 역할을 한다.

### iOS 플랫폼 제약 (스파이크 결론)

| 수단 | 앱 미열림에서 기대할 수 있는가 | 판단 |
| --- | --- | --- |
| 확장의 `URLSession` POST | 된다(확장 실행 시간 안에). 10초 timeout으로 링크+텍스트 JSON만 보낸다. | **이미 사용** — 1차 경로로 유지 |
| `URLSession` background 세션 | 확장은 앱과 다른 프로세스이고, background 세션의 완료 처리는 앱이 이어받는 구조라 확장이 종료된 뒤 전송·결과 전달을 보장하기 어렵다. | **비권장** |
| Silent Push(APNs `content-available`) | 서버가 보낼 수는 있지만 iOS가 전달 시점·횟수를 보장하지 않고, 우선순위가 낮다. 알림 UI 없이 앱을 깨워 결과를 가져오는 용도로는 신뢰할 수 없다. | **주 경로로 비권장**(보조로만) |
| BGTaskScheduler(`BGAppRefreshTask`) | 등록은 가능하지만 실행 시점을 OS가 정한다(사용 빈도·배터리). 첫 공유 직후 결과를 15초 안에 주는 용도로는 못 쓴다. | **대기 큐 재전송 보조로만** |
| 서버 작업 + Expo 푸시 | **서버가 추출·저장 판단을 끝내고 푸시를 보낸다.** 앱 프로세스가 없어도 도달한다. | **주 경로** |
| 로컬 알림(확장) | 확장에서 `UNNotificationRequest` 예약은 되지만 권한이 있어야 보인다(아래 3). | 접수 확인용으로만 |

→ **추출 자체를 iOS 백그라운드에서 돌리려는 시도는 불필요하다.** 추출은 이미 서버 일이다.
앱이 안 열린 상태에서 "저장까지 끝내는 것"은 서버의 자동 저장 게이트(3단계)와 알림으로 해결해야 한다.

### 빠진 것

- **`manual_save=True` 정책**: `create_ios_share`가 iOS 공유 작업을 항상 수동 저장으로 만든다(7차 점검).
  결과가 확실해도 앱에서 저장 버튼을 눌러야 핀이 생긴다. 쏙핀의 "공유하면 저장 끝"과의 차이는
  정확도가 아니라 이 정책에서 온다.
- **알림 권한이 없을 때 서버 푸시 토큰이 없다**: 등록 시 권한이 `granted`가 아니면 `pushToken=null`로
  credential을 발급해 확장이 서버에 접수해도 결과 푸시가 가지 않는다. 다음에 앱을 열어 결과함에서
  봐야 한다.

---

## 3. 완료/확인 필요 알림만 보내기 + 권한 없을 때 앱 내 받은함 배지

### 현재 알림 종류

- **서버 푸시**(`analysis_push.py`): `saved`(저장 완료) / `ready`(후보 준비) / `needs_more_info`(캡션 필요) /
  `failed`(실패). `sound: 'default'`, data `pinmap://analysis/{job_id}`.
- **앱 로컬**(`analysisNotificationsNative.ts`): 같은 4종 문구를 Expo Notifications 로컬 예약으로 띄운다
  (Android 네이티브 서비스와 JS가 단일 예약을 공유; iOS는 JS 경로).
- **확장 로컬 배너**(`ShareViewController.swift` `notify()`): "땅콩에서 장소를 찾고 있어요"(접수) /
  "땅콩을 열면 이어서 담아요"(오프라인·로그아웃). 권한 상태가 `authorized`·`provisional`·
  `ephemeral`일 때만 보낸다.

### 줄이는 방향 (구름이 지시)

1. **확장의 "찾고 있어요" 배너는 기본 끄기(또는 1회만)**: 공유 시트가 이미 닫혔고, 결과 알림만
   남겨도 빈도가 줄어든다. 접수 실패(오프라인·로그아웃) 배너만 남긴다.
2. **서버 푸시는 결과 2종으로**: 저장 완료(`saved`)와 확인 필요(`ready`/`needs_more_info`).
   실패는 사용자가 앱을 열었을 때 결과함에서 보여 주는 것으로 충분(또는 동의한 경우만). 문구는
   "장소를 담았어요"(기본 폴더·가게명) / "확인하고 저장해 주세요"(후보·이유 한 줄)로 좁힌다.
3. **중복 방지**: 지금도 Android는 native `deliverResult`가 처리하면 JS는 발신하지 않고, iOS 서버
   푸시는 job 단위로 한 번(enqueue는 `(job_id, receipt_id)` 유니크). 결과 알림 identifier를
   `place-analysis-{job_id}-{attempts}`로 고정해 이미 있다(`analysisNotificationsNative.ts:56`).
4. **권한 없음/거부/미지원**:
   - iOS 앱 안 **결과함 배지**: `HomeScreen.tsx`의 `inboxDot`(새 결과가 있을 때)과
     `AnalysisInboxScreen`의 안 읽음 점(`hasUnreadAnalysisResult`)이 이미 있다. 권한이 없어도
     앱을 열면 결과함·배지가 대안이다. 앱이 완전히 안 열린 동안에는 배지를 띄울 수 없다(서버 푸시 불가).
   - **잠정 허용(provisional)을 선택지로**: iOS는 권한 창 없이 조용히 알림 센터로 보내는 provisional
     권한이 있다(`expo-notifications` `requestPermissionsAsync({ ios: { allowProvisional: true } })`).
     확장 `notify()`는 `.provisional`을 이미 허용한다. 그러면 "권한 창 거부" 사용자에게도 결과가
     알림 센터에 조용히 쌓이고, 받은함 배지와 함께 이중 대안이 된다. (정식 허용은 나중에 설정에서.)
   - 앱 아이콘 숫자 배지는 iOS 알림 권한과 묶여 있어 권한이 없으면 기대하기 어렵다 — **앱 내 배지**가
     현실적인 대안이다.

---

## 4. 첫 공유 직후 맥락 설명 → 알림 권한 요청 흐름

### 현재

- 권한 요청은 **사용자가 버튼을 눌렀을 때만** 일어난다: `requestAnalysisAlertPermission()`이
  `ShareConfirmScreen`(1418줄) / `AnalysisInboxScreen`(53-67줄) / `AccountScreen`(408줄)의
  "결과 알림 받기"에서만 호출된다.
- 앱은 권한 상태가 바뀌면 iOS에서 `registerIosShare(pushToken)`을 다시 불러 credential을 갱신한다
  (`useShareReceiver.ts:234-252`). `undetermined`일 때도 pushToken `null`로 등록한다.

### 설계안

1. **확장에서 첫 공유 표시**: 첫 서버 접수(202)가 성공하면 App Group UserDefaults에
   `share.first_accepted.v1 = {at, account_id}`를 남긴다(권한 창은 확장에서 못 띄운다 — iOS 확장은
   알림 권한 요청 UI를 표시할 수 없다).
2. **다음에 앱을 열었을 때 한 번만 맥락 카드**: 홈/결과함 상단에
   "공유한 링크는 앱을 열지 않아도 찾아드려요. 찾으면 알려드릴까요?" + `결과 알림 받기`(기본) /
   `나중에` 버튼. 첫 공유 이후 1회만(`share.first_accepted` 플래그) 묻고, 거부/닫기 후에는 계정 설정의
   기존 "공유 결과 알림"에서만 다시 켤 수 있게 한다.
3. **허용하면**: `requestAnalysisAlertPermission()` → Expo 푸시 토큰 취득 →
   `registerIosShare(pushToken)` 재호출(이미 권한 변경 effect가 함) → 이후 공유부터 서버 푸시가 온다.
   이미 접수된 작업은 결과함에서 볼 수 있고, 다음 공유에서 알림이 켜진다.
4. **거부했으면**: 결과는 결과함·홈 배지로만 확인. 나중에 설정에서 켜는 길을 남긴다.
5. **첫 공유임을 앱이 알 수 있게**: 확장이 App Group에 1을 쓰는 것 외에, 서버 `GET /api/place-analysis-jobs`
   첫 항목의 createdAt을 봐도 된다(추가 스키마 없음). App Group 쪽이 오프라인에서도 즉시 보인다.

---

## 5. 단계안 (재작성 없이)

| 단계 | 내용 | 변경 범위 | 크기 | 결정/전제 |
| --- | --- | --- | --- | --- |
| **S1** | 기본 폴더 기억: 앱이 App Group `share.default_folder.v1` 저장 → 확장이 `folder_id`로 동봉. 계정 id가 다르면 무시. 결과함/저장 화면에서 삭제된 폴더 안내. | `ShareViewController.swift` 1곳 + 앱 폴더 설정 UI 1곳 + 앱 Group 브리지(기존 모듈에 get/set 2개) + 테스트 | 소 | 폴더 1개 제한 여부만 확인 |
| **S2** | 알림 정리 + 첫 공유 권한 흐름: 확장 접수 배너 기본 끔, 서버 푸시 결과 2종 중심, 첫 공유 플래그 + 맥락 카드, provisional 허용 선택지, 받은함 배지 유지 | `ShareViewController.swift`, `analysis_push.py`, `useShareReceiver.ts`, `AnalysisInboxScreen.tsx`/홈 | 소 | provisional을 쓸지(UX 선택) |
| **S3** | 자동 저장 게이트: iOS 공유 작업이라도 `auto_save_match`+`needs_review`(name/address/coords) 없음+다중·비장소·해외 가드 없음이면 서버가 폴더까지 저장(확실할 때만). 아니면 기존처럼 수동 저장 + "확인 필요" 푸시. | `create_ios_share`/`place_analysis_jobs._automatic_place` 정책 플래그, 알림 문구 | 중 | **서우 님 승인 필요**(7차 "iOS 공유는 항상 수동 저장" 결정을 바꾼다) |
| **S4** | (선택) 남은 대기 큐를 위한 `BGAppRefreshTask`/Silent Push 보조. 앱 미열림 첫 결과 알림에는 쓰지 않는다. | iOS plugin, Info.plist `UIBackgroundModes`/`BGTaskSchedulerPermittedIdentifiers` | 중 | S1~S3 실측 뒤 필요할 때만 |

- S1·S2는 방향 승인 범위 안에서 바로 구현 가능(1탭 유지·알림 소음 감소).
- S3는 "확인 필요가 있을 때만 앱을 연다"는 원칙을 실제로 만족시키는 핵심이지만, 자동 저장은
  잘못 찾은 장소가 확인 없이 지도에 남는 위험과 맞바꾸는 결정이라 오인율 게이트(14개 재측정) 통과와
  서우 님 승인이 함께 필요하다.
- S4는 현재 추출·알림이 모두 서버 경로로 동작하므로 지금 필요하지 않다.

## 6. 코드 근거 목록

- `mobile/app.config.ts` — App Group·expo-share-intent·withIosShare 플러그인 순서
- `mobile/plugins/ios-share/ShareViewController.swift` — 접수·큐(`share.pending.v1`)·키체인·로컬 배너
- `mobile/plugins/ios-share/withIosShare.cjs` — 확장 덮어쓰기·표시 이름·빌드 번호
- `mobile/modules/ttangkong-widget/ios/TtangkongWidgetModule.swift` — App Group 큐 읽기/삭제
- `mobile/src/services/authStorage.ts` — App Group 키체인 `pinmap.ios.share`
- `mobile/src/services/pendingShareQueue.ts` — `collection_id`·계정별 큐 규칙
- `mobile/src/hooks/useShareReceiver.ts` — 권한 상태·푸시 토큰·credential 재등록·결과 조회
- `mobile/src/services/analysisNotificationsNative.ts` — 로컬 결과 알림·권한
- `mobile/src/services/analysisBackgroundCore.ts` / `analysisBackgroundNative.ts` — Android 백그라운드 서비스 연결
- `mobile/src/screens/AnalysisInboxScreen.tsx`, `mobile/src/screens/HomeScreen.tsx` — 결과함·홈 배지
- `app/main.py` — `/api/place-analysis-jobs/ios-share`(+`/folders`, `/registration`), `/save`
- `app/services/place_analysis_jobs.py` — 워커·`manual_save`·자동 저장(`_automatic_place`)·`folder_id`
- `app/services/analysis_push.py` — Expo 푸시 4상태 문구·전달
