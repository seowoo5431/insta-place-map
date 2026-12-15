# 모달·오버레이 겹침 전수 조사 (2026-12-15)

iOS 실기기 `0.2.0 (1219)` 신고 — "설정에서 로그아웃·계정 삭제를 눌러도 아무 반응이 없다" —
의 원인과, 같은 원인으로 가려질 수 있는 **앱 전체의 겹침 지점**을 전수 조사한 기록이다.

## 원인 한 줄

iOS(와 안드로이드)에서 `<Modal>` 은 앱 화면과 **다른 창**이다. 그래서

1. 이미 `<Modal>` 이 떠 있으면 **형제 `<Modal>` 을 새로 present 할 수 없다**(조용히 무시된다).
2. 루트 뷰에 그린 오버레이(스낵바·안내 화면)는 **모달 창 뒤로 깔린다**.

설정 화면은 `<Modal>` 이고, 확인 카드(`AppDialog`)는 App 루트에 형제 `<Modal>` 로 있었다.
카드가 뜨지 않자 `requestInAppConfirm` 의 Promise 가 끝나지 않아 버튼이 '무반응'이 됐다.

## 고친 방식 — 오버레이 호스트 스택

`services/appFeedback` 이 **카드·안내를 그릴 수 있는 자리(호스트)** 를 스택으로 관리한다.
화면에 자리한(마운트된) 것 중 **맨 위 하나만** 그린다.

- `AppDialog` — App 루트 호스트. 모달이 없을 때 여기가 맨 위다(`<Modal>` 사용).
- `AppDialogLayer` — `<Modal>` **안**에 두는 호스트. 새 Modal 을 겹치지 않고 모달 안 뷰로
  카드·스낵바를 그린다. 모달이 닫히면 대기 중이던 요청은 자동으로 루트가 이어 그린다.
- 루트 스낵바는 모달이 떠 있는 동안 그리지 않고(`useModalOverlayOpen`), 모달 안 레이어가
  같은 안내를 그린다(안내 자체는 `appFeedback` 의 한 저장소에 있다).

새 모달을 만드는 컴포넌트는 모달의 **마지막 자식**으로 `<AppDialogLayer />` 를 둔다.
`src/utils/dialogOverModal20261215.test.ts` 가 `src` 전체를 훑어 빠뜨린 모달이 있으면 실패한다.

## A. `<Modal>` 로 열리는 창 13곳

| # | 파일 | 창 | 여는 곳 | 그 창 위에서 나던 문제 | 지금 |
|---|---|---|---|---|---|
| 1 | `App.tsx` | 로그인 이어가기(`linkLoginOpen`) | 설정 → 로그인하고 내 장소 이어가기 | 설정 모달 닫힘을 기다려야만 뜸 | 레이어 |
| 2 | `screens/AccountScreen.tsx` | 설정 | 내 정보 탭 | **확인 카드 2곳(로그아웃·계정 삭제) 무반응 — 신고된 버그** | 레이어 |
| 3 | `components/AdFreeSheet.tsx` | 광고 제거 구매 | 배너·설정·한도 시트 | 구매 결과 안내가 창 뒤 | 레이어 |
| 4 | `components/AiQuotaSheet.tsx` | AI 한도 | 분석이 하루 한도에 막힘 | 안내가 창 뒤 | 레이어 |
| 5 | `components/BulkFolderSheet.tsx` | 여러 곳 폴더 담기 | 선택 모드 | '담았어요' 안내가 창 뒤 | 레이어 |
| 6 | `components/CustomPinSheet.tsx` | 지점 골라 저장 | 지도 도구 버튼 | 안내가 창 뒤 | 레이어 |
| 7 | `components/LocationFixSheet.tsx` | 위치 수정 | 장소 상세 | **'바꾼 위치를 버릴까요?' 확인 카드 무반응** | 레이어 |
| 8 | `components/NearbySavedSheet.tsx` | 근처 저장한 곳 | 지도 도구 버튼 | 안내가 창 뒤 | 레이어 |
| 9 | `components/PartyAddSheet.tsx` | 파티에 담기 | 파티 방 | 안내가 창 뒤 | 레이어 |
| 10 | `components/PasteLinkSheet.tsx` | 링크 붙여넣기(담기) | 담기 탭 | 안내가 창 뒤 | 레이어 |
| 11 | `components/PhotoViewer.tsx` | 사진 크게 보기 | 사진·장소 상세 | 공유 결과 안내가 창 뒤 | 레이어 |
| 12 | `components/PlaceFolderSheet.tsx` | 한 곳 폴더 담기 | 장소 상세 | 안내가 창 뒤 | 레이어 |
| 13 | `components/SortSheet.tsx` | 정렬 | 지도·목록 | — | 레이어 |

