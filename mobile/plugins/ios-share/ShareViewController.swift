import Security
import UIKit
import UniformTypeIdentifiers
import UserNotifications

// TTANGKONG_SHARE_VIEW_CONTROLLER — 이 표식은 plugins/ios-share/withIosShare.cjs 가 확인한다.
// expo-share-intent 의 기본 공유 화면이 마지막에 덮어썼다면 빌드가 멈추고, 조용히 사라지지 않는다.
//
// 2026-12-07 서우 님 확정: 공유를 누르면 **폴더 선택도, 전체 화면 완료 창도 없이** 곧바로
// 접수(또는 기기 큐 보관)하고 창을 닫는다. 사용자에게는 iOS 상단 알림 배너로만 알린다.
//
// 2026-12-19 구름이·널 확정(검은 반화면 제거):
//   ① 공유 URL·캡션 추출, 키체인은 **한 번만** 읽어 계정·인증 일치 확인
//   ② App Group 큐(`share.pending.v1` 자리 — 접수별 독립 파일)에 계정(account_id)+접수(receipt UUID)로
//      저장하고, 다시 읽어 저장 성공을 확인 (미전송 항목을 조용히 버리지 않는다)
//   ③ 토큰을 뺀 JSON 본문 임시 파일로 백그라운드 URLSession uploadTask.resume()
//   ④ 서버 응답을 기다리지 않고 completeRequest — 성공 경로만 즉시 닫는다
//
//   응답(200/202 + job_id) 확인과 큐 정리는 본 앱(ShareUploadBackgroundSubscriber)이 맡는다.
//   확장은 응답을 볼 수 없으므로 큐를 지우지 않는다. 실패·오프라인·강제종료면 큐에 남아
//   앱이 같은 idempotency_key로 다시 보낸다(서버가 owner·링크·캡션으로 중복을 거른다).
//   큐가 접수별 독립 파일이라 확장과 본 앱이 동시에 읽고 써도 서로의 항목을 덮어쓰지 않는다.
final class ShareViewController: UIViewController {
  private let group = "__APP_GROUP__"
  private let api = "__API_BASE_URL__/api/place-analysis-jobs/ios-share"
  private let receipt = UUID().uuidString
  /// 접수별 독립 파일을 두는 App Group 컨테이너 안 폴더(본 앱 TtangkongWidgetModule 과 같은 경로).
  private let pendingDirectoryPath = "Library/Application Support/ios-share/pending"
  /// 처리되지 않은 공유는 20건까지 보관한다. 넘치면 오래된 항목을 버리지 않고 저장 실패로 알린다.
  private let maxPendingShares = 20
  private var started = false
  /// 알림을 이미 띄웠는지(확장이 두 번 뜨는 경우 중복 안내를 막는다).
  private var notified = false
  /// 백그라운드 업로드 세션. 확장이 살아 있는 동안 붙잡아 둔다(전송 자체는 시스템이 이어 간다).
  private static var uploadSession: URLSession?
  /// 저장 실패·용량 초과 때만 잠깐 보여 주는 안내(성공 경로에서는 보이지 않는다).
  private let failureLabel = UILabel()
  /// 저장 실패 안내를 본 뒤 사용자가 직접 닫는 버튼.
  private let dismissButton = UIButton(type: .system)

