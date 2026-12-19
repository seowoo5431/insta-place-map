#!/usr/bin/env python3
"""Generate a Foundation-only harness from the exact checkout's #193 callback."""
from pathlib import Path
import sys

src = Path(sys.argv[1]).read_text()
out = Path(sys.argv[2])

def block(marker):
    start = src.index(marker)
    brace = src.index("{", start)
    count = 1
    for end in range(brace + 1, len(src)):
        count += (src[end] == "{") - (src[end] == "}")
        if count == 0:
            return src[start:end + 1]
    raise RuntimeError("Unclosed Swift block: " + marker)

def once(raw, a, b):
    if raw.count(a) != 1:
        raise RuntimeError("Expected exact source seam: " + a)
    return raw.replace(a, b)

remove = block("private func removeAcceptedItem(")
remove = once(remove,
    "FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)",
    "Optional(directory)")
complete = block("public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError")
complete = once(complete,
    "public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?)",
    "func complete(taskIdentifier: Int, taskDescription: String?, status: Int, error: Error?)")
complete = once(complete, "task.taskIdentifier", "taskIdentifier")
complete = once(complete, "task.taskDescription", "taskDescription")
complete = once(complete, "    let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0\n", "")
prefix = """
import Foundation

final class Harness {
  let directory: URL
  let uploadCachePath = "uploads"
  var responseBodies: [Int: Data] = [:]
  var banners: [String] = []
  init(directory: URL) { self.directory = directory }
  private func pendingDirectoryURL() -> URL? { directory }
  private func notifyAcceptedIfEnabled(accountId: String, key: String) {
    banners.append(accountId + ":" + key)
  }
"""
suffix = r"""
}
let fm = FileManager.default
let root = fm.temporaryDirectory.appendingPathComponent("pinmap-qa-" + UUID().uuidString)
try fm.createDirectory(at: root.appendingPathComponent("uploads"), withIntermediateDirectories: true)
defer { try? fm.removeItem(at: root) }
let h = Harness(directory: root)
func file(_ key: String) -> URL { root.appendingPathComponent(key + ".json") }
func request(_ owner: String, _ key: String) throws -> String {
  let obj = ["account_id": owner, "idempotency_key": key]
  return String(decoding: try JSONSerialization.data(withJSONObject: obj), as: UTF8.self)
}
func seed(_ owner: String, _ key: String) throws {
  let item = ["account_id": owner, "idempotency_key": key, "upload_state": "uploading"]
  try JSONSerialization.data(withJSONObject: item).write(to: file(key))
  try Data("synthetic".utf8).write(to: root.appendingPathComponent("uploads/" + key + ".json"))
}
func assertQA(_ ok: @autoclosure () -> Bool, _ label: String) {
  guard ok() else { fatalError(label) }
  print("PASS \(label)")
}
func ack(_ owner: String, _ key: String, status: Int = 202, body: String = #"{"job_id":"qa-job"}"#) throws {
  h.responseBodies[1] = Data(body.utf8)
  h.complete(taskIdentifier: 1, taskDescription: try request(owner, key), status: status, error: nil)
}
try seed("A", "r1")
try seed("B", "r2")
try ack("A", "r1")
assertQA(!fm.fileExists(atPath: file("r1").path) && !fm.fileExists(atPath: root.appendingPathComponent("uploads/r1.json").path) && h.banners == ["A:r1"], "200/202 with job id removes matching receipt/body and requests exactly one banner")
try ack("A", "r1", status: 200)
assertQA(h.banners == ["A:r1"], "repeated completion cannot request another banner")
try ack("A", "r2")
assertQA(fm.fileExists(atPath: file("r2").path) && h.banners == ["A:r1"], "cross-owner completion leaves other receipt intact")
try seed("A", "r3")
try ack("A", "r3", body: "{}")
let failed = try JSONSerialization.jsonObject(with: Data(contentsOf: file("r3"))) as? [String: Any]
assertQA(failed?["upload_state"] as? String == "failed" && h.banners == ["A:r1"], "response without job id leaves receipt for retry")
try seed("A", "r4")
try ack("A", "r4", status: 500)
assertQA(fm.fileExists(atPath: file("r4").path) && h.banners == ["A:r1"], "failed HTTP response does not announce acceptance")
"""
pieces = [
    block("private struct TaskMeta:"),
    block("private static func taskMeta("),
    block("private static func jobId("),
    block("private static func safeKey("),
    remove,
    block("private func markFailed("),
    complete,
]
out.write_text(prefix + "\n\n".join(pieces) + "\n" + suffix)
