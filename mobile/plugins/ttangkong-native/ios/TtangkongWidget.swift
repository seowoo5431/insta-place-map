//
//  TtangkongWidget.swift
//  땅콩 홈 화면 위젯(#52) — TestFlight 빌드에서 Xcode 타깃으로 추가하는 원본.
//
//  데이터는 앱이 App Group(`__APP_GROUP__`)의 UserDefaults 키 `widget.snapshot` 에 써 둔 JSON 을 읽는다.
//  (앱 쪽: mobile/src/services/widgetBridge.ts → 네이티브 모듈 `TtangkongWidget`)
//
//  개인정보 원칙: 이름·동네·카테고리·방문 여부만 보여 준다. 메모·주소·좌표·사진은 저장하지 않는다.
//

import SwiftUI
import WidgetKit

private let appGroup = "__APP_GROUP__"
private let snapshotKey = "widget.snapshot"

struct WidgetPlace: Codable, Identifiable {
    let id: String
    let name: String
    let region: String?
    let category: String?
    let visited: Bool
}

struct WidgetSnapshot: Codable {
    let version: Int
    let updatedAt: String
    let total: Int
    let visited: Int
    let places: [WidgetPlace]
    let quickCaptureUrl: String
}

func loadSnapshot() -> WidgetSnapshot? {
    guard let defaults = UserDefaults(suiteName: appGroup),
          let data = defaults.data(forKey: snapshotKey) else { return nil }
    return try? JSONDecoder().decode(WidgetSnapshot.self, from: data)
}

struct TtangkongEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
}

struct TtangkongProvider: TimelineProvider {
    func placeholder(in context: Context) -> TtangkongEntry {
        TtangkongEntry(date: Date(), snapshot: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (TtangkongEntry) -> Void) {
        completion(TtangkongEntry(date: Date(), snapshot: loadSnapshot()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TtangkongEntry>) -> Void) {
        let entry = TtangkongEntry(date: Date(), snapshot: loadSnapshot())
        // 앱이 저장할 때마다 reloadAllTimelines() 를 부르지만, 오래 열어 둔 화면도 30분마다 맞춘다.
        let next = Calendar.current.date(byAdding: .minute, value: 30, to: Date()) ?? Date().addingTimeInterval(1800)
        completion(Timeline(entries: [entry], policy: .after(next)))
    }
}

struct TtangkongWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TtangkongEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text("땅콩").font(.system(size: 13, weight: .bold))
                Spacer()
                if let snapshot = entry.snapshot {
                    Text("\(snapshot.total)곳").font(.system(size: 12, weight: .semibold)).foregroundStyle(.secondary)
                }
            }
            if let places = entry.snapshot?.places, !places.isEmpty {
                ForEach(places.prefix(limit)) { place in
                    Link(destination: URL(string: "pinmap://p/\(place.id)") ?? URL(string: "pinmap://add")!) {
                        HStack(spacing: 4) {
                            Circle().fill(place.visited ? Color.green : Color.orange).frame(width: 5, height: 5)
                            Text(place.name).font(.system(size: 12)).lineLimit(1)
                        }
                    }
                }
            } else {
                Text("담은 곳이 생기면 여기에 보여요").font(.system(size: 11)).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            Link(destination: URL(string: entry.snapshot?.quickCaptureUrl ?? "pinmap://add")!) {
                Text("+ 담기").font(.system(size: 12, weight: .bold))
                    .padding(.horizontal, 8).padding(.vertical, 4)
                    .background(Color.orange.opacity(0.16)).clipShape(Capsule())
            }
        }
        .padding(12)
        .containerBackground(for: .widget) { Color(.systemBackground) }
    }

    private var limit: Int {
        family == .systemSmall ? 2 : 4
    }
}

@main
struct TtangkongWidget: Widget {
    let kind = "TtangkongWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: TtangkongProvider()) { entry in
            TtangkongWidgetView(entry: entry)
        }
        .configurationDisplayName("땅콩")
        .description("최근 담은 곳과 담기 버튼을 보여 줘요.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
