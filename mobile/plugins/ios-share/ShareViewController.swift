import Security
import UIKit
import UniformTypeIdentifiers
import UserNotifications

// TTANGKONG_SHARE_VIEW_CONTROLLER — 이 표식은 plugins/ios-share/withIosShare.cjs 가 확인한다.
// expo-share-intent 의 기본 공유 화면이 마지막에 덮어썼다면 빌드가 멈추고, 조용히 사라지지 않는다.
//
// 2026-12-07 서우 님 확정: 공유를 누르면 **폴더 선택도, 전체 화면 완료 창도 없이** 곧바로
// 접수(또는 기기 큐 보관)하고 창을 닫는다. 사용자에게는 iOS 상단 알림 배너로만 알린다.
// - "땅콩에서 장소를 찾고 있어요" : 접수됨(분석은 서버가 하고, 끝나면 서버 푸시가 도착한다)
// - "땅콩을 열면 이어서 담아요" : 로그아웃·오프라인·서버 거절 → 기기 큐에 보관
final class ShareViewController: UIViewController {
  private let group = "__APP_GROUP__"
  private let api = "__API_BASE_URL__/api/place-analysis-jobs/ios-share"
  private let receipt = UUID().uuidString
  /// 오프라인·로그아웃 때 보관해 둔 공유 큐(앱이 다음에 열릴 때 이어서 담는다).
  private let pendingKey = "share.pending.v1"
  private var started = false
  /// 알림을 이미 띄웠는지(확장이 두 번 뜨는 경우 중복 배너를 막는다).
  private var notified = false

  override func viewDidLoad() {
    super.viewDidLoad()
    // 화면을 그리지 않는다. 공유 시트가 닫히는 동안만 빈 바탕이 보인다.
    view.backgroundColor = .clear
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    guard !started else { return }
    started = true
    Task { await submit() }
  }

  private func close() {
    extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
  }

  // MARK: - 접수

  private func submit() async {
    guard let found = await content() else {
      await notify(title: "땅콩에 보내지 못했어요", body: "게시물 링크를 하나씩 공유해 주세요.")
      close()
      return
    }
    let payload = SharedContent(
      url: found.url, text: found.text, idempotency_key: found.idempotency_key, folder_id: nil
    )
    // 서버 응답 전에 먼저 기기에 보관한다 — 앱이 프로세스를 정리해도 링크를 잃지 않는다.
    queue(payload)
    guard let access = credential() else {
      await notify(title: "땅콩을 열면 이어서 담아요", body: "로그인하면 이 링크를 분석해 드릴게요.")
      close()
      return
    }
    guard let url = URL(string: api) else {
      await notify(title: "땅콩을 열면 이어서 담아요", body: "분석 서버 주소를 확인해 주세요.")
      close()
      return
    }
    var request = URLRequest(url: url, timeoutInterval: 10)
    request.httpMethod = "POST"
    request.setValue("Bearer \(access.credential)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    do {
      request.httpBody = try JSONEncoder().encode(payload)
      let (_, response) = try await URLSession.shared.data(for: request)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      guard [200, 202].contains(status) else {
        // 로그아웃(401)·서버 거절: 큐에 남겨 앱이 열릴 때 다시 보낸다.
        await notify(
          title: "땅콩을 열면 이어서 담아요",
          body: status == 401 ? "다시 로그인하면 이 링크를 분석해 드릴게요." : "연결되면 이 링크를 분석해 드릴게요."
        )
        close()
        return
      }
      // 접수됨(200=이미 보낸 링크). 기기 큐에서 빼고, 끝나면 서버 푸시가 알려 준다.
      // 12차 S2: "찾고 있어요" 배너는 **기본 꺼짐**이다. 설정에서 켠 사용자에게만 띄운다.
      dequeue(payload.url)
      await notify(
        title: "땅콩에서 장소를 찾고 있어요",
        body: "분석이 끝나면 알려드릴게요.",
        onlyWhenEnabled: true
      )
    } catch {
      // 오프라인·시간 초과: 기기 큐에 남겨 앱이 다음에 열릴 때 다시 보낸다.
      await notify(title: "땅콩을 열면 이어서 담아요", body: "연결되면 이 링크를 분석해 드릴게요.")
    }
    close()
  }

