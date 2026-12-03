# 인계 검증 결과

확인일: 2026-12-03 KST. 대상: 이 인계 브랜치용 프로젝트 작업본. 아래 소스 검사와 과거 APK 실측은 별개다.

## 이번 실행

- `cd mobile; npm run check`: TypeScript 성공 + 모바일 **462/462**, 실패 0.
- `node --test --test-reporter=tap plugins/analysis-background/plugin.test.cjs`: **9/9**, 실패 0.
- `node --test --test-reporter=tap plugins/handoff-config.test.cjs`: **7/7**, 실패 0.
- `GEOCODE_PROVIDER=offline` 및 외부 AI/검색 키를 비운 환경에서 `.venv/Scripts/python.exe -m pytest -q`: **486 passed**, 101.70초.
- 새 인계 구성 테스트 RED: 기존 설정에서 4 pass / 3 fail. 리뷰 설치 ID 분리, 리뷰 OTA 차단, 하드코딩 로그인 식별값 제거 누락을 재현. 그 뒤 GREEN 7/7. 기존 실행 소스를 변경하지 않고 별도 작업본에서 적용했다.
- Windows 시작 스크립트 2개 PowerShell AST 구문 오류 0. 각각 `-CheckOnly` 성공. 새 서명 설정 생성·adb 설정·서버/Metro 실행은 하지 않는 경로다.
- 실제 비밀 파일 제외, 알려진 키 패턴·이전 하드코딩 식별값 검사. GitHub 업로드 전 최종 파일 집합을 다시 검사한다. 일반 패턴 검사는 수학적 완전성 보장이 아니다.
- API 주소, 지도 설정의 JS/네이티브 동시 전달, 일반 앱 설정 보존, 리뷰 OTA 차단을 인계 구성 테스트로 확인했다.

## 과거 설치 APK에서 직접 관찰한 범위

Home 백그라운드 서비스 유지 → 서버 작업 완료 → 결과 알림 1개/자동 저장 0 → 알림 탭 결과 복귀 → 직접 저장 1 → 도식 지도 핀. 강제 종료 후 명시 개발 프로젝트 재실행 및 같은 공유 재전달에서도 작업·분석 시도·소유 장소 각 1개 유지. 캐릭터 배치와 움직임 토글도 확인했다.

이 결과는 **기존 debug APK + 원래 Metro/API**에 대한 제한된 로컬 시험이다. 새 인계 프로필 APK를 빌드·설치한 결과가 아니며, 모든 SNS·기기·OS·백그라운드 종료 상황의 통과가 아니다. 에뮬레이터/ADB 자동화 연결은 간헐적으로 타임아웃을 보였다.

## 하지 않은 것

Google 지도 키 발급/설정, 결제 계정 변경, 실제 지도 타일 시험, 새 APK 빌드/설치, EAS 실행, 원격 FCM, 운영 배포, main 병합, 기존 PR #50 갱신, 데이터/앱 삭제, 신규 유료 API 활성화.

구체적인 위치·실행 명령·환경변수와 다음 작업은 `../WINDOWS-CODEX-20261203.md` 참고.
