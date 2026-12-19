import json
import urllib.request

base = "http://127.0.0.1:8767"
def get(path, token=None):
    headers = {} if token is None else {"Authorization": "Bearer " + token}
    try:
        with urllib.request.urlopen(urllib.request.Request(base + path, headers=headers), timeout=5) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, None

status, report = get("/qa/report")
assert status == 200
events = report["events"]
assert [e for e in events if e[0] == "guest"] == [["guest", "A"], ["guest", "B"]], events
assert [e for e in events if e[0] == "delete"] == [["delete", "B", 0]], events
assert report["active"] == ["A"]
assert not any(e[0] in ("save", "unexpected-save") for e in events)
assert get("/api/auth/me", "qa-app-A")[0] == 200
assert get("/api/auth/me", "qa-app-B")[0] == 401
print("ACCOUNT_QA_FIXTURE_PASSED")
