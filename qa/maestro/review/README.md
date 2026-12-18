# 땅콩 Review Android Maestro pilot

production package `com.seowoo.pinmap`은 대상이 아니다. 두 flow 모두 별도 `com.seowoo.pinmap.review`를 사용하며 앱 데이터나 DB를 초기화하지 않는다. 기존 Review 빌드는 [Windows 인계](https://github.com/seowoo5431/insta-place-map/blob/handoff/codex-windows-20261203/docs/handoff/WINDOWS-CODEX-20261203.md)의 별도 개발 스냅샷이다. 구버전에서 라벨이 다를 수 있으므로 최신 체크아웃에서 같은 별도 appId/로컬 API 구성을 확인한다. 기본 EAS development 설정은 변경하지 않는다.

## 1. 연결과 진입만 확인 (쓰기 없음)
Android 에뮬레이터에서 Review 앱/Expo 프로젝트를 먼저 열고, 격리된 게스트 세션에서 안내를 끝낸다. 개인 계정과 운영 서버로 테스트하지 않는다. 실제 appId를 확인한 뒤:
```sh
adb -s <review-emulator-id> shell pm path com.seowoo.pinmap.review
maestro --device <review-emulator-id> test qa/maestro/review/intake-smoke.yaml
```

## 2. 저장 검증은 합성 데이터와 로컬 API가 준비된 때에만
**Preview·TestFlight로 실행 금지.** 현재 `mobile/eas.json`의 development/preview/production 기본 API는 운영이고, `mobile/src/config.ts`는 `__DEV__`가 false일 때 빈 API 또는 loopback 설정을 운영 서버로 되돌린다. `review` appId만으로 격리가 증명되지 않는다. Android 개발 번들(`__DEV__` true)의 **실제** API 요청을 로컬 서버 로그에서 확인하고, 테스트 장치에서 운영 호스트로 나가지 못하도록 제한한 뒤에만 아래 쓰기 플래그를 준다. 플래그는 설정을 고치는 기능이 아니다.

새 QA 게스트와 개인 데이터가 없는 전용 DB를 사용한다. Review 빌드의 유효 API 주소가 loopback/승인된 격리 서버인지 빌드 설정에서 확인하고, 자동 저장 해제·외부 API/과금 미사용과 임시 DB를 먼저 확인한다. 외부 인스타/실제 상호는 쓰지 않는다. 더미 링크에 대해 정확한 주소·좌표가 있는 서로 고유한 QA 장소를 반환하는 **격리 서버 테스트 픽스처가 별도로 필요**하다. 현재 파일에는 서버 픽스처와 앱 빌드를 포함하지 않는다. 이전에 저장하지 않은 이름/주소를 사용한다. 장치와 디버그 서버가 준비되지 않으면 2번은 실행하지 않는다.
```sh
maestro --device <review-emulator-id> test \
  -e QA_WRITE_LOCAL=isolated-review-only \
  -e QA_FIXTURE_URL=https://example.invalid/review-smoke-unique \
  -e QA_PLACE='QA Review Place 01' -e QA_ADDRESS='QA Review Address 01' \
  qa/maestro/review/save-reopen.yaml
```

이 flow는 검토 화면·수동 저장·재실행 후 재검색의 초안이다. UI가 열려도 정답 지점·핀 좌표·저장 건수는 독립 근거로 검증한다. 이 테스트가 인스타그램 OS 공유 시트, 네트워크 장애 복구, 중복 저장 방지, 폰 실측이나 38건 정확도 통과를 대신하지 않는다. 한 번 저장되는지까지 증명하려면 격리 DB/게스트의 전후 수량을 별도 대조한다. 정식 앱·운영 API로 우회하지 않는다. Maestro/Android를 사용한 실제 실행 전까지 결과는 미실행이다.
