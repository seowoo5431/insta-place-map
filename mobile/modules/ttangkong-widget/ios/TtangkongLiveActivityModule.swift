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
 * 빌드 메모(2026-12-07): Expo SDK 58 의 `AsyncFunction("start") { ... }` 클로저 DSL 은 이 프로젝트에서
 * 컴파일되지 않았다(TestFlight 실행 47751848049·47752793773·47753497874, 항상
 * "trailing closure passed to parameter of type 'OptimizedFunctionDescriptor' that does not accept a
 * closure"). 그래서 SDK 58 의 2.0 방식인 `@ExpoModule` + `@JS` 로 옮겼다 — 이 매크로는 `Function(...)`
 * DSL 을 거치지 않고 JSI 에 직접 바인딩하므로 위 문제를 피한다. JS 쪽 이름과 Promise 동작은 그대로다
 * (`async` 함수는 JS 에서 Promise 로 보인다).
 *
 * `Hashable`: iOS 26 SDK 의 `ActivityContent<Attributes>` 가 Attributes 에 Hashable 을 요구한다
 * (2026-12-07 빌드 오류). 확장 쪽 같은 이름의 struct 와 저장 프로퍼티 모양은 그대로다.
 */
struct TtangkongActivityAttributes: ActivityAttributes, Hashable {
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

@ExpoModule("TtangkongLiveActivity")
public final class TtangkongLiveActivityModule: Module {
  /// 카드를 띄운다(이미 떠 있으면 내용만 바꾼다). JS: `start(json) → Promise<string>`.
  @JS
  func start(json: String) async -> String {
    guard #available(iOS 16.2, *) else { return "ios_too_old" }
    guard let plan = try? JSONDecoder().decode(TtangkongActivityPlan.self, from: Data(json.utf8)) else {
      return "invalid"
    }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return "disabled" }
    // 이미 떠 있는 카드가 있으면 새로 만들지 않고 내용만 바꾼다(중복 카드 방지).
    for activity in Activity<TtangkongActivityAttributes>.activities {
      await activity.update(Self.content(of: plan))
      return "already"
    }
    do {
      _ = try Activity.request(
        attributes: TtangkongActivityAttributes(
          kind: plan.kind,
          title: plan.title,
          deepLink: plan.deepLink
        ),
        content: Self.content(of: plan)
      )
      return "started"
    } catch {
      // 위젯 확장이 없는 빌드 등에서 실제로 실패한다. 앱이 거짓 성공을 안내하지 않게 그대로 알린다.
      return "unavailable"
    }
  }

  /// 떠 있는 카드의 내용만 바꾼다. JS: `update(json) → Promise<string>`.
  @JS
  func update(json: String) async -> String {
    guard #available(iOS 16.2, *) else { return "ios_too_old" }
    guard let plan = try? JSONDecoder().decode(TtangkongActivityPlan.self, from: Data(json.utf8)) else {
      return "invalid"
    }
    var updated = 0
    for activity in Activity<TtangkongActivityAttributes>.activities {
      await activity.update(Self.content(of: plan))
      updated += 1
    }
    return updated > 0 ? "started" : "unavailable"
  }

  /// 떠 있는 카드를 모두 끝낸다. JS: `end() → Promise<void>`.
  @JS
  func end() async {
    guard #available(iOS 16.2, *) else { return }
    for activity in Activity<TtangkongActivityAttributes>.activities {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
  }

  /// 카드에 넣을 내용. iOS 26 SDK 의 `ActivityContent` 는 **ContentState** 를 제네릭 인자로 받는다
  /// (`ActivityContent<TtangkongActivityAttributes.ContentState>`). `.init` 추론에 맡기지 않고
  /// 타입을 드러내서 만든다(2026-12-07 빌드 오류).
  private static func content(of plan: TtangkongActivityPlan) -> ActivityContent<TtangkongActivityAttributes.ContentState> {
    ActivityContent<TtangkongActivityAttributes.ContentState>(
      state: TtangkongActivityAttributes.ContentState(subtitle: plan.subtitle, detail: plan.detail),
      staleDate: nil
    )
  }
}
