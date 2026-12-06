"""공유 지도 코멘트의 기본 금칙어·스팸 필터(App Store 1.2).

작은 서비스라도 사용자가 쓴 글이 그대로 다른 사람에게 보이므로, 최소한의 기본선을 둔다.
- 욕설·비하 표현: 코멘트를 받지 않는다.
- 광고·스팸(링크, 연락처, 같은 글자 반복): 코멘트를 받지 않는다.
필터는 "지우는" 장치가 아니라 "막는" 장치다. 신고가 쌓이면 `pin_comments.hidden` 으로 가린다.
"""

from __future__ import annotations

import re
import unicodedata

# 띄어쓰기·특수문자를 지운 뒤에도 잡히도록 정규화한 목록이다(변형 표기 대응).
BANNED_TERMS: tuple[str, ...] = (
    "씨발", "시발", "ㅅㅂ", "병신", "븅신", "지랄", "좆", "존나", "좃",
    "꺼져", "죽여", "개새끼", "창녀", "걸레",
    "fuck", "shit", "bitch", "asshole",
)

# 광고·외부 유도로 보는 신호.
_SPAM_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"https?://|www\.", re.IGNORECASE),
    re.compile(r"(카카오\s*톡|카톡|텔레그램|오픈\s*채팅|디엠|DM)\s*(주세요|문의|가능)?\s*[:：]?\s*\S*", re.IGNORECASE),
    re.compile(r"01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}"),
    re.compile(r"(\d{2,}[-\s]?){3,}\d{2,}"),  # 계좌·전화처럼 보이는 긴 숫자
)

_SPAM_WORDS = ("광고", "홍보", "이벤트 참여", "무료 체험", "부업", "수익 보장", "대출", "카지노", "토토")

_COMMENT_MAX = 120


def normalize(text: str) -> str:
    """비교용 정규화: NFKC + 소문자 + 공백·문장부호 제거."""
    folded = unicodedata.normalize("NFKC", text or "").casefold()
    return "".join(ch for ch in folded if ch.isalnum())


def _repeated_noise(text: str) -> bool:
    """같은 글자 8번 이상, 같은 단어·구절 5번 이상 반복은 스팸으로 본다."""
    if re.search(r"(.)\1{7,}", text):
        return True
    compact = re.sub(r"[\s.!?~,]+", " ", text).strip()
    words = [word for word in compact.split(" ") if word]
    if len(words) >= 5:
        for index in range(len(words) - 4):
            if len(set(words[index:index + 5])) == 1:
                return True
    joined = normalize(text)
    for size in range(2, 6):
        unit = joined[:size]
        if unit and len(joined) >= size * 5 and unit * 5 in joined:
            return True
    return False


def review_comment(body: str | None) -> tuple[bool, str | None]:
    """코멘트를 받아도 되는지 `(허용, 이유 코드)`로 돌려준다.

    이유 코드: `profanity`(금칙어), `spam`(광고·반복), `too_long`.
    통과하면 `(True, None)`.
    """
    text = (body or "").strip()
    if len(text) > _COMMENT_MAX:
        return False, "too_long"
    if not text:
        return False, "empty"
    compact = normalize(text)
    if any(term in compact for term in BANNED_TERMS):
        return False, "profanity"
    if any(pattern.search(text) for pattern in _SPAM_PATTERNS):
        return False, "spam"
    if any(word in text for word in _SPAM_WORDS) and re.search(r"[!！]{2,}|무료|보장", text):
        return False, "spam"
    if _repeated_noise(text):
        return False, "spam"
    return True, None


MESSAGES = {
    "profanity": "욕설·비하 표현이 들어간 코멘트는 남길 수 없어요. 다르게 적어 주세요.",
    "spam": "광고·스팸으로 보이는 코멘트는 남길 수 없어요. 장소에 대한 한 줄만 적어 주세요.",
    "too_long": "코멘트는 120자까지 남길 수 있어요.",
    "empty": "한 줄만 적어 주세요.",
}


def message_for(reason: str | None) -> str:
    return MESSAGES.get(reason or "", "이 코멘트는 남길 수 없어요. 다르게 적어 주세요.")
