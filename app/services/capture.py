"""캡처(스크린샷) 여러 장 → 장소 후보.

Central Save + 피드맵에서 가져온 흐름: 사진첩의 스크린샷을 최대 10장 고르면
장소명·주소 단서를 읽어 후보 카드를 만들고, 한 번에 내 지도에 담는다.

이 컨테이너(CI 포함)에는 OCR 엔진(tesseract)이 없어 **이미지에서 글자를 읽는 단계는 건너뛴다**.
그래도 흐름이 끊기지 않도록:

0. `text_hint`가 없고 `OPENAI_API_KEY`가 있으면 캡처 이미지를 `gpt-6-luna` 비전 입력으로 보내
   화면 속 상호명·동네·카테고리·메뉴를 JSON으로 읽고, 읽은 이름+지역으로 카카오 로컬 검색을
   한 번 더 돌려 실제 좌표(`exact`)까지 맞춘다(키가 없으면 이 단계는 건너뛰다).
1. 사용자가 카드에서 넣은 텍스트(`text_hint`)나 상호명(`name_hint`)이 있으면 그것으로 후보를 만든다.
2. OCR 엔진이 있는 환경(`CAPTURE_OCR=auto|on`, pytesseract + tesseract 실행 파일)에서는 이미지 글자를 읽어 1과 같은 경로로 보낸다.
3. 아무것도 없으면 "글자를 읽지 못했어요" 후보를 주고, 앱의 일괄 확인 카드에서 상호명을 직접 채우게 한다.
   **어느 경우든 업로드한 캡처 원본은 그 장소의 사진으로 함께 저장된다**(왜 저장했는지 바로 보이게).
"""

from __future__ import annotations

import logging
import os
import shutil
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from typing import Any

from . import ai_extractor, ai_summary, extractor, overseas

LOGGER = logging.getLogger(__name__)

CAPTURE_MIN = 1
CAPTURE_MAX = 10
TEXT_HINT_MAX = 2000
# 캡처 여러 장의 비전 읽기는 장당 8초까지 걸린다. 한 장씩 줄 세우면 10장이 80초가 되어
# 앱 요청이 먼저 끊긴다(5차 점검 F2). 동시 호출 수를 제한해 순서를 지키며 나눠 읽는다.
CAPTURE_MAX_WORKERS = 5

OCR_UNAVAILABLE_HINT = (
    "이 환경에서는 캡처의 글자를 읽지 못했어요. 카드에서 상호명을 넣으면 사진과 함께 저장돼요."
)
# 오늘 무료 AI 횟수를 다 써서 이 캡처만 AI로 읽지 못했다(붙인 글자·상호명만으로 카드를 만들었다).
AI_LIMIT_HINT = (
    "오늘 무료 AI 읽기 횟수를 다 써서 이 캡처는 AI로 읽지 못했어요. 상호명을 넣으면 사진과 함께 저장돼요."
)
# 전체 합산 하루 AI 원가 회로 차단기가 켜져 이 캡처를 AI로 읽지 못했다.
AI_GLOBAL_LIMIT_HINT = (
    "지금은 AI 읽기가 잠시 멈춰 이 캡처는 AI로 읽지 못했어요. 상호명을 넣으면 사진과 함께 저장돼요."
)
# 앱이 한도 시트(AiQuotaSheet)를 띄우는 개인 한도 코드와, 서버 전체 회로 차단기 코드.
AI_LIMIT_CODES = ("ai_daily_limit_reached", "ai_global_limit_reached")
# 12차 B(10차 B): 이미지에 적힌 주소와 지도 검색 주소가 달라, 검색 주소를 후보로만 두었다.
ADDRESS_CANDIDATE_HINT = "지도에서 찾은 주소가 사진에 적힌 주소와 달라요. 맞는 쪽을 골라 주세요."


def is_ai_limit_error(exc: BaseException) -> bool:
    """AI 일일 한도(`ai_daily_limit_reached`) 또는 전체 회로 차단기(`ai_global_limit_reached`) 오류인지.

    `billing` 오류를 직접 import 하지 않고 속성으로 판별한다(서비스 사이 결합을
    줄이고, 테스트가 같은 모양의 오류를 흉내 내도 그대로 동작하게).
    """
    return getattr(exc, "status_code", None) == 429 and getattr(exc, "code", None) in AI_LIMIT_CODES