  /// 공유를 App Group 에 보관한다. 앱이 다음에 열리면 이 큐를 읽어 다시 보낸다(2차 점검 F3).
  ///
  /// `account_id` 와 `collection_id` 를 함께 적는다(4차 점검). 앱은 로그인한 계정과 같은
  /// 항목만 자동으로 다시 보내고, 다른 계정·로그인 전 항목은 사용자에게 확인한 뒤 보낸다.
  /// 계정을 바꿔 로그인했을 때 남의 링크가 내 지도로 들어오는 일을 막는다.
  private func queue(_ content: SharedContent) {
    guard let defaults = UserDefaults(suiteName: group) else { return }
    var list = (defaults.array(forKey: pendingKey) as? [[String: Any]]) ?? []
    if list.contains(where: { ($0["url"] as? String) == content.url }) { return }
    var item: [String: Any] = [
      "url": content.url,
      "text": content.text,
      "idempotency_key": content.idempotency_key,
      "created_at": Date().timeIntervalSince1970,
    ]
    if let accountId = currentAccountId() { item["account_id"] = accountId }
    if let collectionId = content.folder_id { item["collection_id"] = collectionId }
    list.append(item)
    defaults.set(Array(list.suffix(20)), forKey: pendingKey)
  }

  /// 접수가 끝난 링크는 기기 큐에서 뺀다(앱이 같은 링크를 또 보내지 않게).
  private func dequeue(_ url: String) {
    guard let defaults = UserDefaults(suiteName: group) else { return }
    let list = (defaults.array(forKey: pendingKey) as? [[String: Any]]) ?? []
    let remaining = list.filter { ($0["url"] as? String) != url }
    defaults.set(remaining, forKey: pendingKey)
  }

  // MARK: - 로컬 알림

  /// iOS 상단 배너로만 알린다. 확장에서는 권한 창을 띄울 수 없으므로,
  /// 앱이 이미 받아 둔 알림 권한(`authorized`/`provisional`)이 있을 때만 보낸다.
  ///
  /// `onlyWhenEnabled`면 앱이 키체인에 적어 둔 `acceptedBanner`(기본 false)가 켜져 있을 때만 띄운다.
  private func notify(title: String, body: String, onlyWhenEnabled: Bool = false) async {
    if onlyWhenEnabled, credential()?.acceptedBanner != true { return }
    guard !notified else { return }
    notified = true
    let center = UNUserNotificationCenter.current()
    let settings = await center.notificationSettings()
    guard [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus) else { return }
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.sound = nil
    // 알림을 눌러도 분석 결과 화면이 아니라 앱만 열린다(결과 알림은 서버 푸시가 담당).
    content.userInfo = ["pinmap.share": "accepted"]
    let request = UNNotificationRequest(
      identifier: "pinmap.share.\(receipt)", content: content, trigger: nil
    )
    try? await center.add(request)
  }

  // MARK: - 계정

  /// 이 공유의 주인 계정 id. 앱이 키체인에 적어 둔 `accountId` 를 먼저 보고,
  /// 예전 형식이면 토큰(JWT)의 `sub` 를 읽는다. 둘 다 없으면 nil(로그인 전 공유).
  private func currentAccountId() -> String? {
    guard let credential = credential() else { return nil }
    if let accountId = credential.accountId, !accountId.isEmpty { return accountId }
    return Self.subject(ofJWT: credential.credential)
  }

  /// JWT payload(가운데 조각)만 풀어 `sub` 를 꺼낸다. 서명 검증은 서버가 한다.
  private static func subject(ofJWT token: String) -> String? {
    let parts = token.split(separator: ".")
    guard parts.count == 3 else { return nil }
    var payload = String(parts[1])
      .replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    while payload.count % 4 != 0 { payload += "=" }
    guard let data = Data(base64Encoded: payload),
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    return json["sub"] as? String
  }

  private struct Credential: Decodable {
    let credential: String
    let alerts: Bool
    /// 앱이 함께 적어 두는 계정 id(예전 저장본에는 없을 수 있다).
    let accountId: String?
    /// 접수 배너를 띄울지(12차 S2, 기본 꺼짐 — 예전 저장본에는 없다).
    let acceptedBanner: Bool?
  }

  private func credential() -> Credential? {
    let key = Data("pinmap.ios.share".utf8)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "pinmap-ios-share:no-auth",
      kSecAttrAccount as String: key,
      kSecAttrGeneric as String: key,
      kSecAttrAccessGroup as String: group,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
    return try? JSONDecoder().decode(Credential.self, from: data)
  }

