import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

STAMP = "2026-12-01T00:00:00Z"
USER = dict(id="qa-simulator-only", provider="guest", email=None, display_name="가상 계정", ad_free=False, created_at=STAMP)
STATS = dict(total=2, before=1, visited=1, samples=0)
META = dict(tags=[], categories=["맛집", "카페", "기타"], statuses=[dict(key="before", label="안 간 곳"),
            dict(key="visited", label="다녀온")], moods=[], stats=STATS, version="qa", auth=dict(required=True, authenticated=False),
            auth_providers=dict(apple=False, google=False, kakao=False, naver=False))

def pin(id_, name, status, street, lat, lng):
    return dict(id=id_, name=name, status=status, address=street, lat=lat, lng=lng, canonical_place_key=None,
                category="맛집", region="대전", sub_category=None, menus=[], photos=[], summary=None, note=None, tags=[],
                rating=0, is_sample=False, created_at=STAMP, updated_at=STAMP, has_coords=True, coord_accuracy="exact",
                coord_label="정확", source_platform=None, source_text=None, source_url=None, station=None, visited=status=="visited")

PINS = [pin("qa-before","가상 첫 피자","before","대전 유성구 가상로 21",36.3500,127.3600),
        pin("qa-visited","가상 방문 피자","visited","대전 유성구 가상로 42",36.3539,127.3659)]
SEARCH = dict(name="QA Pizza Bakery", address="대전 유성구 예시동 17-2", road_address="대전 유성구 검증로 78",
              region="대전", lat=36.352, lng=127.362, category="음식점", category_group="맛집", precision="exact",
              source="public", distance=170, kakao_place_url=None, place_url=None)

class Handler(BaseHTTPRequestHandler):
    def reply(self, body, status=200):
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def record(self, kind, **data):
        with Path("requests.ndjson").open("a", encoding="utf-8") as f:
            print(json.dumps({"kind": kind, **data}, ensure_ascii=False), file=f)

    def do_GET(self):
        u = urlsplit(self.path)
        path = u.path.rstrip("/")
        q = {k:v[0] for k,v in parse_qs(u.query).items()}
        if path.startswith("/qa-search/"):
            parts = path.split("/")
            if len(parts) != 4 or parts[2] not in ("input", "state") or parts[3] not in ("empty", "one", "other", "full"):
                return self.reply({}, 400)
            self.record("qa-search-" + parts[2], tag=parts[3])
            return self.reply({"ok": True})
        if path == "/health":
            return self.reply({"ok": True})
        if path == "/api/auth/config":
            return self.reply(dict(providers=META["auth_providers"],
                                   client_ids=dict(kakao=None, naver=None, google=None)))
        if path == "/api/meta":
            self.record("meta")
            return self.reply(META)
        if path == "/api/auth/me":
            return self.reply(dict(user=USER, stats=STATS))
        if path == "/api/folders":
            return self.reply(dict(items=[]))
        if path == "/api/places/search":
            self.record("search", q=q.get("q"))
            return self.reply(dict(items=[SEARCH] if "pizza" in q.get("q","").lower() else [], warnings=[], providers=[]))
        if path == "/api/places":
            if q.get("sort") == "near" and not all(k in q for k in ("lat","lng")):
                self.record("invalid-near", status=q.get("status"))
                return self.reply({"error":{"code":"no_location","message":"가까운 순으로 보려면 현재 위치나 지도 중심 좌표가 필요해요."}}, 400)
            items = [p for p in PINS if (not q.get("status") or p["status"] == q["status"])
                     and (not q.get("q") or q["q"].lower() in p["name"].lower())]
            self.record("places", status=q.get("status"), sort=q.get("sort"), count=len(items))
            return self.reply(dict(items=[] if q.get("count_only")=="true" else items,
                                   total=len(items), matched=len(items), next_offset=None, region_label="대전", filters={}))
        if path.startswith("/api/places/map-symbol"):
            return self.reply(dict(place=None,saved=None,photo_path=None,attribution=None,venue_menu=None))
        if path.endswith("/venue-bundle"):
            return self.reply(dict(place_id=path.split("/")[-2], photos=None, menu=None, hours=None))
        if path.endswith("/venue-photos"):
            return self.reply(dict(items=[],urls=[],attribution=None))
        if path.endswith("/venue-photo"):
            return self.reply(dict(photo_path=None,attribution=None))
        if path.endswith("/menu"):
            return self.reply(dict(menus=[]))
        if path.startswith("/api/places/") and len(path.split("/")) == 4:
            found = next((p for p in PINS if p["id"]==path.rsplit("/",1)[1]), None)
            if found:
                return self.reply(found)
        return self.reply(dict(items=[]))

    def do_POST(self):
        path = urlsplit(self.path).path.rstrip("/")
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if path == "/api/auth/guest":
            self.record("guest-fixture")
            return self.reply(dict(access_token="test-fixture-not-a-credential", token_type="bearer", expires_in=7200, user=USER))
        if path in ("/api/places", "/api/places/batch", "/api/places/map-symbol"):
            self.record("unexpected-save", path=path)
            return self.reply({}, 405)
        if path.endswith("/venue-bundles"):
            return self.reply(dict(items={}, bundles={}))
        if path.endswith("/ios-share/registration"):
            return self.reply(dict(credential="test-fixture-not-a-credential"))
        return self.reply(dict(items=[]))

    def log_message(self, *args):
        pass

if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 8767), Handler).serve_forever()