def ai_limit_payload(exc: BaseException) -> dict[str, Any]:
    """한도 오류를 앱이 읽을 수 있는 값으로 바꾼다(`code`·`message` + 남은 횟수·리셋 시각)."""
    payload: dict[str, Any] = {
        "code": getattr(exc, "code", None) or "ai_daily_limit_reached",
        "message": getattr(exc, "message", None) or "",
    }
    extra = getattr(exc, "extra", None)
    if isinstance(extra, dict):
        payload.update({key: value for key, value in extra.items() if value is not None})
    return payload


class CaptureBatchItems(list):
    """캡처 여러 장의 결과(입력 순서). list라 기존 코드가 그대로 쓸 수 있다.

    `ai_limit`이 있으면 이번 배치에서 AI 한도에 막혀 일부 캡처를 AI로 읽지 못한 것이다
    (AI 없이 만들 수 있는 카드는 그대로 돌려준다).
    """

    ai_limit: dict[str, Any] | None = None


def _ocr_allowed() -> bool:
    """`CAPTURE_OCR` 기본값은 auto. `off`면 절대 시도하지 않는다(테스트·CI)."""
    return (os.environ.get("CAPTURE_OCR") or "auto").strip().lower() not in ("off", "0", "false", "no")


def ocr_engine() -> str | None:
    """쓸 수 있는 OCR 엔진 이름. 없으면 `None`(규칙 기반 폴백)."""
    if not _ocr_allowed():
        return None
    if not shutil.which("tesseract"):
        return None
    try:  # pragma: no cover - 이 컨테이너에는 엔진이 없어 실행되지 않는다.
        import pytesseract  # noqa: F401
    except ModuleNotFoundError:
        return None
    return "tesseract"


def read_text(raw: bytes, engine: str | None = None) -> str | None:
    """이미지 → 글자. 엔진이 없거나 실패하면 `None`(예외를 밖으로 내지 않는다)."""
    engine = engine or ocr_engine()
    if engine != "tesseract" or not raw:
        return None
    try:  # pragma: no cover - CI에는 OCR 엔진이 없다.
        import io

        import pytesseract
        from PIL import Image

        text = pytesseract.image_to_string(Image.open(io.BytesIO(raw)), lang="kor+eng")
        return " ".join((text or "").split()) or None
    except Exception:
        return None


def _draft_from_text(
    text: str | None,
    name_hint: str | None,
    *,
    allow_network: bool | None = None,
    allow_ai: bool | None = None,
    before_ai: Callable[[], None] | None = None,
) -> dict[str, Any]:
    """텍스트·상호명으로 장소 초안을 만든다(링크 추출기와 같은 규칙)."""
    text = (text or "").strip()
    hint = (name_hint or "").strip()
    body = "\n".join(part for part in (hint, text) if part)
    if body:
        result = extractor.extract_place(text=body, allow_network=allow_network, allow_ai=allow_ai, before_ai=before_ai)
        draft = result["draft"]
        # 캡처에는 링크가 없다. 출처는 '캡처'로만 표시한다.
        draft["source_url"] = None
        draft["source_platform"] = None
        draft["source_label"] = "캡처"
        return {**result, "draft": draft, "source": "text"}
    # 단서가 없으면 빈 초안: 이름 칸을 비워 두고 앱이 채우게 한다.
    return {
        "draft": {
            "name": None,
            "region": None,
            "address": None,
            "category": "기타",
            "category_detail": None,
            "menus": [],
            "summary": None,
            "ai_summary": None,
            "tags": [],
            "lat": None,
            "lng": None,
            "coord_accuracy": None,
            "station": None,
            "price_range": None,
            "source_url": None,
            "source_text": None,
            "source_platform": None,
            "source_label": "캡처",
            "provider_place_id": None,
            "canonical_place_key": None,
        },
        "confidence": 0.0,
        "candidates": [],
        "warnings": [OCR_UNAVAILABLE_HINT],
        "needs_review": ["name", "region", "address", "coords"],
        "source": "none",
    }


