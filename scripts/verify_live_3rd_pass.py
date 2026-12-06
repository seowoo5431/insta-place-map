"""운영(Render) 배포 확인: 게스트 IP 제한 + 사진 주소 안정성.

- `/api/health` 확인
- 같은 IP 에서 `POST /api/auth/guest` 를 6번 → 6번째가 429 인지(새 코드 배포 확인)
- 만든 게스트로 장소·사진 1장을 만들어 상세를 두 번 불러 사진 URL 이 같은지
- 끝나면 만든 게스트 계정을 모두 지운다(`DELETE /api/auth/me`) — 운영 DB 에 찌꺼기를 남기지 않는다.
"""

from __future__ import annotations

import base64
import json
import time
import urllib.error
import urllib.request

BASE = "https://pinmap-api.onrender.com"
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def call(method: str, path: str, body=None, token: str | None = None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(BASE + path, data=data, method=method)
    request.add_header("Content-Type", "application/json")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            return response.status, json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        try:
            payload = json.loads(raw or b"{}")
        except json.JSONDecodeError:
            payload = {"raw": raw[:200].decode("utf-8", "replace")}
        return exc.code, payload


def main() -> None:
    status, health = call("GET", "/api/health")
    print("health", status, health)

    tokens: list[str] = []
    codes: list[int] = []
    for _ in range(6):
        code, body = call("POST", "/api/auth/guest", {"display_name": "배포확인"})
        codes.append(code)
        if code == 200 and body.get("access_token"):
            tokens.append(body["access_token"])
    print("guest codes", codes)

    if tokens:
        token = tokens[0]
        code, place = call("POST", "/api/places", {"name": "배포확인 카페", "region": "성수동", "category": "카페"}, token)
        print("place", code)
        place_id = place.get("id")
        if place_id:
            code, photo = call(
                "POST",
                f"/api/places/{place_id}/photos",
                {"data_base64": base64.b64encode(PNG).decode(), "mime": "image/png"},
                token,
            )
            print("photo", code)
            first = call("GET", f"/api/places/{place_id}", token=token)[1]["photos"][0]
            time.sleep(3)
            second = call("GET", f"/api/places/{place_id}", token=token)[1]["photos"][0]
            print("photo url stable:", first["url"] == second["url"])
            print("url:", first["url"])
            print("expires left:", int(first["url"].split("e=")[1].split("&")[0]) - int(time.time()))
            assert first["url"] == second["url"], "사진 주소가 폴링 사이에 바뀌었다"

    for token in tokens:
        code, _ = call("DELETE", "/api/auth/me", token=token)
        print("cleanup", code)


if __name__ == "__main__":
    main()
