import Security
import UIKit
import UniformTypeIdentifiers

// TTANGKONG_SHARE_VIEW_CONTROLLER — 이 표식은 plugins/ios-share/withIosShare.cjs 가 확인한다.
// expo-share-intent 의 기본 공유 화면이 마지막에 덮어썼다면 빌드가 멈추고, 조용히 사라지지 않는다.
//
// 2026-12-20: 작은 시트에서 바로 담기 또는 내 폴더를 고르는 경우에만 접수한다.
//
// 2026-12-19 구름이·널 확정(검은 반화면 제거):
//   ① 공유 URL·캡션 추출, 폴더를 고른 뒤에도 계정이 같은지 확인
//   ② App Group 큐(`share.pending.v1` 자리 — 접수별 독립 파일)에 계정(account_id)+접수(receipt UUID)로
//      저장하고, 다시 읽어 저장 성공을 확인 (미전송 항목을 조용히 버리지 않는다)
//   ③ 토큰을 뺀 JSON 본문 임시 파일로 백그라운드 URLSession uploadTask.resume()
//   ④ 링크를 기기에 받은 사실만 안내하고 종료한다. 서버 분석·저장 안내는 본 앱에서 한다.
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
  private var closing = false
  private var committing = false
  private var prepared: SharedContent?
  private var preparedOwner: String?
  private var offeredFolders: Set<String> = []
  private var folderTask: Task<Void, Never>?
  private let sheet = ShareDestinationView(frame: .zero)
  /// 백그라운드 업로드 세션. 확장이 살아 있는 동안 붙잡아 둔다.
  private static var uploadSession: URLSession?

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    view.isOpaque = false
    sheet.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(sheet)
    NSLayoutConstraint.activate([
      sheet.topAnchor.constraint(equalTo: view.topAnchor),
      sheet.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      sheet.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      sheet.trailingAnchor.constraint(equalTo: view.trailingAnchor),
    ])
    sheet.onSelect = { [weak self] folder in self?.select(folder) }
    sheet.onClose = { [weak self] in
      guard let self, !self.committing else { return }
      self.close()
    }
    sheet.setBusy(true)
    sheet.setFolders([], status: "공유한 링크를 확인하고 있어요.")
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    guard !started else { return }
    started = true
    Task { await prepare() }
  }

  private func close() {
    guard !closing else { return }
    closing = true
    folderTask?.cancel()
    extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
  }

  // MARK: - 폴더 선택 및 접수

  private func prepare() async {
    let found = await content()
    guard !closing else { return }
    guard let found else {
      sheet.showFeedback("게시물 링크를 하나씩 공유해 주세요.", isError: true)
      return
    }
    let access = credential()
    prepared = found
    preparedOwner = access.flatMap { Self.owner(of: $0) }
    sheet.setBusy(false)
    guard let access, preparedOwner != nil, !access.credential.isEmpty else {
      sheet.setFolders([], status: "로그인하면 내 폴더도 고를 수 있어요.")
      return
    }
    sheet.setFolders([], status: "내 폴더를 불러오고 있어요.")
    folderTask = Task { [weak self] in
      guard let self else { return }
      let folders = await self.fetchShareFolders(token: access.credential)
      guard !Task.isCancelled, !self.closing, !self.committing else { return }
      self.offeredFolders = Set((folders ?? []).map(\.id))
      self.sheet.setFolders(folders ?? [], status: folders == nil ? "폴더를 불러오지 못했어요. 그냥 담기는 할 수 있어요."
        : folders?.isEmpty == true ? "내 폴더가 없어요. 그냥 담을 수 있어요." : nil)
    }
  }

  /// 기존 앱의 폴더 목록에서 내가 만든 폴더만 최대 세 개 읽는다. 따로 저장하거나 다른 곳에 전달하지 않는다.
  private func fetchShareFolders(token: String) async -> [ShareDestinationView.Folder]? {
    guard let uploadURL = URL(string: api), let host = uploadURL.host,
          uploadURL.scheme == "https", var components = URLComponents(url: uploadURL, resolvingAgainstBaseURL: false) else { return nil }
    components.path = "/api/folders"
    components.query = nil
    guard let url = components.url, url.host == host else { return nil }
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.timeoutIntervalForRequest = 2.5
    configuration.timeoutIntervalForResource = 3.0
    let session = URLSession(configuration: configuration, delegate: FolderRequestDelegate(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 2.5)
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    guard let (data, response) = try? await session.data(for: request),
          (response as? HTTPURLResponse)?.statusCode == 200,
          let result = try? JSONDecoder().decode(FolderList.self, from: data) else { return nil }
    let values = result.items.filter { ($0.is_owner ?? ($0.role == "owner"))
      && !$0.id.isEmpty && !$0.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
      .sorted { ($0.updated_at ?? "") > ($1.updated_at ?? "") }
    var seen = Set<String>()
    let unique = values.filter { seen.insert($0.id).inserted }
    return unique.prefix(3).map { .init(id: $0.id, title: $0.title, emoji: $0.emoji) }
  }

  private struct FolderList: Decodable {
    struct Entry: Decodable {
      let id: String
      let title: String
      let emoji: String?
      let role: String?
      let is_owner: Bool?
      let updated_at: String?
    }
    let items: [Entry]
  }

  /// 다른 호스트로 인증 토큰을 전달하지 않는다.
  private final class FolderRequestDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
      completionHandler(nil)
    }
  }

  private func select(_ folder: String?) {
    guard let prepared, !committing, !closing else { return }
    // 사용자가 고르는 사이 로그인 상태가 바뀌면 이전 계정의 폴더나 링크를 넘기지 않는다.
    let access = credential()
    let owner = access.flatMap { Self.owner(of: $0) }
    guard preparedOwner == owner else {
      self.prepared = nil
      sheet.setBusy(true)
      offeredFolders.removeAll()
      sheet.setFolders([], status: nil)
      sheet.showFeedback("로그인 상태가 바뀌었어요. 닫고 다시 공유해 주세요.", isError: true)
      return
    }
    if let folder, (owner == nil || !offeredFolders.contains(folder)) { return }
    committing = true
    folderTask?.cancel()
    sheet.setBusy(true)
    let hasAuth = access != nil && owner != nil && !(access?.credential.isEmpty ?? true)
    let payload = SharedContent(url: prepared.url, text: prepared.text,
      idempotency_key: prepared.idempotency_key, folder_id: folder)
    guard let key = queue(payload, accountId: owner, state: hasAuth ? "uploading" : "queued") else {
      committing = false
      sheet.setBusy(false)
      sheet.showFeedback("링크를 보관하지 못했어요. 잠시 후 다시 공유해 주세요.", isError: true)
      return
    }
    if let access, let owner, !access.credential.isEmpty, let url = URL(string: api),
       scheduleBackgroundUpload(payload: payload, url: url, token: access.credential, accountId: owner, key: key) {
      // 실제 저장 성공이 아니라 기기에 접수됐다는 의미다.
      finishReceipt("링크를 받았어요")
    } else {
      if hasAuth { markUploadState(key, state: "failed") }
      finishReceipt("기기에 링크를 보관했어요")
    }
  }

  private func finishReceipt(_ message: String) {
    sheet.showFeedback(message, isError: false)
    let delay: UInt64 = UIAccessibility.isVoiceOverRunning ? 1_600_000_000 : 900_000_000
    Task { [weak self] in
      try? await Task.sleep(nanoseconds: delay)
      self?.close()
    }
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
  /// - 링크가 같아도 새 공유에는 새 접수번호를 쓴다. 재시도만 기존 번호를 유지한다.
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
    guard let files = try? manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else { return nil }
    let items = files.filter { $0.pathExtension.lowercased() == "json" }
    guard items.count < maxPendingShares else { return nil }
    let now = Date().timeIntervalSince1970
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
      && decoded.collection_id == item.collection_id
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
