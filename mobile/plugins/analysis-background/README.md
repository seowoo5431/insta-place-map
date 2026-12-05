# Android 장소 찾기 백그라운드 처리

## 연결과 빌드
Expo 설정에 ./plugins/analysis-background/withAnalysisBackground.cjs를 추가하고 같은 앱을 다시 빌드해야 합니다. 기존 APK에서 JS만 갱신하면 네이티브 서비스가 생기지 않습니다. 설치된 RN 0.88.1/Expo 58.1.0 API를 기준으로 작성했으며 새 라이브러리는 추가하지 않았습니다. Android 패키지는 Expo 설정에서 읽습니다. Kotlin/Java의 표준 PackageList 형태를 지원하며, 지원하지 않는 형태는 명시적으로 실패합니다.

## JS 연결 계약
NativeModules.AnalysisBackground의 API입니다.
- setContext(ownerKey, visibleLocalId, foreground): 로그인 사용자·화면·앱 표시 상태를 갱신합니다. 로그아웃 때 ownerKey를 null로 전달합니다.
- trackJob({ownerKey,localId,remoteId,apiBaseUrl,accessToken,url,text,minAttempts}): 화면이 RESUMED이고 전경인 동안만 서비스를 시작합니다. true는 요청 수락이지 분석 완료가 아닙니다. 기존 서비스 종료 경합 중 false면 다음 전경 동기화에서 다시 시도합니다.
- cancelJob(localId): 네이티브 조회와 메모리 토큰을 정리합니다. 서버 취소는 기존 JS API가 따로 수행합니다.
- deliverResult({ownerKey,localId,remoteId,attempts,status,title,body): JS와 네이티브 작업자가 공유하는 단일 알림 예약입니다. 상태는 succeeded/needs_caption/failed/canceled/auto_saved입니다. 사용자가 앱에서 같은 결과를 보고 있으면 기기 알림을 띄우지 않습니다. 수동 저장은 결과 알림 대상에서 제외합니다. false(중복·권한 없음)를 다른 발신 경로로 우회하지 않습니다. 저장·예약 실패는 일반화한 E_ANALYSIS_RESULT로 거절되어 재시도할 수 있습니다.

## 처리 범위와 개인정보
- dataSync 전경 서비스가 서버의 접수·조회 API만 사용합니다. 장소 저장 API는 호출하지 않습니다. 최초에는 idempotency_key로 기존 접수를 찾고 최소 3초 뒤에만 대체 접수를 시도합니다.
- bearer 토큰은 프로세스 RAM에만 유지하며 인텐트·로그·설정 파일에 넣지 않습니다. 소유자가 바뀌거나 401/403이면 연결과 작업을 정리합니다.
- 소유자 epoch, localId 세대와 tombstone으로 취소 뒤 늦은 시작·HTTP 응답·알림이 작업을 되살리지 못하게 합니다. 이미 서버가 수락한 POST 자체를 로컬 취소가 되돌리지는 못합니다.
- 알림 예약은 SHA-256(사용자,서버 작업,회차,정규화 상태) 키와 시각만 저장합니다. 최근 256개 기록이며 그보다 오래된 기록까지 영구 중복 방지를 보장하지 않습니다. 입력·토큰·장소·제목·본문은 이 저장소에 남기지 않습니다.
- 계정 전환 시 analysis: 태그인 이 기능의 결과 알림만 제거합니다. 다른 알림과 근처 알림을 일괄 삭제하지 않습니다. 결과 채널은 기존 place-analysis-results를 재사용하여 사용자 설정을 유지합니다.
- Android 결과 알림은 앱을 열고 작업 ID를 전달합니다. 앱은 로그인 복원 뒤 해당 결과를 조회해 엽니다. 기존 딥링크도 계속 지원합니다. 권한 창은 사용자가 직접 처리합니다.
- 다른 앱에서 텍스트 링크를 받은 경우, 로컬 접수를 완료하고 서버 작업 또는 백그라운드 서비스가 수락한 뒤 이전 앱으로 돌아갑니다. Android 공유 대상 화면이 잠시 보일 수 있습니다. 지난 공유 기록이나 일반 앱 실행에는 적용하지 않습니다.

## 종료·재시도 한계
- exported=false, 동일 앱 프로세스, START_NOT_STICKY, stopWithTask=false입니다. Activity 파괴만으로 서비스를 중지하지 않아 최근 앱 닫기 동안 계속할 수 있지만, OS 정책과 강제 중지는 존중합니다.
- 한 실행창은 최대 10분, 동시에 최대 16개입니다. 네트워크 연속 실패는 최대 8회이며 지연을 늘립니다. 연결·읽기 8초, 응답 총 20초/2MB 한도입니다. CPU 웨이크락이 없어 Doze·제조사·프로세스 정책이 조회를 늦출 수 있습니다.
- minAttempts보다 오래된 최종 결과는 소비하지 않습니다. JS 재시도가 서버에 도달하지 않으면 정해진 시간 내 종료될 수 있으며 재시도 API를 임의로 중복 호출하지 않습니다.
- 강제 중지·전체 프로세스 종료 뒤 즉시 알림, 부팅 자동 재시작, 원격 FCM 푸시는 보장하지 않습니다. 서버 결과는 앱을 다시 열어 확인합니다.

## 확인한 범위
플러그인 문법 검사와 오프라인 테스트 9/9를 통과했습니다. 앱 ID와 namespace가 다른 경우에도 실제 launcher component로 알림을 여는 연결을 확인합니다. 이 항목은 소스 회귀 검사이며 실제 알림 탭 시험을 대신하지 않습니다. 실제 dangerous mod를 격리된 시험 폴더에서 두 번 실행해 동적 패키지 생성·manifest·등록 멱등성을 확인했습니다. 일부는 정적 소스 구조 검사이며 실제 Android 동작 시험이 아닙니다. 이번 로컬 검토에서는 Kotlin/C++ 컴파일과 x86_64 개발 APK 전체 빌드, APK 서명 유효성 및 서비스·필수 권한 선언까지 확인했습니다. 기존 설치 앱과 서명이 달라 덮어쓰기는 하지 않았으며, 새 APK 설치와 실제 알림·딥링크·종료 동작은 아직 미검증입니다.
