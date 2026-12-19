#!/usr/bin/env python3
"""Disposable stateful iOS QA fixture. Never use this in a release build."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import argparse, json
from urllib.parse import urlsplit

STAMP = "2026-12-19T07:00:00Z"
JOB = "/api/place-analysis-jobs"
AUTH = "/api/auth/me"
URL = "https://www.instagram.com/reel/QAOfflineA/"
PLACE = dict(id="qa-pin", name="합성카페", address="서울 테스트로 12", region="서울", category="카페",
    note=None, summary=None, menus=[], tags=[], lat=37.5, lng=127.0, coord_accuracy="exact",
    canonical_place_key=None, source_url=URL, source_text=None, source_platform="instagram", station=None,
    created_at=STAMP, updated_at=STAMP, rating=0, status="want", is_sample=False, has_coords=True, coord_label="정확")
DRAFT = dict(PLACE, id=None)
RESULT = dict(draft=DRAFT, confidence=0.95, warnings=[], signals={}, needs_review=[], seek_text=False, saved=None)

class State:
    def __init__(self):
        self.accounts = set()
        self.jobs = {}
        self.pins = set()
        self.arm = set()
        self.events = []
    def response(self, verb, path, token="", payload=None):
        payload = payload or {}
        if verb == "GET" and path == "/health":
            return 200, {"status": "ok", "fixture": True}
        if verb == "GET" and path == "/qa/report":
            return 200, {"events": self.events,
                "pin_count": {a: int(a in self.pins) for a in ("A", "B")},
                "active": sorted(self.accounts)}
        if verb == "POST" and path == "/qa/arm" and token == "fixture-control":
            a = payload.get("account")
            if a not in self.accounts:
                return 400, {}
            self.arm.add(a)
            return 200, {"armed": True}
        if verb == "GET" and path == "/api/meta":
            return 200, {"tags": [], "categories": [], "moods": [], "stats": {"total": 0}}
        if verb == "GET" and path in ("/api/auth/config", "/api/auth/public-config"):
            return 200, {"providers": {p: False for p in ("apple", "google", "kakao", "naver")}, "client_ids": {"kakao": None, "naver": None}}
        if verb == "POST" and path == "/api/auth/guest":
            a = next((x for x in ("A", "B") if x not in self.accounts), None)
            if a is None:
                return 409, {}
            self.accounts.add(a)
            self.events.append(["guest", a])
            return 200, {"access_token": f"qa-app-{a}", "token_type": "Bearer", "expires_in": 3600, "user": self.user(a)}
        a = next((x for x in self.accounts if token == f"qa-app-{x}"), None)
        if verb == "POST" and path == JOB + "/ios-share":
            a = next((x for x in self.accounts if token == f"qa-share-{x}"), None)
        if a is None:
            return 401, {"error": {"code": "unauthorized", "message": "Fixture account unavailable"}}
        if path == AUTH and verb == "GET":
            return 200, {"user": self.user(a), "stats": {"total": int(a in self.pins), "categories": {}, "visited": 0}}
        if path == AUTH and verb == "DELETE":
            self.accounts.remove(a)
            before = int(a in self.pins)
            self.pins.discard(a)
            self.arm.discard(a)
            self.jobs = {k: row for k, row in self.jobs.items() if k[0] != a}
            self.events.append(["delete", a, before])
            return 200, {"deleted": True, "user_id": "qa-" + a, "places_deleted": before, "collections_deleted": 0, "users_deleted": 1}
        if path == JOB + "/ios-share/registration" and verb == "POST":
            self.events.append(["registered", a])
            return 200, {"credential": f"qa-share-{a}"}
        if path in (JOB, JOB + "/ios-share") and verb == "POST":
            receipt = payload.get("idempotency_key")
            if not isinstance(receipt, str) or not 1 <= len(receipt) <= 128 or payload.get("url", "").split("?")[0] != URL:
                return 422, {}
            index = (a, receipt)
            duplicate = index in self.jobs
            if not duplicate:
                self.jobs[index] = {"id": f"qa-job-{a}-{1+len(self.jobs)}", "idempotency_key": receipt, "url": URL,
                    "text": payload.get("text") or "", "status": "succeeded", "attempts": 1,
                    "result": RESULT, "error": None, "created_at": STAMP, "updated_at": STAMP, "saved_place_id": None}
            row = self.jobs[index]
            self.events.append(["receive", a, row["id"], duplicate])
            return 200 if duplicate else 202, {"job_id": row["id"], "job": row, "duplicate": duplicate}
        owners = [j for (user, _), j in self.jobs.items() if user == a]
        if verb == "GET" and path == JOB:
            return 200, {"items": owners, "total": len(owners)}
        if path.startswith(JOB + "/"):
            key = path.removeprefix(JOB + "/").split("/", 1)[0]
            row = next((j for j in owners if j["id"] == key), None)
            if row and verb == "GET":
                return 200, {"job": row}
            if row and verb == "POST" and path.endswith("/save"):
                if a not in self.arm:
                    self.events.append(["unexpected-save", a, key])
                    return 409, {"error": {"code": "not_armed", "message": "Fixture save gate closed"}}
                created = a not in self.pins
                self.pins.add(a)
                row["saved_place_id"] = PLACE["id"]
                self.events.append(["save", a, key, created])
                return 200, {"place": PLACE, "created": created}
        if verb == "GET" and path == "/api/places":
            return 200, {"items": [PLACE] if a in self.pins else [], "matched": int(a in self.pins), "total": int(a in self.pins)}
        if verb == "GET" and path in ("/api/folders", "/api/collections"):
            return 200, {"items": [], "total": 0}
        if verb != "GET":
            self.events.append(["unimplemented-write", a, path])
        return 404, {}
    def user(self, a):
        return {"id": "qa-" + a, "provider": "guest", "display_name": "합성" + a, "email": None,
                "ad_free": False, "created_at": STAMP}

def self_test():
    state = State()
    call = state.response
    for a in ("A", "B"):
        assert call("POST", "/api/auth/guest")[1]["user"]["id"] == "qa-" + a
        token = "qa-app-" + a
        share = call("POST", JOB + "/ios-share/registration", token)[1]["credential"]
        msg = {"idempotency_key": "receipt", "url": URL, "text": "합성 카페 & +\\n다음 줄"}
        row = call("POST", JOB + "/ios-share", share, msg)[1]["job"]
        assert call("POST", JOB + "/ios-share", share, msg)[1]["duplicate"] is True
        assert call("GET", "/api/places", token)[1]["total"] == 0
        assert call("POST", "/qa/arm", "fixture-control", {"account": a})[0] == 200
        p = JOB + "/" + row["id"] + "/save"
        assert call("POST", p, token)[1]["created"] is True
        assert call("POST", p, token)[1]["created"] is False
        assert call("GET", "/api/places", token)[1]["total"] == 1
    assert call("DELETE", AUTH, "qa-app-A")[1]["places_deleted"] == 1
    assert call("GET", AUTH, "qa-app-A")[0] == 401
    assert call("GET", "/api/places", "qa-app-B")[1]["total"] == 1
    assert call("GET", JOB, "qa-app-B")[1]["total"] == 1
    print("fixture self-test PASS: two owners, same receipt replay, explicit single pin, delete A leaves B unchanged")

def run(port):
    state = State()
    class Handler(BaseHTTPRequestHandler):
        def serve(self):
            path = urlsplit(self.path).path.rstrip("/")
            body = {}
            try:
                if self.command == "POST":
                    size = int(self.headers.get("Content-Length") or 0)
                    if not 0 <= size <= 20000:
                        raise ValueError()
                    body = json.loads(self.rfile.read(size)) if size else {}
                    if not isinstance(body, dict):
                        raise ValueError()
                token = self.headers.get("Authorization", "").removeprefix("Bearer ")
                status, data = state.response(self.command, path, token, body)
            except (ValueError, TypeError, AttributeError):
                status, data = 400, {}
            raw = json.dumps(data).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        do_GET = do_POST = do_DELETE = serve
        def log_message(self, *_):
            pass
    HTTPServer(("127.0.0.1", port), Handler).serve_forever()

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--port", type=int, default=8767)
    args = parser.parse_args()
    self_test() if args.self_test else run(args.port)