def extract_capture_batch(
    captures: Iterable[dict[str, Any]],
    *,
    engine: str | None = None,
    before_ai: Callable[[], None] | None = None,
    max_workers: int | None = None,
    usage: Any = None,
) -> CaptureBatchItems:
    """캡처 여러 장을 병렬로 읽는다(입력 순서 유지).

    `captures`의 각 항목: `{"index", "raw", "mime", "text_hint", "name_hint"}`.
    한 장이 오류로 끝나도 예외 대신 그 카드만 빈 후보가 되도록 `extract_capture`가 맡는다.

    **AI 일일 한도는 카드로 덮지 않는다.** 한도에 막힌 캡처가 있으면 그 캡처만 AI 없이
    (붙인 글자·상호명만으로) 다시 읽어 카드를 채우고, 결과 목록의 `ai_limit`에 한도 신호를
    담아 돌려준다. 앱은 이 신호로 기존 `AiQuotaSheet`(광고 보고 +5회 / 광고 제거)를 띄운다.
    AI가 필요 없는 캡처는 한도와 상관없이 그대로 읽힌다.

    `usage`(ai_usage.UsageCollector)를 넘기면 병렬로 도는 각 캡처 스레드의 OpenAI 호출을
    그 수집기에 모은다(3차 C). 컨텍스트는 스레드로 자동 전파되지 않아 워커마다 켠다.
    """
    jobs = list(captures)
    if not jobs:
        return CaptureBatchItems()
    workers = max(1, min(len(jobs), max_workers or CAPTURE_MAX_WORKERS))

    def read(job: dict[str, Any]) -> dict[str, Any] | BaseException:
        with (usage.activate() if usage is not None else nullcontext()):
            try:
                return _extract_one(job, engine, before_ai)
            except Exception as exc:  # 한도만 따로 걷어 낸다(나머지 오류는 _extract_one이 카드로 바꾼다).
                if is_ai_limit_error(exc):
                    return exc
                raise

    def read_without_ai(job: dict[str, Any]) -> dict[str, Any]:
        with (usage.activate() if usage is not None else nullcontext()):
            return _extract_one(job, engine, None, allow_ai=False)

    with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="pinmap-capture") as pool:
        outcomes = list(pool.map(read, jobs))

    blocked = [position for position, outcome in enumerate(outcomes) if isinstance(outcome, BaseException)]
    ai_limit: dict[str, Any] | None = None
    if blocked:
        first = outcomes[blocked[0]]
        ai_limit = ai_limit_payload(first) if isinstance(first, BaseException) else None
        limit_hint = AI_GLOBAL_LIMIT_HINT if (ai_limit or {}).get("code") == "ai_global_limit_reached" else AI_LIMIT_HINT
        # 한도에 막힌 캡처도 AI 없이 만들 수 있는 만큼은 카드로 돌려준다(부분 성공).
        retry_jobs = [jobs[position] for position in blocked]
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="pinmap-capture") as pool:
            retried = list(pool.map(read_without_ai, retry_jobs))
        for position, item in zip(blocked, retried, strict=True):
            item["ai_limited"] = True
            warnings = list(item.get("warnings") or [])
            if limit_hint not in warnings:
                warnings.append(limit_hint)
            item["warnings"] = warnings
            outcomes[position] = item

    items = CaptureBatchItems(outcomes)
    items.ai_limit = ai_limit
    return items


def _extract_one(
    job: dict[str, Any],
    engine: str | None,
    before_ai: Callable[[], None] | None,
    *,
    allow_ai: bool = True,
) -> dict[str, Any]:
    try:
        return extract_capture(
            job["index"],
            job["raw"],
            text_hint=job.get("text_hint"),
            name_hint=job.get("name_hint"),
            engine=engine,
            mime=job.get("mime"),
            before_ai=before_ai,
            allow_ai=allow_ai,
        )
    except Exception as exc:
        # AI 한도는 카드로 덮지 않는다(앱이 광고·광고 제거 시트를 띄울 수 있게 배치까지 올린다).
        if is_ai_limit_error(exc):
            raise
        # 한 장이 실패해도 나머지 캡처는 그대로 카드가 된다(부분 성공).
        LOGGER.exception("capture extraction failed")
        empty = _draft_from_text(None, None)
        return {
            "index": job["index"],
            "draft": empty["draft"],
            "candidates": empty["candidates"],
            "confidence": empty["confidence"],
            "warnings": empty["warnings"],
            "needs_review": empty["needs_review"],
            "text_read": None,
            "text_source": "none",
            "has_name": False,
        }