  override func viewDidLoad() {
    super.viewDidLoad()
    // 화면을 그리지 않는다. 시트가 닫히는 동안 빈 검은 바탕이 멈춰 보이지 않게 완전히 감춘다.
    view.backgroundColor = .clear
    view.isOpaque = false
    view.isHidden = true
    failureLabel.translatesAutoresizingMaskIntoConstraints = false
    failureLabel.textAlignment = .center
    failureLabel.numberOfLines = 0
    failureLabel.font = .preferredFont(forTextStyle: .body)
    failureLabel.textColor = .label
    view.addSubview(failureLabel)
    dismissButton.setTitle("닫기", for: .normal)
    dismissButton.addTarget(self, action: #selector(dismissTapped), for: .touchUpInside)
    dismissButton.translatesAutoresizingMaskIntoConstraints = false
    dismissButton.isHidden = true
    view.addSubview(dismissButton)
    NSLayoutConstraint.activate([
      failureLabel.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -20),
      failureLabel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
      failureLabel.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
      dismissButton.topAnchor.constraint(equalTo: failureLabel.bottomAnchor, constant: 16),
      dismissButton.centerXAnchor.constraint(equalTo: view.centerXAnchor),
    ])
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
    // 키체인은 여기서 한 번만 읽는다(계정·인증 일치 확인).
    let access = credential()
    let owner = access.flatMap { Self.owner(of: $0) }
    let hasAuth = access != nil && owner != nil && !(access?.credential.isEmpty ?? true)
    let payload = SharedContent(
      url: found.url, text: found.text, idempotency_key: found.idempotency_key, folder_id: nil
    )
    // 계정+receipt UUID 로 먼저 보관하고 다시 읽어 저장 성공을 확인한다.
    // 저장 실패·용량 초과는 조용히 닫지 않는다 — 시트에 실패 안내를 띄우고 시트를 유지한다(성공 경로만 즉시 종료).
    guard let key = queue(payload, accountId: owner, state: hasAuth ? "uploading" : "queued") else {
      showFailure("지금은 공유를 저장하지 못했어요. 잠시 후 다시 공유해 주세요.")
      return
    }
    // 로그인 전이거나 계정을 확인할 수 없으면 보관만 하고 앱에서 확인·재전송한다.
    guard let access, let owner, !access.credential.isEmpty else {
      await notify(title: "땅콩을 열면 이어서 담아요", body: "로그인하면 이 링크를 분석해 드릴게요.")
      close()
      return
    }
    guard let url = URL(string: api) else {
      markUploadState(key, state: "failed")
      await notify(title: "땅콩을 열면 이어서 담아요", body: "분석 서버 주소를 확인해 주세요.")
      close()
      return
    }
    let upload = SharedContent(url: payload.url, text: payload.text, idempotency_key: key, folder_id: nil)
    if scheduleBackgroundUpload(payload: upload, url: url, token: access.credential, accountId: owner, key: key) {
      // 접수 확인(200/202 + job_id)은 본 앱이 받는다. 확인 전에는 성공 알림을 띄우지 않고 바로 닫는다.
      close()
      return
    }
    // 백그라운드 업로드를 등록하지 못해도 위 큐에 남아 앱이 열릴 때 다시 보낸다.
    markUploadState(key, state: "failed")
    await notify(title: "땅콩을 열면 이어서 담아요", body: "연결되면 이 링크를 분석해 드릴게요.")
    close()
  }

  /// 보관 실패(용량 초과 포함)는 조용히 닫지 않는다 — 시트에 실패 안내를 보여 주고 시트를 유지한다.
  /// 사용자가 '닫기'를 누를 때만 close() 한다.
  private func showFailure(_ message: String) {
    view.isHidden = false
    view.backgroundColor = .systemBackground
    failureLabel.text = message
    dismissButton.isHidden = false
  }

  @objc private func dismissTapped() {
    close()
  }

  // MARK: - 백그라운드 전송

  /// 서버로의 전송을 시스템 백그라운드 세션(`nsurlsessiond`)에 맡긴다(2026-12-19).
  ///
  /// - 응답을 기다리지 않는다. `task.resume()` 직후 창을 닫아도 전송은 시스템 데몬이 이어 간다.
  /// - 확장은 응답을 볼 수 없으므로 큐 파일을 지우지 않는다. 본 앱의
  ///   `ShareUploadBackgroundSubscriber` 가 200/202 + `job_id` 를 확인한 때만, 작업 설명에 적은
  ///   `account_id`+`idempotency_key`(receipt)와 큐 항목이 모두 맞을 때 그 파일을 지운다.
  /// - 인증 토큰은 요청 헤더에만 넣는다 — 본문 파일·큐·작업 설명 어디에도 적지 않는다.
  private func scheduleBackgroundUpload(
    payload: SharedContent, url: URL, token: String, accountId: String, key: String
  ) -> Bool {
    guard let body = try? JSONEncoder().encode(payload), let file = uploadFileURL(key) else { return false }
    do {
      try body.write(to: file, options: .atomic)
    } catch {
      return false
    }
    let config = URLSessionConfiguration.background(withIdentifier: "\(group).ios-share.upload")
    // App Group 컨테이너를 공유해야 확장이 끝난 뒤에도 시스템 데몬이 전송을 이어 간다.
    config.sharedContainerIdentifier = group
    // 본 앱이 백그라운드에서 완료 이벤트(`handleEventsForBackgroundURLSession`)로 깨어나
    // 접수 배너를 바로 띄울 수 있게 `true`로 둔다(니오 교차 확인 1번).
    config.sessionSendsLaunchEvents = true
    config.isDiscretionary = false

    var request = URLRequest(url: url, timeoutInterval: 10)
    request.httpMethod = "POST"
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")

    let session: URLSession
    if let existing = Self.uploadSession {
      session = existing
    } else {
      let delegate = ShareUploadSessionDelegate { [weak self] failedKey in
        self?.markUploadState(failedKey, state: "failed")
      } onInvalidated: {
        Self.uploadSession = nil
      }
      Self.uploadDelegate = delegate
      let created = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
      Self.uploadSession = created
      session = created
    }
    let task = session.uploadTask(with: request, fromFile: file)
    task.taskDescription = Self.taskMeta(accountId: accountId, key: key)
    task.resume()
    return true
  }

