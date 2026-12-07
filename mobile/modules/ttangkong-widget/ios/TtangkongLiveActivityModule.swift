import ActivityKit
import ExpoModulesCore
import Foundation

/**
 * 라이브 활동 다리(#53).
 *
 * 앱이 보내는 계획(제목·부제·상세·딥링크)으로 잠금화면·다이나믹 아일랜드 카드를 시작하고 갱신한다.
 * 확장(`plugins/ttangkong-native/ios/TtangkongLiveActivity.swift`)의 attributes 와 **이름·모양이 같아야**
 * ActivityKit 이 짝을 찾는다. iOS 16.2 미만에서는 아무 것도 하지 않는다.
 *
 * 정직한 결과(2026-12-06 QA): 예전에는 `try?` 로 오류를 삼키고 `started` 를 돌려줘, 위젯 확장이
 * 없는 빌드에서도 화면이 "잠금화면에 띄웠어요" 라고 안내했다. 이제는 시작했는지/왜 못 했는지를
 * 문자열로 돌려주고, 앱은 그 값에 맞는 안내만 보여 준다.
 *   started | already | ios_too_old | disabled | unavailable | invalid
 *
 * 빌드 메모(2026-12-07): ActivityKit 의 `request/update/end` 는 async 라서 예전에는 async 클로저
 * (`AsyncFunction("start") { (json: String) async ... }`)로 감쌌는데, Xcode 26.6 + expo-modules-core
 * 58.2.0 에서 그 오버로드가 고르이지 않고 `OptimizedFunctionDescriptor` 오버로드로 풀려
 * "trailing closure passed to parameter of type 'OptimizedFunctionDescriptor' that does not accept a
 * closure" 로 **빌드가 실패**했다(TestFlight 실행 47751848049). 이제는 Promise 를 마지막 인자로 받는
 * (동기) 클로저 안에서 `Task` 로 await 한다 — Expo 모듈들이 널리 쓰는 방식이라 오버로드가 확실하다.
 */
struct TtangkongActivityAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    var subtitle: String
    var detail: String
  }

  var kind: String
  var title: String
  var deepLink: String
}

private struct TtangkongActivityPlan: Decodable {
  let kind: String
  let title: String
  let subtitle: String
  let detail: String
  let deepLink: String
}

public class TtangkongLiveActivityModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TtangkongLiveActivity")

    AsyncFunction("start") { (json: String, promise: Promise) in
      Task {
        guard #available(iOS 16.2, *) else {
          promise.resolve("ios_too_old")
          return
        }
        guard let plan = try? JSONDecoder().decode(TtangkongActivityPlan.self, from: Data(json.utf8)) else {
          promise.resolve("invalid")
          return
        }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
          promise.resolve("disabled")
          return
        }
        // 이미 떠 있는 카드가 있으면 새로 만들지 않고 내용만 바꾼다(중복 카드 방지).
        for activity in Activity<TtangkongActivityAttributes>.activities {
          await activity.update(
            ActivityContent(
              state: .init(subtitle: plan.subtitle, detail: plan.detail),
              staleDate: nil
            )
          )
          promise.resolve("already")
          return
        }
        do {
          _ = try Activity.request(
            attributes: .init(kind: plan.kind, title: plan.title, deepLink: plan.deepLink),
            content: .init(
              state: .init(subtitle: plan.subtitle, detail: plan.detail),
              staleDate: nil
            )
          )
          promise.resolve("started")
        } catch {
          // 위젯 확장이 없는 빌드 등에서 실제로 실패한다. 앱이 거짓 성공을 안내하지 않게 그대로 알린다.
          promise.resolve("unavailable")
        }
      }
    }

    AsyncFunction("update") { (json: String, promise: Promise) in
      Task {
        guard #available(iOS 16.2, *) else {
          promise.resolve("ios_too_old")
          return
        }
        guard let plan = try? JSONDecoder().decode(TtangkongActivityPlan.self, from: Data(json.utf8)) else {
          promise.resolve("invalid")
          return
        }
        var updated = 0
        for activity in Activity<TtangkongActivityAttributes>.activities {
          await activity.update(
            ActivityContent(
              state: .init(subtitle: plan.subtitle, detail: plan.detail),
              staleDate: nil
            )
          )
          updated += 1
        }
        promise.resolve(updated > 0 ? "started" : "unavailable")
      }
    }

    AsyncFunction("end") { (promise: Promise) in
      Task {
        guard #available(iOS 16.2, *) else {
          promise.resolve()
          return
        }
        for activity in Activity<TtangkongActivityAttributes>.activities {
          await activity.end(nil, dismissalPolicy: .immediate)
        }
        promise.resolve()
      }
    }
  }
}