def extract_capture(
    index: int,
    raw: bytes,
    *,
    text_hint: str | None = None,
    name_hint: str | None = None,
    engine: str | None = None,
    mime: str | None = None,
    allow_network: bool | None = None,
    allow_ai: bool = True,
    before_ai: Callable[[], None] | None = None,
) -> dict[str, Any]:
    """캡처 한 장 → 후보 카드. `index`는 고른 순서(0부터).

    `allow_ai=False`면 OpenAI(비전·보완)를 부르지 않고 붙인 글자·상호명·OCR만으로 만든다
    (AI 일일 한도에 막힌 캡처를 카드로 살려 낼 때).
    """
    # 줄바꿈은 남긴다(📍 마커 줄과 주소 줄이 한 줄로 붙으면 이름·주소를 함께 잡는다).
    hint_text = "\n".join(line.strip() for line in (text_hint or "").splitlines() if line.strip())
    hint_text = hint_text[:TEXT_HINT_MAX] or None
    read = None
    source = "none"
    vision_fields: dict[str, Any] | None = None
    if hint_text:
        source = "text_hint"
    else:
        # `text_hint`가 없으면 비전으로 화면 글자를 읽는다(키·네트워크가 있을 때만).
        if allow_ai and ai_extractor.available(allow_network):
            if before_ai is not None:
                before_ai()
            vision_fields = ai_extractor.extract_fields_from_image(
                raw, mime or "image/jpeg", tag_vocab=extractor.TAG_VOCAB
            )
            if vision_fields:
                hint_text, source = ai_extractor.fields_to_text(vision_fields) or None, "vision"
        if not vision_fields:
            read = read_text(raw, engine)
            if read:
                hint_text, source = read, "ocr"

    # 비전이 이미 읽었으면 extractor가 AI를 또 부르지 않게 한다(비용 0).
    built = _draft_from_text(
        hint_text,
        name_hint,
        allow_network=allow_network,
        allow_ai=allow_ai and vision_fields is None,
        before_ai=before_ai,
    )
    draft = built["draft"]
    if vision_fields:
        matched = ai_extractor.match_place(vision_fields.get("name"), vision_fields.get("region"))
        ai_extractor.merge_into_draft(draft, vision_fields, matched=matched, tag_vocab=extractor.TAG_VOCAB)
        if not vision_fields.get("name"):
            # 동네·메뉴만 읽었으면 상호명은 앱에서 채우게 비워 둔다.
            draft["name"] = None
    # 해외 오배치 안전장치(3차 A): 비전이 읽은 이름·지역으로 지도 검색을 한 뒤에도
    # 해외 신호 + 국내 좌표 조합이면 좌표를 확정하지 않는다.
    overseas_signal = overseas.guard_draft(draft, hint_text, name_hint)
    name = draft.get("name")
    needs_review = list(built.get("needs_review") or [])
    warnings = list(built.get("warnings") or [])

    if name and name != "이름 미확인":
        draft["ai_summary"] = draft.get("ai_summary") or ai_summary.build_ai_summary(
            hint_text,
            name=name,
            region=draft.get("region"),
            category=draft.get("category"),
            menus=draft.get("menus"),
            summary=draft.get("summary"),
        )
        # 비전·검색이 이미 채운 필드는 검토 목록에서 뺀다.
        filled = {
            "name": bool(name),
            "region": bool(draft.get("region")),
            "address": bool(draft.get("address")),
            "menus": bool(draft.get("menus")),
            "coords": draft.get("coord_accuracy") == "exact",
        }
        needs_review = [key for key in needs_review if not filled.get(key)]
    else:
        # 이름을 못 읽었으면 초안을 비우고 앱에서 채우게 한다.
        draft["name"] = None
        needs_review = ["name", "region", "address", "coords"]
        if OCR_UNAVAILABLE_HINT not in warnings:
            warnings = [OCR_UNAVAILABLE_HINT]

    if overseas_signal:
        if "coords" not in needs_review:
            needs_review = [*needs_review, "coords"]
        if overseas.OVERSEAS_COORD_WARNING not in warnings:
            warnings = [*warnings, overseas.OVERSEAS_COORD_WARNING]
    # 12차 B: 지도 검색 주소가 사진 주소와 달라 후보로만 남긴 경우에는, 주소가 채워져 있어도
    # '확인 필요'로 내린다(위 `filled` 필터가 지워 버리면 사용자는 다른 지점 주소를 그대로 저장하게 된다).
    if draft.get("address_candidate") or draft.get("address_source") == "search":
        if "address" not in needs_review:
            needs_review = [*needs_review, "address"]
        if draft.get("address_candidate") and ADDRESS_CANDIDATE_HINT not in warnings:
            warnings = [*warnings, ADDRESS_CANDIDATE_HINT]
    return {
        "index": index,
        "draft": draft,
        "candidates": built.get("candidates") or [],
        "confidence": built.get("confidence") or 0.0,
        "needs_review": needs_review,
        "warnings": warnings,
        "text_read": hint_text,
        "text_source": source,
        "has_name": bool(draft.get("name")),
        "address_source": draft.get("address_source"),
        "address_candidate": draft.get("address_candidate"),
    }