  /// 백그라운드 세션 델리게이트.
  /// 본 앱이 아직 세션을 붙잡고 있어 `NSURLErrorBackgroundSessionInUseByAnotherProcess` 등으로
  /// 확장의 업로드가 즉시 실패하면, 큐 항목을 `failed`로 표시해 앱 재전송이 바로 이어받게 한다(니오 교차 확인 2번).
  private static var uploadDelegate: ShareUploadSessionDelegate?

  private final class ShareUploadSessionDelegate: NSObject, URLSessionTaskDelegate {
    private let onTaskFailed: (String) -> Void
    private let onInvalidated: () -> Void

    init(onTaskFailed: @escaping (String) -> Void, onInvalidated: @escaping () -> Void) {
      self.onTaskFailed = onTaskFailed
      self.onInvalidated = onInvalidated
    }

    func urlSession(_ session: URLSession, didBecomeInvalidWithError error: Error?) {
      onInvalidated()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
      guard error != nil,
            let description = task.taskDescription,
            let data = description.data(using: .utf8),
            let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let key = object["idempotency_key"] as? String, !key.isEmpty else { return }
      onTaskFailed(key)
    }
  }

  /// 완료 이벤트에서 큐 항목을 찾기 위한 작업 설명(계정 + receipt). 인증 토큰은 넣지 않는다.
  private static func taskMeta(accountId: String, key: String) -> String? {
    let object: [String: String] = ["account_id": accountId, "idempotency_key": key]
    guard let data = try? JSONSerialization.data(withJSONObject: object) else { return nil }
    return String(data: data, encoding: .utf8)
  }

  /// 백그라운드 업로드가 읽을 임시 JSON 파일(App Group 컨테이너의 Caches).
  /// 백그라운드 세션은 전송이 시작될 때 파일을 읽으므로 넘긴 파일은 지우지 않는다.
  /// 아주 오래된(7일 넘은) 임시 파일만 새 공유 때 정리한다.
  private func uploadFileURL(_ key: String) -> URL? {
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
      return nil
    }
    let directory = container.appendingPathComponent("Library/Caches/ios-share-uploads", isDirectory: true)
    let manager = FileManager.default
    do {
      try manager.createDirectory(at: directory, withIntermediateDirectories: true)
    } catch {
      return nil
    }
    if let old = try? manager.contentsOfDirectory(
      at: directory, includingPropertiesForKeys: [.contentModificationDateKey]
    ) {
      let cutoff = Date().addingTimeInterval(-7 * 24 * 3600)
      for item in old {
        let modified = (try? item.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date()
        if modified < cutoff { try? manager.removeItem(at: item) }
      }
    }
    return directory.appendingPathComponent("\(key).json")
  }

  // MARK: - 기기 큐 (접수별 독립 파일)

  private struct PendingItem: Codable {
    let url: String
    var text: String
    let idempotency_key: String
    var account_id: String?
    var collection_id: String?
    let created_at: Double
    var updated_at: Double
    var upload_state: String
  }

