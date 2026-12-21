import ExpoModulesCore
import Foundation
import WidgetKit

/**
 * 위젯 데이터 다리(#52).
 *
 * 앱(JS)이 만든 스냅숏 JSON 을 App Group(`group.com.seowoo.pinmap`)의 UserDefaults 에 쓰고
 * WidgetKit 에 다시 그리라고 알린다. 위젯 확장은 같은 키(`widget.snapshot`)를 읽는다.
 *
 * 개인정보: JS 가 이미 이름·동네·카테고리·방문 여부만 담아 보낸다. 이 모듈은 받은 문자열을
 * 그대로 저장할 뿐 다른 곳으로 보내지 않는다.
 *
 * 빌드 메모(2026-12-07): Expo SDK 58 의 `AsyncFunction("...") { ... }` 클로저 DSL 이 이 프로젝트에서
 * 컴파일되지 않아("trailing closure passed to parameter of type 'OptimizedFunctionDescriptor' that
 * does not accept a closure", TestFlight 실행 47751848049·47752793773·47753497874) SDK 58 의 2.0 방식인
 * `@ExpoModule` + `@JS` 로 옮겼다. JS 이름은 그대로이고, 하는 일은 UserDefaults 읽기·쓰기뿐이라
 * JS 스레드에서 돌아도 충분히 짧다.
 */
@ExpoModule("TtangkongWidget")
public final class TtangkongWidgetModule: Module {
  private let appGroup = "group.com.seowoo.pinmap"
  private let snapshotKey = "widget.snapshot"
  /// 공유 대기 큐는 접수(receipt)별 독립 파일로 둔다(2026-12-19).
  /// 한 파일(UserDefaults 배열)을 읽고-고쳐-쓰면 앱이 목록을 읽은 뒤 확장이 새 항목을 추가했을 때
  /// 앱이 예전 목록으로 덮어써 새 항목을 잃는다(널 검토 ③). 파일은 확장과 같은 경로다.
  private let pendingDirectoryPath = "Library/Application Support/ios-share/pending"
  /// iOS 공유 시트가 폴더 줄을 바로 그릴 때 읽는 캐시(2026-12-21).
  /// 앱이 폴더 목록을 읽거나 바꿀 때마다 계정 id·폴더 id·이름·색·장소 수·수정 시각만 동기화한다.
  private let shareFoldersPath = "Library/Application Support/ios-share/folders.json"
  /// 예전 버전(1401 이하)이 UserDefaults 배열로 둔 공유 큐 키 — 읽을 때 파일로 옮긴다.
  private let legacyPendingSharesKey = "share.pending.v1"

