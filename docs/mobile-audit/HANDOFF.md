# 2026-12-07 인수인계 (쏙핀식 단순화 — 핵심 4종 + 광고·계정만)

서우 님 확정: 링크·검색 저장 / 내 지도 / 폴더·공동 초대 / 다녀왔어요 네 가지와
광고·4,900원 인앱결제·로그인만 남긴다. `handoff/pickle-20261205` 기준.

- **뺀 화면**: PartyScreen, ExploreScreen, RankingScreen, RecommendationScreen(추천코드·7일 패스),
  RoutePlannerScreen(AI 코스·동선), CaptureBatchScreen, RecapScreen, ThemeScreen, ReminderSettingsScreen(주변 행사·근처 알림).
- **뺀 진입점**: 저장 탭의 동선/AI 코스/함께 고르기/캡처, 지도 시트의 함께·둘러보기, 주변 행사 칩,
  검색 알약의 설정 톱니(내 정보 탭으로 이동), 설정의 추천코드·나의 기록, 파티·추천 초대 딥링크.
- **하단 탭 4칸**: 지도 · 폴더 · 담기(가운데 강조) · 내 정보. 저장 탭 이름을 '폴더'로 바꾸고 폴더 보드를 첫 화면에 둔다.
- **정리한 코드**: 위젯 스냅숏·라이브 활동 JS 삭제, 공유 확장 대기 큐는 `services/shareQueue.ts`로 분리,
  `utils/{party,partyBack,calendar,routePlan,captureBatch,captureClose,captureRetry,widgetSnapshot,liveActivityPlan}`,
  `services/{nearbyReminder,nearbyReminderNative,smartReminderNative,visitReminderNative,notificationPermission,pendingInvite}` 삭제.
- **권한**: 근처 지오펜스 알림을 걷어 내 iOS/Android 배경 위치(Always)를 끄고, 지도 '내 위치'용 사용 중 권한만 남긴다.
- **남긴 것**: 2주 넘게 안 간 곳 앱 내 카드(기기 알림 없음), 이 주변 저장, 다녀왔어요 도장·사진·메모, 공유 지도·폴더 초대.
- **테스트**: 모바일 642건(삭제 화면 검사 정리 + `simplifiedNav.test.ts` 계약 검사 추가), handoff-config 10, 네이티브 플러그인 24,
  `expo export --platform ios` 통과. 서버·배포·TestFlight/EAS는 건드리지 않았다.
