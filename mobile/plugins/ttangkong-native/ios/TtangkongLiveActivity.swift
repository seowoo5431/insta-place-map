//
//  TtangkongLiveActivity.swift
//  땅콩 라이브 활동(#53) — 잠금화면·다이나믹 아일랜드. TestFlight 빌드에서 위젯 확장에 추가하는 원본.
//
//  앱 쪽은 네이티브 모듈 `TtangkongLiveActivity`(modules/ttangkong-widget/ios)로 시작·갱신·종료한다.
//  attributes 의 이름은 앱 모듈과 반드시 같아야 한다(ActivityKit 이 이름으로 짝을 찾는다).
//

import ActivityKit
import SwiftUI
import WidgetKit

struct TtangkongActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        var subtitle: String
        var detail: String
    }

    var kind: String
    var title: String
    var deepLink: String
}

@available(iOS 16.2, *)
struct TtangkongLiveActivityView: View {
    let context: ActivityViewContext<TtangkongActivityAttributes>

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Text(context.attributes.kind == "party" ? "함께 고르기" : "코스")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(.orange)
                Spacer()
                Text("땅콩").font(.system(size: 10, weight: .semibold)).foregroundStyle(.secondary)
            }
            Text(context.attributes.title).font(.system(size: 15, weight: .bold)).lineLimit(1)
            Text(context.state.subtitle).font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(1)
            if !context.state.detail.isEmpty {
                Text(context.state.detail).font(.system(size: 12, weight: .semibold)).lineLimit(1)
            }
        }
        .padding(12)
        .activityBackgroundTint(Color(.systemBackground))
    }
}

@available(iOS 16.2, *)
struct TtangkongLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TtangkongActivityAttributes.self) { context in
            TtangkongLiveActivityView(context: context)
                .widgetURL(URL(string: context.attributes.deepLink))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Text(context.attributes.title).font(.system(size: 13, weight: .bold)).lineLimit(1)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(context.state.subtitle).font(.system(size: 12)).foregroundStyle(.secondary)
                        Text(context.state.detail).font(.system(size: 12, weight: .semibold))
                    }
                }
            } compactLeading: {
                Circle().fill(Color.orange).frame(width: 8, height: 8)
            } compactTrailing: {
                Text(context.state.detail).font(.system(size: 11)).lineLimit(1)
            } minimal: {
                Circle().fill(Color.orange).frame(width: 10, height: 10)
            }
            .widgetURL(URL(string: context.attributes.deepLink))
        }
    }
}