  /// App Group UserDefaults 에 스냅숏 JSON 을 쓴다.
  @JS
  func setSnapshot(json: String) {
    guard let defaults = UserDefaults(suiteName: appGroup) else { return }
    defaults.set(Data(json.utf8), forKey: snapshotKey)
    if #available(iOS 14.0, *) {
      WidgetCenter.shared.reloadAllTimelines()
    }
  }

  /// 위젯 데이터를 비운다(로그아웃·계정 삭제).
  @JS
  func clearSnapshot() {
    UserDefaults(suiteName: appGroup)?.removeObject(forKey: snapshotKey)
    if #available(iOS 14.0, *) {
      WidgetCenter.shared.reloadAllTimelines()
    }
  }

  /// 공유 확장이 보관한 링크 큐를 **읽고 비운다**(한 번만 재전송). 예전 앱 버전 호환용으로 남겨 둔다.
  /// 새 앱은 `peekPendingShares` + `removePendingShares` 를 쓴다.
  @JS
  func takePendingShares() -> String {
    let items = pendingShareItems()
    clearPendingFiles()
    UserDefaults(suiteName: appGroup)?.removeObject(forKey: legacyPendingSharesKey)
    return Self.json(items)
  }

  /// 공유 확장이 보관한 링크 큐를 **비우지 않고** 읽는다.
  /// 업로드 성공 전에 큐를 비우면 오프라인·서버 오류 때 링크가 영구히 사라진다(3차 점검 #3).
  @JS
  func peekPendingShares() -> String {
    let items = pendingShareItems()
    if items.contains(where: { ($0["upload_state"] as? String) == "uploading" }) {
      ShareUploadBackgroundSubscriber.requestTaskCheck()
    }
    return Self.json(items)
  }

  /// 성공이 확인된 접수만 지운다 — `account_id` 와 `idempotency_key`(receipt UUID)가 **둘 다** 맞는 항목만.
  /// URL 만으로 지우지 않는다(다른 계정의 같은 링크가 함께 지워지던 널 검토 ①).
  /// 예전 호출(문자열 키)은 계정 없는 항목에만 쓴다.
  @JS
  func removePendingShares(keysJson: String) -> Bool {
    guard let data = keysJson.data(using: .utf8),
          let raw = try? JSONSerialization.jsonObject(with: data) as? [Any], !raw.isEmpty else { return false }
    var targets: [(key: String, account: String?)] = []
    for entry in raw {
      if let text = entry as? String, !text.isEmpty {
        targets.append((text, nil))
      } else if let dict = entry as? [String: Any], let key = dict["idempotency_key"] as? String, !key.isEmpty {
        let account = (dict["account_id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        targets.append((key, (account?.isEmpty ?? true) ? nil : account))
      }
    }
    guard !targets.isEmpty, let directory = pendingDirectoryURL() else { return false }
    let manager = FileManager.default
    var removed = 0
    for target in targets {
      guard !target.key.contains("/"), !target.key.contains("..") else { continue }
      let file = directory.appendingPathComponent("\(target.key).json")
      guard let item = readPendingItem(file),
            Self.pendingMatches(item, key: target.key, account: target.account) else { continue }
      do {
        try manager.removeItem(at: file)
        removed += 1
      } catch { continue }
    }
    // 이관되지 않은 원본은 파일 전송 ACK로 삭제하지 않는다.
    return removed == raw.count
  }

  /// 큐를 통째로 비운다(로그아웃).
  @JS
  func clearPendingShares() {
    clearPendingFiles()
    UserDefaults(suiteName: appGroup)?.removeObject(forKey: legacyPendingSharesKey)
  }

  // MARK: - 공유 시트 폴더 목록 캐시

  /// 공유 확장이 읽을 폴더 목록 JSON 을 App Group 컨테이너에 쓴다(2026-12-21).
  /// 받은 문자열을 그대로 저장하고, 다시 읽어 같은 내용인지 확인한다.
  @JS
  func setShareFolders(json: String) -> Bool {
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup),
          let data = json.data(using: .utf8) else { return false }
    let file = container.appendingPathComponent(shareFoldersPath)
    let manager = FileManager.default
    do {
      try manager.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
      try data.write(to: file, options: .atomic)
      return (try? Data(contentsOf: file)) == data
    } catch { return false }
  }

  /// 공유 시트 폴더 캐시를 지운다(로그아웃·계정 삭제).
  @JS
  func clearShareFolders() {
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else { return }
    try? FileManager.default.removeItem(at: container.appendingPathComponent(shareFoldersPath))
  }

  // MARK: - 접수별 파일 큐

  private func pendingDirectoryURL() -> URL? {
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else { return nil }
    return container.appendingPathComponent(pendingDirectoryPath, isDirectory: true)
  }

  private func readPendingItem(_ file: URL) -> [String: Any]? {
    guard let data = try? Data(contentsOf: file),
          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    return object
  }

  private func writePendingItem(_ item: [String: Any]) -> Bool {
    guard let directory = pendingDirectoryURL(),
          let key = item["idempotency_key"] as? String, !key.isEmpty,
          !key.contains("/"), !key.contains(".."),
          let data = try? JSONSerialization.data(withJSONObject: item) else { return false }
    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      let file = directory.appendingPathComponent("\(key).json")
      guard !FileManager.default.fileExists(atPath: file.path) else { return false }
      try data.write(to: file, options: .atomic)
      guard let saved = try? Data(contentsOf: file), saved == data else { return false }
    } catch { return false }
    return true
  }

  /// 예전 UserDefaults 배열 큐를 접수별 파일로 옮긴다. 쓰지 못한 항목은 UserDefaults 에 남긴다(유실 방지).
  private func migrateLegacyPendingShares(into items: inout [[String: Any]]) {
    guard let defaults = UserDefaults(suiteName: appGroup),
          let legacy = defaults.array(forKey: legacyPendingSharesKey) as? [[String: Any]], !legacy.isEmpty else { return }
    // 첫 이관 도중 종료돼도 다음 시도에서 같은 접수번호를 사용한다.
    var prepared = legacy
    var changed = false
    for index in prepared.indices {
      let key = (prepared[index]["idempotency_key"] as? String) ?? ""
      if key.isEmpty || key.contains("/") || key.contains("..") {
        prepared[index]["idempotency_key"] = UUID().uuidString
        changed = true
      }
    }
    if changed { defaults.set(prepared, forKey: legacyPendingSharesKey) }
    var remaining: [[String: Any]] = []
    for raw in prepared {
      guard let url = raw["url"] as? String, !url.isEmpty,
            let key = raw["idempotency_key"] as? String else {
        remaining.append(raw)
        continue
      }
      if let saved = items.first(where: { ($0["idempotency_key"] as? String) == key }) {
        // 이미 옮긴 동일 접수만 건너뛴다. 충돌 시 원본과 파일을 모두 보존한다.
        if (saved["account_id"] as? String) != (raw["account_id"] as? String)
          || (saved["url"] as? String) != url
          || (saved["text"] as? String) != (raw["text"] as? String)
          || (saved["collection_id"] as? String) != (raw["collection_id"] as? String) {
          remaining.append(raw)
        }
        continue
      }
      var item = raw
      if item["upload_state"] == nil { item["upload_state"] = "queued" }
      if item["updated_at"] == nil { item["updated_at"] = item["created_at"] ?? Date().timeIntervalSince1970 }
      if writePendingItem(item) { items.append(item) } else { remaining.append(raw) }
    }
    if remaining.isEmpty {
      defaults.removeObject(forKey: legacyPendingSharesKey)
    } else {
      defaults.set(remaining, forKey: legacyPendingSharesKey)
    }
  }

  private func pendingShareItems() -> [[String: Any]] {
    var items: [[String: Any]] = []
    if let directory = pendingDirectoryURL(),
       let files = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) {
      for file in files where file.pathExtension.lowercased() == "json" {
        if let item = readPendingItem(file) { items.append(item) }
      }
    }
    migrateLegacyPendingShares(into: &items)
    return items
  }

  private static func pendingMatches(_ item: [String: Any], key: String, account: String?) -> Bool {
    guard (item["idempotency_key"] as? String) == key else { return false }
    let itemAccount = (item["account_id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let normalized = (itemAccount?.isEmpty ?? true) ? nil : itemAccount
    return normalized == account
  }

  private func clearPendingFiles() {
    guard let directory = pendingDirectoryURL() else { return }
    let manager = FileManager.default
    let files = (try? manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
    for file in files where file.pathExtension.lowercased() == "json" {
      try? manager.removeItem(at: file)
    }
  }

  /// `[[String: Any]]` 를 JSON 문자열로. 형식이 깨지면 빈 배열.
  private static func json(_ list: [[String: Any]]) -> String {
    guard JSONSerialization.isValidJSONObject(list),
          let data = try? JSONSerialization.data(withJSONObject: list),
          let json = String(data: data, encoding: .utf8) else { return "[]" }
    return json
  }
}
