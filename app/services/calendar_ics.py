"""파티 약속을 캘린더 파일(.ics)로 — 앱 밖에서도 약속이 남게(#24).

- `GET /api/parties/{code}/calendar.ics` 가 이 파일을 `text/calendar` 로 내려준다.
- 앱은 그 주소를 시스템 브라우저로 열기만 하면 iOS 캘린더·구글 캘린더가 '추가'를 물어본다.
  네이티브 캘린더 모듈(expo-calendar) 없이 양 플랫폼에서 같은 방식으로 동작한다.
- 만나는 날이 `YYYY-MM-DD`가 아니면(자유 입력) 종일 일정으로 만들지 않는다. 호출부가 400으로 안내한다.
- 개인정보: 파티 이름·날짜·초대 링크만 넣는다. 참여자 이름·계정 정보는 넣지 않는다.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any

PRODID = "-//TtangKong//Party//KO"


def _escape(text: Any) -> str:
    """RFC 5545 이스케이프(역슬래시·세미콜론·쉼표·줄바꿈)."""
    raw = str(text or "")
    return (
        raw.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
    )


def _fold(line: str, limit: int = 74) -> str:
    """긴 줄은 75옥텟마다 접는다(캘린더 앱 호환)."""
    if len(line.encode("utf-8")) <= limit:
        return line
    parts: list[str] = []
    current = ""
    for char in line:
        if len((current + char).encode("utf-8")) > limit:
            parts.append(current)
            current = " " + char
        else:
            current += char
    parts.append(current)
    return "\r\n".join(parts)


def parse_day(value: Any) -> date | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        return None


def party_calendar(party: dict[str, Any], *, base_url: str | None = None, now: datetime | None = None) -> str | None:
    """파티 하나를 .ics 문자열로. 만나는 날이 없거나 형식이 아니면 `None`."""
    start = parse_day(party.get("meet_date"))
    if start is None:
        return None
    end = parse_day(party.get("end_date")) or start
    if end < start:
        end = start
    stamp = (now or datetime.utcnow()).strftime("%Y%m%dT%H%M%SZ")
    title = str(party.get("title") or "땅콩 약속")
    base = (base_url or "").rstrip("/")
    url = f"{base}/party/{party['invite_code']}" if base and party.get("invite_code") else None
    description_parts = [f"땅콩 파티 '{title}'"]
    if party.get("invite_code"):
        description_parts.append(f"초대 코드: {party['invite_code']}")
    if url:
        description_parts.append(url)
    description = "\\n".join(_escape(part) for part in description_parts)
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        f"PRODID:{PRODID}",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        f"UID:party-{party.get('invite_code') or party.get('id')}@ttangkong",
        f"DTSTAMP:{stamp}",
        f"DTSTART;VALUE=DATE:{start.strftime('%Y%m%d')}",
        f"DTEND;VALUE=DATE:{(end + timedelta(days=1)).strftime('%Y%m%d')}",
        f"SUMMARY:{_escape(title)}",
        f"DESCRIPTION:{description}",
    ]
    if url:
        lines.append(f"URL:{url}")
    lines.extend(["TRANSP:OPAQUE", "END:VEVENT", "END:VCALENDAR", ""])
    return "\r\n".join(_fold(line) for line in lines)


def calendar_filename(party: dict[str, Any]) -> str:
    code = str(party.get("invite_code") or "party")
    return f"ttangkong-{code}.ics"