닫힘 모션 동안 Modal 을 붙들고 있는 시트(1~8·10·13)는 `{rendered ? <AppDialogLayer /> : null}`
로 **떠 있는 동안에만** 자리를 잡는다(닫힌 창이 맨 위에 남아 루트를 막지 않게).

## B. 화면 안 오버레이(Modal 아님) — 겹침 위험 없음

`PlaceDetailScreen` · `ShareConfirmScreen` · `FoldersScreen` · `RouteScreen` · `PartyRoomScreen` ·
`PartyListScreen` · `AnalysisInboxScreen` · `ShareMapScreen` · `SharedMapScreen` ·
`SharedPlaceScreen` · `SharedFolderScreen` · `RouteAddPicker` · `PlaceSearchPanel` ·
`OnboardingGuide` · `CrashScreen`

이들은 네이티브 Modal 이 아니라 앱 창 안의 뷰다. 서로 겹쳐도 present 충돌이 없고, 위에
`<Modal>` 이 오면 가려지는 것이 정상 동작이다(예: 시트가 화면을 덮는다).

## C. Modal 위에 Modal — 조합별 확인

| 조합 | 실제 발생 | 처리 |
|---|---|---|
| 설정 → 확인 카드(로그아웃·계정 삭제) | **발생(신고)** | 레이어로 고침 |
| 위치 수정 → '바꾼 위치를 버릴까요?' | 발생 | 레이어로 고침 |
| 임의의 시트 → 확인 카드(폴더·공유 링크 폐기 등) | 발생 | 레이어로 고침(모든 시트) |
| 설정 → 광고 제거 시트 / 로그인 이어가기 / 사용법 | 코드상 가능 | 기존 순차 처리 유지(iOS `onDismiss`, 안드로이드 280ms) |
| AI 한도 시트 → 광고 제거 시트 | 코드상 가능 | 기존 순차 처리 유지(240ms) |
| 담기(링크 붙여넣기) → 다음 화면(공유 확인·장소 상세) | 코드상 가능 | `runPendingAfterClose` 로 시트가 닫힌 뒤 이동 |
| 근처 저장한 곳 → 장소 미리보기 | 코드상 가능 | 시트를 닫은 뒤 여는 기존 코드 |
| 파티 방 → 파티에 담기, 상세 → 위치 수정·사진·폴더 담기 | 코드상 가능 | 부모가 Modal 이 아니라 화면(뷰)이라 충돌 없음 |

## D. 남은 위험(이번에 고치지 않은 것)

1. **진단 화면(`CrashOverlayHost`)** — 루트 뷰에 그려서, 모달이 떠 있는 동안 오류가 나면
   진단 화면이 모달 뒤로 가려진다. 시트를 닫으면 보인다. 후속: 같은 호스트 스택에 얹기.
2. **첫 실행 안내(`OnboardingGuide`)** — 루트 뷰. `visible` 조건이 `!accountOpen && !pasteOpen` 등
   으로 모달과 겹치지 않게 막혀 있지만, 다른 시트가 열린 채 뜨면 뒤로 가려진다.
3. **시트가 닫히는 190ms 사이에 들어온 확인 요청** — 그 사이에는 닫히는 시트 안에서 카드가
   그려졌다가, 시트가 사라지면 루트가 이어 그린다(요청은 사라지지 않는다).
4. **안드로이드 순차 처리의 240ms·280ms 타이머** — 기기 성능에 따라 짧을 수 있다.
   (iOS 는 `onDismiss` 라 정확하다.)
