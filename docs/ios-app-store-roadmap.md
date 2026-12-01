# 핀맵 iOS 앱 출시 로드맵

> 이 문서는 이 저장소의 웹 MVP(`app/main.py`, `/api/*`)를 그대로 백엔드로 쓰면서 iOS 앱을 출시하기 위한 실행 계획이다. API 계약은 `docs/api.md`와 `/openapi.json`이 기준이며, 충돌하면 코드가 우선한다.

## 0. 현재 구현 상태 (2026-12 기준)

| 영역 | 상태 |
|---|---|
| 백엔드 API | 완료 — 추출·CRUD·추천·메타, FastAPI + SQLite, 테스트 35개 통과 |
| 웹 UI | 완료 — 모바일 퍼스트 지도/리스트/추가, `/share` 딥링크 |
| 인증/계정 | **앱 UI 완료(issue #4)** — Apple/Google/게스트 로그인 화면, 키체인 토큰 저장·세션 복원, 앱 내 계정 삭제(App Store 5.1.1(v)). Apple 로그인·삭제 흐름의 실기기 검증은 서명 빌드에서 남음 |
| iOS 앱 | **1차 스캐폴드 완료** — `mobile/` (Expo SDK 58, `expo-share-intent` v9). Share Extension 타깃·App Group·Android 공유 인텐트까지 `expo prebuild` 로 생성 확인. 실기기·TestFlight 검증은 서명 빌드가 필요해 대기 중 |
| Android(갤럭시) | **같은 앱에서 지원** — `applicationId com.seowoo.pinmap`, `text/*` 공유 인텐트. 지도는 Google Maps 키가 없으면 도식 지도로 대체 |
| 배포 | 미착수 — 로컬 `uvicorn`만 검증됨 |

## 1. 목표와 전제

Instagram의 식당·카페 게시물을 iOS 공유 시트에서 핀맵으로 보내고, 장소 초안을 확인한 뒤 내 지도에 저장한다. 저장한 장소는 지도와 목록에서 다시 찾고 분위기별 추천에서 탐색할 수 있다. 첫 출시의 핵심 완료 기준은 실제 iPhone에서 **공유 → 초안 확인 → 지도 저장 → 추천에서 재발견** 흐름을 끝까지 실행하는 것이다.

기존 `app/main.py`의 FastAPI와 SQLite, 정적 웹 UI를 재사용한다. iOS 앱은 추출, 장소 CRUD, 추천, 메타 API의 클라이언트로 추가한다. 출시 범위는 1인 개발, iPhone 우선, 총 4주 작업을 가정한다. App Store 심사 대기와 재심사 기간은 별도로 잡는다.

개인 지도는 사용자별 데이터 격리를 전제로 한다. 현재 API에는 인증과 소유권 검사가 없으므로 첫 주에 이 작업을 최우선으로 넣는다. 공개 백엔드에서는 장소 CRUD와 추천이 인증된 사용자 소유의 장소만 반환하거나 변경하도록 검증해야 한다.

## 2. 아키텍처 선택

| 선택지 | 기존 코드 재사용 | 공유 확장과 배포 | 1인 개발 시 고려 사항 |
|---|---|---|---|
| **Expo/React Native + EAS** | FastAPI와 API 계약을 재사용한다. 정적 웹 UI는 React Native 화면으로 다시 구현한다. | `expo-share-intent` config plugin으로 iOS 확장을 구성한다. EAS 개발 빌드로 실기기에서 검증하고 배포 빌드를 App Store Connect에 제출한다. | 저장 폼과 지도·목록을 모바일에 맞게 만들면서 빌드·서명 작업을 줄일 수 있다. Expo SDK나 플러그인을 올릴 때 확장과 서명을 함께 검증해야 한다. |
| SwiftUI + Xcode Cloud | FastAPI와 API 계약을 재사용한다. iOS 화면은 SwiftUI로 구현한다. | Xcode에서 Share Extension 타깃, App Group, 활성화 조건을 직접 관리한다. Xcode Cloud에서 빌드와 TestFlight 배포를 구성한다. | 공유 시트 동작을 세밀하게 제어할 수 있다. Swift와 iOS 타깃 설정 경험이 있으면 유리하다. |
| Capacitor | 기존 HTML·CSS·vanilla JS를 가장 많이 재사용한다. | iOS 공유 확장과 App Group 전달에는 네이티브 타깃 및 브리지 작업이 필요하다. | 웹 화면을 가장 빨리 옮길 수 있다. 공유 후 복귀, 키보드와 지도 제스처를 실기기에서 검증해야 한다. |

**추천은 Expo/React Native + EAS다.** 첫 주에 Instagram 공유 실기기 검증부터 진행한다. 공유 시트에서 URL을 받아 초안 화면에 표시할 수 있으면 Expo로 진행한다. 플러그인의 확장 수명주기나 전달 동작이 출시 요구를 막으면, 같은 API 계약을 유지한 채 SwiftUI에서 공유 확장을 직접 구현하는 쪽으로 전환한다.

참고: [Expo 개발 빌드](https://docs.expo.dev/develop/development-builds/introduction/) · [EAS Submit](https://docs.expo.dev/submit/introduction/) · [expo-share-intent](https://github.com/achorein/expo-share-intent) · [Xcode Cloud](https://developer.apple.com/xcode-cloud/) · [Capacitor iOS](https://capacitorjs.com/docs/ios)

## 3. iOS 공유 시트 연동

### 공유 확장과 App Group

1. Expo 프로젝트에 `expo-share-intent`와 해당 버전의 필수 의존성을 설치한다. 앱 설정에 config plugin, 고유 iOS 번들 ID, 앱 스킴 `pinmap`을 지정한다. 공유 활성화 유형은 URL 한 개와 일반 텍스트로 제한한다. 플러그인 설정 키 이름은 설치한 버전의 README를 기준으로 맞춘다.
2. 앱과 확장 타깃에 동일한 App Group을 부여한다. 예를 들어 앱 번들 ID가 `com.example.pinmap`이면 `group.com.example.pinmap`을 사용한다. Apple Developer 계정에서 양쪽 App ID의 권한과 프로비저닝을 확인한다. 공유 컨테이너에는 수신한 URL 또는 텍스트와 처리 상태만 저장한다.
3. EAS 개발 빌드를 설치해 확장을 검증한다. Expo Go에서는 커스텀 네이티브 확장을 테스트할 수 없다. 앱 루트에서 플러그인의 수신 훅을 구독하고, 들어온 데이터를 앱 내부 저장 초안 화면으로 넘긴다. 초안으로 옮긴 뒤 수신 상태를 초기화해 재실행 시 같은 항목이 다시 열리지 않게 한다. 앱이 종료된 상태와 이미 실행 중인 상태에서 각각 검증한다.
4. Instagram 게시물 → iOS 시스템 공유 시트 경로를 실기기에서 확인한다. Safari의 URL 공유와 메모 앱의 일반 텍스트 공유도 함께 검증한다. 확장은 데이터 인계만 담당하고, 추출 요청과 사용자 확인은 본 앱에서 실행한다. TestFlight 빌드에서 서명과 App Group 동작을 다시 확인한다.

참고: [expo-share-intent 설치 및 설정](https://github.com/achorein/expo-share-intent) · [Apple App Groups](https://developer.apple.com/documentation/xcode/configuring-app-groups)

### 구현 메모 (`mobile/`, 2026-12)

| 항목 | 실제 값 |
|---|---|
| Expo / 플러그인 | Expo SDK 58(`expo ~58.1.0`, React Native 0.88.1) + `expo-share-intent ~9.0.0` |
| iOS 번들 ID | `com.seowoo.pinmap` |
| Android 패키지 | `com.seowoo.pinmap` |
| 앱 스킴 | `pinmap` (`pinmap://share?url=&text=` 로 웹 `/share` 와 같은 진입점) |
| App Group | `group.com.seowoo.pinmap` (앱·확장 양쪽 entitlements 생성 확인) |
| 확장 타깃 | `PinmapShareExtension` — `NSExtensionActivationSupportsWebURLWithMaxCount: 1`, `…WebPage…: 1`, `…SupportsText: true` (이미지·동영상 비활성) |
| Android 인텐트 | `androidIntentFilters: ["text/*"]` → `ACTION_SEND` 로 URL·캡션 수신 |
| CI | `.github/workflows/ci.yml` 은 백엔드 전용이라 모바일 잡은 아직 없다. `npm run typecheck`·`npm test` 는 로컬에서 통과 |

- 수신 훅(`src/hooks/useShareReceiver.ts`)은 값을 받은 직후 `resetShareIntent()` 로 네이티브 상태를 비우고, React 상태에만 초안을 남긴다(재실행 시 중복 열림 방지).
- 추출은 항상 본 앱에서 `POST /api/places/extract` 로 호출한다. 확장은 데이터 인계만 한다.
- 저장은 `SaveGuard`(초안 키)로 중복을 막고, 네트워크 오류 시 입력값을 유지한다. 서버 멱등 키는 다음 스프린트.

### `/share`와 추출 API 계약

필드명은 이 저장소의 실제 응답(`POST /api/places/extract`)과 같다.

| 구간 | 계약 |
|---|---|
| 공유 진입(웹) | `GET /share?url=<인코딩된 URL>&text=<인코딩된 캡션>` — 웹 UI가 쿼리를 읽어 자동 추출한다. 각 쿼리 값은 개별 인코딩한다. |
| 공유 진입(iOS) | Share Extension이 받은 값을 App Group으로 넘기고, 앱이 같은 화면에서 추출을 호출한다. 딥링크로 열려면 `pinmap://share?url=…&text=…` 같은 커스텀 스킴을 추가한다. |
| 추출 요청 | `POST /api/places/extract` body `{"url": "https://www.instagram.com/p/…/", "text": "성수동 카페 …", "save": false}`. `url`·`text` 중 하나 이상 필요. |
| 추출 응답 | `200` + `draft`, `confidence`, `warnings[]`, `signals.fetched_source`, `needs_review[]`, `seek_text`. `seek_text=true`면 캡션 입력을 요청하는 UI를 띄운다. |
| 오류 | 빈 입력 `400 empty_input`, 스키마 오류 `422 invalid_request`, 없는 장소 `404 not_found`, 한도 초과 `429`, 일시 장애 `5xx`. `Retry-After`가 오면 재시도 안내에 반영한다. |
| 저장 | 사용자가 확인 후 `POST /api/places`. 응답 `id`로 상세를 열고 지도·목록을 갱신한다. 요청 중 버튼 비활성화 + 클라이언트 측 중복 방지 키로 이중 저장을 막는다(서버 멱등 키는 다음 스프린트). |

Instagram에서 URL만 넘어오거나 로그인 벽 때문에 추출이 안 되면(`seek_text=true`), 입력값을 유지한 채 같은 화면에 **캡션 붙여넣기**와 **직접 입력**을 표시한다. 주소·좌표가 없어도 저장은 가능하고, 좌표 없는 장소는 지도 대신 목록과 "위치 미지정" 영역에 노출한다(웹 MVP와 동일한 동작). 네트워크 오류가 나도 입력값을 지우지 않는다.

## 4. 4단계 마일스톤

| 단계 | 기간 | 산출물 | 완료 기준 |
|---|---|---|---|
| 1. 공유 검증 | 1주차 | Expo 개발 빌드, Share Extension, API 계약 고정, 인증·소유권 설계 | 실제 iPhone에서 Instagram URL과 일반 텍스트로 초안 화면이 열린다. 앱 종료·실행 상태 각각 확인. |
| 2. 저장과 추천 | 2주차 | 추출·편집·저장 화면, 캡션 대체 흐름, 지도·목록, 분위기 추천 | 정상 공유/URL만/좌표 누락/추출 실패 후 수동 저장을 모두 검증. 저장한 곳이 지도·목록·추천에서 다시 보인다. |
| 3. 배포와 TestFlight | 3주차 | HTTPS 운영 API, 영구 볼륨, 백업·복구 절차, TestFlight 빌드 | 재배포 후에도 저장 장소가 유지되고 백업으로 복구된다. 다른 사용자의 장소에 접근할 수 없다. |
| 4. App Store 제출 | 4주차 | 개인정보 처리방침, App Privacy 응답, 스크린샷, 심사 메모, 제출 빌드 | 운영 API로 핵심 흐름 재현. 계정이 있다면 앱에서 삭제 시작 가능. 심사 제출 완료. |

## 5. App Store 심사 체크리스트

| 항목 | 제출 전 확인 |
|---|---|
| 개인정보 처리방침 | 공개 HTTPS 정책 URL을 App Store Connect와 앱 설정에 넣는다. 인스타 URL·캡션, 저장 장소, 계정 정보, 로그 중 실제 수집 항목의 목적·보관 기간·삭제 방법을 명시한다. 지오코딩(Nominatim/OSM)으로 전송하는 정보와 문의처도 기재한다. |
| App Privacy | App Store Connect의 개인정보 라벨을 실제 데이터 흐름과 대조한다. URL·캡션·장소·계정 데이터의 수집 여부, 사용자 연결 여부, 목적, 추적 여부를 점검하고 포함 SDK의 수집도 반영한다. `PrivacyInfo.xcprivacy`와 필수 사유 API 선언을 확인한다. |
| 계정 삭제 | 계정 생성을 지원하면 앱 안에서 삭제를 시작할 수 있어야 한다. 재인증·확인 절차와 함께 계정·저장 장소 등 연결 데이터를 삭제한다. |
| 스크린샷 | iPhone 6.9형 세로 1320 × 2868 px를 우선 규격으로 준비한다. 저장 초안, 지도·목록, 분위기 추천의 실제 화면을 쓴다. 제출 직전에 App Store Connect의 필수 슬롯·해상도를 재확인한다. |
| 심사 접근 | 로그인이 필요하면 동작하는 데모 계정 또는 데모 모드를 제공하고 심사 메모에 경로를 적는다. "인스타 공유 → 핀맵 선택 → 저장" 경로와, 붙여넣기만으로 같은 흐름을 검증할 수 있는 예시 캡션을 함께 적는다. 심사 기간 동안 운영 API를 유지한다. |
| 자주 걸리는 사유 | 2.1 완성도(빈 상태·추출 실패·API 장애 처리), 4.2 최소 기능(공유 유입→편집→지도→추천이 실제로 연결), 5.1 개인정보(수집과 라벨 일치, 권한 목적 설명). |

참고: [심사 가이드라인](https://developer.apple.com/app-store/review/guidelines/) · [App Privacy](https://developer.apple.com/app-store/app-privacy-details/) · [Privacy Manifest](https://developer.apple.com/documentation/bundleresources/privacy_manifest_files) · [계정 삭제](https://developer.apple.com/support/offering-account-deletion-in-your-app/) · [스크린샷 규격](https://developer.apple.com/help/app-store-connect/reference/screenshot-specifications/)

## 6. 백엔드 배포·운영

| 영역 | MVP 운영 기준 |
|---|---|
| 호스팅과 SQLite | Fly.io 단일 Machine + 볼륨, DB 경로를 `INSTA_PLACE_DB=/data/pinmap.db`로 지정. Railway도 단일 서비스 + 영구 볼륨으로 동일 구성. 인스턴스를 늘리기 전에 공유 DB로 이전한다. 요금제는 최신 공식 페이지 확인 필요. |
| HTTPS·인증 | 웹/iOS 모두 공개 HTTPS API를 쓴다. 추출 전 사용자 인증(예: Sign in with Apple → 자체 토큰)과 장소 소유권 검사를 넣고, 토큰은 iOS 키체인에 보관한다. |
| 백업 | 매일 `sqlite3 .backup`으로 일관 백업을 만들고 별도 스토리지에 보관한다. 출시 전 복구 리허설을 한다. |
| 요청 제한 | 추출은 사용자당 분당 5회, 비로그인 허용 시 IP당 분당 3회. 초과 시 `429` + `Retry-After`. 본문 크기와 외부 호출 타임아웃을 제한한다. 로그에 캡션·토큰 원문을 남기지 않는다. |
| Nominatim | OSMF 공개 인스턴스는 서버 전체 합계 초당 1회 이하로 제한하고, 식별 가능한 User-Agent를 보내며 결과를 캐시한다. 사용자 화면에 OpenStreetMap 출처를 표시한다. 대량·자동완성 호출은 금지하고, 필요하면 자체 지오코딩으로 교체한다. |

참고: [Fly.io 볼륨](https://fly.io/docs/volumes/) · [Railway 볼륨](https://docs.railway.com/guides/volumes) · [SQLite 백업 API](https://www.sqlite.org/backup.html) · [Nominatim 정책](https://operations.osmfoundation.org/policies/nominatim/)

## 7. 다음 스프린트 백로그

1. **API 계약 고정** — `/openapi.json`을 기준으로 URL만/텍스트만/둘 다/빈 입력 응답을 문서화하고 iOS·웹이 공유한다.
2. **Expo 개발 빌드 구성** — 번들 ID, 스킴 `pinmap`, `expo-share-intent`, Share Extension 타깃, App Group 설정. 실기기 공유 시트에 핀맵이 보이면 완료.
3. **공유 유입 검증** — Instagram·Safari·메모 앱에서 앱 종료/실행 상태로 공유하고, 각각 초안 화면 한 번으로 이어지는지 확인.
4. **초안 편집·저장 구현** — 추출 결과 확인, 캡션 재시도, 직접 입력, 저장. 네트워크 실패 시 입력 유지와 중복 저장 방지 검증.
5. **인증과 데이터 격리** — Sign in with Apple, 장소 소유권, 추출 레이트리밋, 백업/복구. 두 계정 간 접근 차단이 완료 기준.
6. **심사 자료 초안** — 실제 데이터 흐름 기준 개인정보 처리방침과 App Privacy 응답, 계정 삭제 적용 여부 확정, 데모 캡션과 심사 메모 준비.
