# iOS 공유 즉시 자동 저장 (2026-12-19)

인스타 등에서 땅콩으로 링크를 공유하면 예전에는 서버 푸시가 "확인해 주세요"로 가고,
사용자가 알림을 눌러 저장 화면에 들어가 **저장 버튼**을 눌러야 핀이 생겼다(7차 "iOS 공유는
항상 수동 저장" + 12차 S3 게이트 기본 꺼짐). 이제 **확실한 단일 장소**는 공유 직후 서버가
바로 저장하고, 알림은 "○○을 담았어요"로 가서 누르면 그 장소를 연다. 불확실한 건만
기존 확인 화면으로 간다.

## 동작

| 공유 결과 | 자동 저장 | 푸시 알림 | 누르면 |
| --- | --- | --- | --- |
| 확실한 단일 장소 (`_strict_auto_save_place` 통과, `auto_save=created`) | 바로 새 핀(고른 폴더에 담김) | `○○을 담았어요` — "잘못 담았으면 알림을 눌러 되돌릴 수 있어요." | 저장한 장소(지도 핀, 좌표 없으면 상세) |
| 이미 내 지도에 있는 가게 (`auto_save=existing`) | 새 핀 없음 | `이미 담은 장소예요` | `?check=1` → 확인 화면 "이미 담은 장소예요" |
| 이미 저장한 링크 재공유(같은 `input_key` 재사용) | 새 작업·새 핀 없음(1건 유지) | `이미 담은 장소예요` | `?check=1` → 확인 화면 |
| 확인 필요·다중 후보·여러 곳·비장소·해외·좌표 불확실·실패 | 하지 않음 | `확인해 주세요` | 기존 확인 화면(캡션 입력·직접 검색·재시도) |

## 서버 변경

- `app/models.py` `PlaceAnalysisJobCreate.source = "ios_share" | None` — 앱이 공유 대기 큐를
  다시 보낼 때(`POST /api/place-analysis-jobs`)도 같은 자동 저장 규칙을 타게 한다.
- `app/services/place_analysis_jobs.py`
  - `place_analysis_jobs.ios_share` 컬럼으로 공유 작업을 표시. 작업 워커는 `ios_share`이면
    `PINMAP_AUTO_SAVE_ENABLED` 여부와 관계없이 **엄격한 자동 저장 게이트**
    `_strict_auto_save_place`를 쓴다(수동 저장 `manual_save`보다 우선).
  - 엄격한 게이트에 `signals.auto_save_match` 필수 조건을 추가했다(지도에서 확정된 장소만).
  - 같은 링크 재공유는 기존처럼 `create`가 한 작업을 재사용한다(중복 작업·핀 0). 재시도
    (`retry`)도 `ios_share`를 잃지 않는다. 예전 앱이 대기 큐를 `manual_save=true`로 다시
    보내도 이미 있는 공유 작업은 자동 저장이 막히지 않는다.
- `app/main.py` `/api/place-analysis-jobs/ios-share`: `manual_save=True` 고정을 없애고
  `ios_share=True`로 접수. 같은 링크를 다시 공유하면 이미 저장된 경우에만 푸시 예약에
  `duplicate`를 붙인다.
- `app/services/analysis_push.py`: 저장 완료 알림은 그대로. 중복(`auto_save=existing` 또는
  `duplicate` 예약)은 `이미 담은 장소예요` + `pinmap://analysis/<job>?check=1`.
- DB: `place_analysis_jobs.ios_share`, `analysis_push_deliveries.duplicate` 컬럼 추가
  (`app/db.py` 자동 마이그레이션 + `docs/migrations/021_ios_share_auto_save.sql`).

## 앱 변경 (`handoff/pickle-20261205` 기반)

- `App.tsx` 공유 대기 큐 재전송: `manual_save: true`를 빼고 `source: 'ios_share'`로 보낸다.
- `src/hooks/useShareReceiver.ts`: 저장 완료 알림의 딥링크는 지도/상세로 가고, 중복
  (`auto_save=existing` 또는 `?check=1`)은 확인 화면으로 연다(문구 "이미 담은 장소예요").
- `src/services/analysisQueue.ts` `parseAnalysisReviewCheck(url)` — `?check=1` 판별.

## 검증

서버: `GEOCODE_PROVIDER=offline python3 -m pytest -q` 전체 통과(1396 passed, 22 skipped),
`python3 -m ruff check app tests` 0건. 새 회귀 테스트
`tests/test_ios_share_auto_save.py`(확실한 단일 자동 저장·폴더, 불확실 확인 필요, 다중 후보·캡션 필요·대략 좌표·주소 여러 개·주소 후보·비장소·여러 곳 파라미터, 중복 가게,
같은 링크 재공유 1건, 앱 재전송, 실패 시 입력 유지·재시도, **#38형 원거리 오인식 미저장**,
해외 불확실 미저장, 지도 미확정 미저장, in-app 수동 저장 유지).

앱: `npm run check`(tsc + 1087 tests) 통과.