  private func pendingDirectory() -> URL? {
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
      return nil
    }
    return container.appendingPathComponent(pendingDirectoryPath, isDirectory: true)
  }

  /// 공유를 App Group 에 보관한다(접수별 독립 파일 — 확장과 본 앱이 동시에 써도 덮어쓰지 않는다).
  ///
  /// - 같은 링크를 같은 계정으로 다시 공유하면 그 접수(receipt) 항목을 재사용한다(같은 핀 1개).
  /// - 빈자리가 없으면 오래된 항목을 버리지 않고 `nil`(저장 실패)을 돌려준다.
  /// - 저장 뒤 파일을 다시 읽어 같은 receipt·url·account 로 남았는지 확인한 때만 성공이다.
  private func queue(_ content: SharedContent, accountId: String?, state: String) -> String? {
    guard let directory = pendingDirectory() else { return nil }
    let manager = FileManager.default
    do {
      try manager.createDirectory(at: directory, withIntermediateDirectories: true)
    } catch {
      return nil
    }
    let files = (try? manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
    var items: [PendingItem] = []
    for file in files where file.pathExtension.lowercased() == "json" {
      if let data = try? Data(contentsOf: file), let item = try? JSONDecoder().decode(PendingItem.self, from: data) {
        items.append(item)
      }
    }
    let now = Date().timeIntervalSince1970
    if let existing = items.first(where: { $0.url == content.url && ($0.account_id ?? "") == (accountId ?? "") }) {
      var item = existing
      item.text = content.text
      item.updated_at = now
      item.upload_state = state
      return writeItem(item, directory: directory) ? item.idempotency_key : nil
    }
    guard items.count < maxPendingShares else { return nil }
    let item = PendingItem(
      url: content.url, text: content.text, idempotency_key: content.idempotency_key,
      account_id: accountId, collection_id: content.folder_id, created_at: now, updated_at: now,
      upload_state: state
    )
    return writeItem(item, directory: directory) ? item.idempotency_key : nil
  }

  /// 파일로 쓰고 **다시 읽어 확인**한다 — 쓰기가 실제로 남았는지 못 보면 성공이라 하지 않는다.
  private func writeItem(_ item: PendingItem, directory: URL) -> Bool {
    let file = directory.appendingPathComponent("\(item.idempotency_key).json")
    guard let data = try? JSONEncoder().encode(item) else { return false }
    do {
      try data.write(to: file, options: .atomic)
    } catch {
      return false
    }
    guard let saved = try? Data(contentsOf: file),
          let decoded = try? JSONDecoder().decode(PendingItem.self, from: saved) else { return false }
    return decoded.idempotency_key == item.idempotency_key
      && decoded.url == item.url
      && (decoded.account_id ?? "") == (item.account_id ?? "")
  }

  /// 업로드를 맡기지 못했을 때 앱 재전송이 이어 받도록 상태만 바꾼다.
  private func markUploadState(_ key: String, state: String) {
    guard let directory = pendingDirectory() else { return }
    let file = directory.appendingPathComponent("\(key).json")
    guard let data = try? Data(contentsOf: file),
          var item = try? JSONDecoder().decode(PendingItem.self, from: data) else { return }
    item.updated_at = Date().timeIntervalSince1970
    item.upload_state = state
    _ = writeItem(item, directory: directory)
  }

  // MARK: - 로컬 알림

  /// iOS 상단 배너로만 알린다. 확장에서는 권한 창을 띄울 수 없으므로,
  /// 앱이 이미 받아 둔 알림 권한(`authorized`/`provisional`)이 있을 때만 보낸다.
  private func notify(title: String, body: String) async {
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

  /// 자격 증명의 주인 계정 id. 앱이 적어 둔 `accountId` 를 먼저 보고,
  /// 예전 형식이면 토큰(JWT)의 `sub` 를 읽는다. 둘 다 없으면 nil(계정 확인 불가).
  private static func owner(of credential: Credential) -> String? {
    if let accountId = credential.accountId?.trimmingCharacters(in: .whitespacesAndNewlines), !accountId.isEmpty {
      return accountId
    }
    guard let subject = subject(ofJWT: credential.credential), !subject.isEmpty else { return nil }
    return subject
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
    /// 접수 배너를 띄울지(12차 S2, #186부터 기본 켜짐 — 판정은 본 앱의 완료 처리에서만 하고, 확장은 값을 읽지 않는다).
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