  private struct SharedContent: Codable {
    let url: String
    let text: String
    let idempotency_key: String
    /// 폴더는 공유 시트에서 고르지 않는다(2026-12-07). 앱에서 분석 결과를 저장할 때 고른다.
    let folder_id: String?
  }

  private func content() async -> SharedContent? {
    var links: [URL] = []
    var texts: [String] = []
    for item in extensionContext?.inputItems.compactMap({ $0 as? NSExtensionItem }) ?? [] {
      if let text = item.attributedContentText?.string { texts.append(text) }
      for provider in item.attachments ?? [] {
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
           let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) as? URL {
          links.append(url)
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
           let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) as? String {
          texts.append(text)
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.propertyList.identifier),
           let plist = try? await provider.loadItem(forTypeIdentifier: UTType.propertyList.identifier, options: nil) as? NSDictionary,
           let page = plist[NSExtensionJavaScriptPreprocessingResultsKey] as? NSDictionary,
           let raw = page["baseURI"] as? String, let url = URL(string: raw) {
          links.append(url)
        }
      }
    }
    let caption = texts.joined(separator: "\n")
    if links.isEmpty, let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) {
      links = detector.matches(in: caption, range: NSRange(caption.startIndex..., in: caption)).compactMap(\.url)
    }
    // 2026-12-13 서우 님: "인스타공유도 못받아먹어".
    // 예전에는 공유 시트가 준 웹 링크가 **정확히 1개**가 아니면 실패했다. 그런데 인스타그램은
    // 같은 게시물을 ① URL 첨부(`?igsh=…`) ② 본문 텍스트의 짧은 주소 ③ 웹페이지의 `og:url`
    // 세 갈래로 함께 보내, 추적 파라미터만 달라도 2~3개로 세어져 "게시물 링크를 하나씩"으로 끝났다.
    // 이제 추적 파라미터·`m.`·끝 슬래시를 지워 같은 게시물을 하나로 보고, 그래도 여럿이면
    // 게시물·지도 링크를 고른다.
    guard let link = Self.pickLink(links) else { return nil }
    let text = caption.replacingOccurrences(of: link.absoluteString, with: "").trimmingCharacters(in: .whitespacesAndNewlines)
    return SharedContent(
      url: link.absoluteString,
      text: String(text.prefix(4000)),
      idempotency_key: receipt,
      folder_id: nil
    )
  }

  /// 공유 시트가 준 링크 중 **하나를 고른다**(2026-12-13).
  ///
  /// - 같은 게시물로 보이는 링크(추적 쿼리·호스트 `m.`·끝 슬래시만 다름)는 하나로 친다.
  /// - 그래도 여럿이면 인스타·유튜브·지도처럼 장소가 있을 만한 링크를 고른다.
  /// - 서로 다른 링크뿐이면 nil(사용자에게 '하나씩 공유해 주세요'로 알린다).
  private static func pickLink(_ links: [URL]) -> URL? {
    let web = links.filter {
      ["https", "http"].contains($0.scheme?.lowercased() ?? "") && $0.absoluteString.utf16.count <= 2000
    }
    guard !web.isEmpty else { return nil }
    var seen = Set<String>()
    var unique: [URL] = []
    for link in web {
      let key = canonicalKey(link)
      if seen.insert(key).inserted { unique.append(link) }
    }
    if unique.count == 1 { return unique[0] }
    let hosts = [
      "instagram.com", "instagr.am", "youtube.com", "youtu.be", "tiktok.com",
      "naver.me", "naver.com", "kakao.com", "kko.to", "goo.gl", "maps.app.goo.gl",
    ]
    let placeLink = unique.first { link in
      let candidate = (link.host ?? "").lowercased() + link.path.lowercased()
      return hosts.contains { candidate.contains($0) || link.absoluteString.lowercased().contains($0) }
    }
    return placeLink
  }

  /// 추적 파라미터·`www.`/`m.`·끝 슬래시만 다른 링크를 같은 게시물로 보기 위한 열쇠.
  private static func canonicalKey(_ url: URL) -> String {
    var host = (url.host ?? "").lowercased()
    for prefix in ["www.", "m."] where host.hasPrefix(prefix) {
      host = String(host.dropFirst(prefix.count))
    }
    var path = url.path
    if path.count > 1, path.hasSuffix("/") { path = String(path.dropLast()) }
    return host + path
  }
}
