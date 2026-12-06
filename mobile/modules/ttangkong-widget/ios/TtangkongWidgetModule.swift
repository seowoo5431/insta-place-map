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
 */
public class TtangkongWidgetModule: Module {
  private let appGroup = "group.com.seowoo.pinmap"
  private let snapshotKey = "widget.snapshot"
  /// 공유 확장이 오프라인·로그아웃 때 보관한 공유 큐(앱이 열리면 읽어 다시 보낸다).
  private let pendingSharesKey = "share.pending.v1"

  public func definition() -> ModuleDefinition {
    Name("TtangkongWidget")

    AsyncFunction("setSnapshot") { (json: String) in
      guard let defaults = UserDefaults(suiteName: self.appGroup) else { return }
      defaults.set(Data(json.utf8), forKey: self.snapshotKey)
      if #available(iOS 14.0, *) {
        WidgetCenter.shared.reloadAllTimelines()
      }
    }

    AsyncFunction("clearSnapshot") {
      UserDefaults(suiteName: self.appGroup)?.removeObject(forKey: self.snapshotKey)
      if #available(iOS 14.0, *) {
        WidgetCenter.shared.reloadAllTimelines()
      }
    }

    /// 공유 확장이 보관한 링크 큐를 **읽고 비운다**(한 번만 재전송).
    /// 예전 앱 버전 호환용으로 남겨 둔다. 새 앱은 `peekPendingShares` + `removePendingShares` 를 쓴다.
    AsyncFunction("takePendingShares") { () -> String in
      guard let defaults = UserDefaults(suiteName: self.appGroup) else { return "[]" }
      let list = (defaults.array(forKey: self.pendingSharesKey) as? [[String: Any]]) ?? []
      defaults.removeObject(forKey: self.pendingSharesKey)
      return Self.json(list)
    }

    /// 공유 확장이 보관한 링크 큐를 **비우지 않고** 읽는다.
    /// 업로드 성공 전에 큐를 비우면 오프라인·서버 오류 때 링크가 영구히 사라진다(3차 점검 #3).
    AsyncFunction("peekPendingShares") { () -> String in
      guard let defaults = UserDefaults(suiteName: self.appGroup) else { return "[]" }
      let list = (defaults.array(forKey: self.pendingSharesKey) as? [[String: Any]]) ?? []
      return Self.json(list)
    }

    /// 업로드에 **성공한 항목만** 큐에서 지운다(같은 `idempotency_key`). 남은 항목은 다음에 다시 보낸다.
    AsyncFunction("removePendingShares") { (keysJson: String) in
      guard let defaults = UserDefaults(suiteName: self.appGroup),
            let data = keysJson.data(using: .utf8),
            let keys = try? JSONSerialization.jsonObject(with: data) as? [String],
            !keys.isEmpty else { return }
      let succeeded = Set(keys)
      let list = (defaults.array(forKey: self.pendingSharesKey) as? [[String: Any]]) ?? []
      let remaining = list.filter { item in
        let key = (item["idempotency_key"] as? String) ?? ""
        return !succeeded.contains(key)
      }
      if remaining.isEmpty {
        defaults.removeObject(forKey: self.pendingSharesKey)
      } else {
        defaults.set(remaining, forKey: self.pendingSharesKey)
      }
    }

    AsyncFunction("clearPendingShares") {
      UserDefaults(suiteName: self.appGroup)?.removeObject(forKey: self.pendingSharesKey)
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
