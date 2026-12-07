# 2026-12-08 인수인계 (UI·오류 전수 점검 24건)

서우 님 요청("유아이랑 오류가 엄청 많은거같아 50개 오류 뽑아서 검토하고 수정해")으로
`handoff/pickle-20261205`(e355d20)를 점검·수정했다. 근거가 확인된 24건을 고쳤다.

- **빌드/설정**: 삭제된 `partyBack.test.ts` 참조 제거(`npm test` exit 1 이던 것),
  iOS 영어 권한 문구 4개(Always·Face ID·Full Accuracy·Motion) 삭제, Android `ACCESS_BACKGROUND_LOCATION` 제거.
- **단순화 후유증**: 죽은 '이 사람 지도 따라가기'와 '둘러보기' 안내 삭제(서버 API 유지),
  '저장 탭'→'폴더' 탭 문구, `viewState` 탭 타입 home/saved, 위젯 `pinmap://add`·`pinmap://p` 처리 복원,
  뺀 파티·추천 초대 링크는 한 줄 안내.
- **기능**: 공유 링크 `includeVisits` 스테일 클로저, 계정 통계 무한 스피너(+다시 불러오기),
  스낵바가 하단 탭 바를 덮던 것, 여러 건 삭제 되돌리기(Map), 다중 선택 잔존·마지막 줄 가림,
  지도 중심 검색 기준, 폴더 만들기 취소·링크 붙여넣기, 0곳 태그 칩, 검색 연타, 지도 컨트롤 여백.
- **UI**: 44px 미만 터치 8곳, '광고 영역' 자리표시자, 폴더 없음 CTA, 폴더 보드 공유 입구, 밝기 줄 중복.
- **테스트**: 모바일 649건(회귀 8건 추가), handoff-config 12(권한 계약 3건), 네이티브 24, `expo export ios` 통과.
  운영 배포·TestFlight/EAS 없음. 상세 목록·제외 이유: 워크스페이스 `drafts/ttangkong-50-bugs-2026-12-08.md`.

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
