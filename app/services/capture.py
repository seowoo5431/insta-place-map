"""캡처(스크린샷) 여러 장 → 장소 후보.

Central Save + 피드맵에서 가져온 흐름: 사진첩의 스크린샷을 최대 10장 고르면
장소명·주소 단서를 읽어 후보 카드를 만들고, 한 번에 내 지도에 담는다.

이 컨테이너(CI 포함)에는 OCR 엔진(tesseract)이 없어 **이미지에서 글자를 읽는 단계는 건너뛴다**.
그래도 흐름이 끊기지 않도록:

1. 사용자가 카드에서 넣은 텍스트(`text_hint`)나 상호명(`name_hint`)이 있으면 그것으로 후보를 만든다.
2. OCR 엔진이 있는 환경(`CAPTURE_OCR=auto|on`, pytesseract + tesseract 실행 파일)에서는 이미지 글자를 읽어 1과 같은 경로로 보낸다.
3. 아무것도 없으면 "글자를 읽지 못했어요" 후보를 주고, 앱의 일괄 확인 카드에서 상호명을 직접 채우게 한다.
   **어느 경우든 업로드한 캡처 원본은 그 장소의 사진으로 함께 저장된다**(왜 저장했는지 바로 보이게).
"""

from __future__ import annotations

import os
import shutil
from typing import Any

from . import ai_summary, extractor

CAPTURE_MIN = 1
CAPTURE_MAX = 10
TEXT_HINT_MAX = 2000

OCR_UNAVAILABLE_HINT = (
    "이 환경에서는 캡처의 글자를 읽지 못했어요. 카드에서 상호명을 넣으면 사진과 함께 저장돼요."
)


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


def _draft_from_text(text: str | None, name_hint: str | None) -> dict[str, Any]:
    """텍스트·상호명으로 장소 초안을 만든다(링크 추출기와 같은 규칙)."""
    text = (text or "").strip()
    hint = (name_hint or "").strip()
    body = "\n".join(part for part in (hint, text) if part)
    if body:
        result = extractor.extract_place(text=body)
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


def extract_capture(
    index: int,
    raw: bytes,
    *,
    text_hint: str | None = None,
    name_hint: str | None = None,
    engine: str | None = None,
) -> dict[str, Any]:
    """캡처 한 장 → 후보 카드. `index`는 고른 순서(0부터)."""
    # 줄바꿈은 남긴다(📍 마커 줄과 주소 줄이 한 줄로 붙으면 이름·주소를 함께 잡는다).
    hint_text = "\n".join(line.strip() for line in (text_hint or "").splitlines() if line.strip())
    hint_text = hint_text[:TEXT_HINT_MAX] or None
    read = None
    source = "none"
    if hint_text:
        source = "text_hint"
    else:
        read = read_text(raw, engine)
        if read:
            hint_text, source = read, "ocr"

    built = _draft_from_text(hint_text, name_hint)
    draft = built["draft"]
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
    else:
        # 이름을 못 읽었으면 초안을 비우고 앱에서 채우게 한다.
        draft["name"] = None
        needs_review = ["name", "region", "address", "coords"]
        if OCR_UNAVAILABLE_HINT not in warnings:
            warnings = [OCR_UNAVAILABLE_HINT]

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
    }
