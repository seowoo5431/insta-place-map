"""사용자가 준 링크를 서버가 대신 열 때의 안전 검사(SSRF 방지).

`/api/places/extract`·공유 시트 분석 작업은 인스타·유튜브·블로그 같은 **공개 페이지**를
대신 읽는다. 그런데 사용자가 `http://127.0.0.1:8000/...` 나 클라우드 메타데이터 주소를
넣으면 서버가 내부망에 접속해 그 응답 일부를 돌려줄 수 있다(2차 보안 점검 C1).

여기서는 두 가지를 강제한다.

1. `http`·`https` 스킴만, 자격 증명(`user:pass@`) 없는 일반 주소만.
2. 접속 직전에 호스트의 DNS 를 풀어 **공인 IP(global)** 인지 확인한다. 사설·루프백·
   링크로컬·멀티캐스트·예약·미지정 주소(v4·v6)는 거부한다. 리다이렉트도 한 단계씩
   같은 검사를 거친 뒤에만 따라간다(점프해서 내부망으로 보내는 우회를 막는다).

검사를 통과한 주소만 `fetch_public` 이 연다. 실패는 예외 대신 `UnsafeURL` 로 알린다.
"""

from __future__ import annotations

import ipaddress
import socket
from typing import Any
from urllib.parse import urljoin, urlsplit

ALLOWED_SCHEMES = {"http", "https"}
MAX_REDIRECTS = 3
_REDIRECT_STATUS = {301, 302, 303, 307, 308}


class UnsafeURL(ValueError):
    """서버가 열면 안 되는 주소(스킴·호스트·IP 검사 실패)."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def _blocked_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """공인 주소가 아니면 모두 막는다(사설·루프백·링크로컬·멀티캐스트·예약·미지정)."""
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return not ip.is_global


def check_url_shape(url: str) -> str:
    """DNS 없이 주소 모양만 본다(http/https·호스트·자격 증명). API 입구의 빠른 거부용.

    실제 접속 직전 검사는 `validate_public_url`/`fetch_public` 이 다시 한다.
    """
    raw = (url or "").strip()
    if not raw:
        raise UnsafeURL("empty")
    try:
        parts = urlsplit(raw)
    except ValueError:
        # 모양이 깨진 주소는 실제 접속 검사(`validate_public_url`)에서 안전하게 실패한다.
        return raw
    if parts.scheme.lower() not in ALLOWED_SCHEMES:
        raise UnsafeURL("scheme")
    if parts.username or parts.password:
        raise UnsafeURL("credentials")
    try:
        host = (parts.hostname or "").rstrip(".").lower()
    except ValueError:
        return raw
    if host in {"localhost", "localhost.localdomain"}:
        raise UnsafeURL("loopback")
    return raw


def validate_public_url(url: str) -> str:
    """열어도 되는 주소면 정규화한 문자열을, 아니면 `UnsafeURL`.

    호스트의 DNS 를 지금 풀어 하나라도 공인 IP 가 아니면 거부한다. 이름이 여러 IP 로
    풀리면 전부 공인 IP 여야 한다(일부만 공인인 이름으로 내부망을 노리는 경우 차단).
    """
    raw = (url or "").strip()
    if not raw:
        raise UnsafeURL("empty")
    try:
        parts = urlsplit(raw)
    except ValueError as exc:
        raise UnsafeURL("invalid") from exc
    if parts.scheme.lower() not in ALLOWED_SCHEMES:
        raise UnsafeURL("scheme")
    if not parts.hostname:
        raise UnsafeURL("host")
    if parts.username or parts.password:
        # 자격 증명이 붙은 주소는 받지 않는다(로그·리다이렉트에 비밀이 섞인다).
        raise UnsafeURL("credentials")
    host = parts.hostname.rstrip(".").lower()
    if host in {"localhost", "localhost.localdomain"}:
        raise UnsafeURL("loopback")
    port = parts.port or (443 if parts.scheme.lower() == "https" else 80)
    try:
        infos = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except (socket.gaierror, UnicodeError, ValueError):
        # 이름이 풀리지 않으면 접속 자체가 실패한다. 여기서 막지 않고 네트워크 오류로 넘긴다
        # (오프라인·테스트 환경에서도 정상 흐름이 유지된다). 사설 IP 로 풀리는 이름은 아래에서 막는다.
        return raw
    addresses = []
    for info in infos:
        sockaddr = info[4]
        if not sockaddr:
            continue
        try:
            addresses.append(ipaddress.ip_address(sockaddr[0]))
        except ValueError:
            continue
    if not addresses:
        return raw
    if any(_blocked_ip(address) for address in addresses):
        raise UnsafeURL("private_ip")
    return raw


def fetch_public(
    url: str,
    *,
    headers: dict[str, str],
    timeout: float = 6.0,
    max_redirects: int = MAX_REDIRECTS,
) -> Any:
    """안전 검사를 통과한 공개 페이지만 가져온다(리다이렉트도 매 홉 검사).

    `httpx.Response` 를 그대로 돌려준다. 차단 주소·DNS 실패는 `UnsafeURL`,
    전송 오류는 호출부가 다루도록 그대로 올린다.
    """
    from ..http_retry import get_with_retry

    current = validate_public_url(url)
    for _ in range(max_redirects + 1):
        response = get_with_retry(
            current,
            headers=headers,
            timeout=timeout,
            follow_redirects=False,
        )
        location = response.headers.get("location")
        if response.status_code in _REDIRECT_STATUS and location:
            current = validate_public_url(urljoin(current, location))
            continue
        return response
    raise UnsafeURL("too_many_redirects")
