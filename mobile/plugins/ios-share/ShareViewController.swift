import Security
import UIKit
import UniformTypeIdentifiers

// TTANGKONG_SHARE_VIEW_CONTROLLER — 이 표식은 plugins/ios-share/withIosShare.cjs 가 확인한다.
// expo-share-intent 의 기본 공유 화면이 마지막에 덮어썼다면 빌드가 멈추고, 조용히 사라지지 않는다.
final class ShareViewController: UIViewController {
  private let group = "__APP_GROUP__"
  private let api = "__API_BASE_URL__/api/place-analysis-jobs/ios-share"
  private let receipt = UUID().uuidString
  private let titleLabel = UILabel()
  private let detailLabel = UILabel()
  private let closeButton = UIButton(type: .system)
  private let openButton = UIButton(type: .system)
  /// 오프라인·로그아웃 때 보관해 둔 공유 큐(앱이 다음에 열릴 때 이어서 담는다).
  private let pendingKey = "share.pending.v1"
  private let statusImage = UIImageView()
  private let spinner = UIActivityIndicatorView(style: .medium)
  private var started = false

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    titleLabel.font = .preferredFont(forTextStyle: .title3)
    detailLabel.font = .preferredFont(forTextStyle: .subheadline)
    detailLabel.textColor = .secondaryLabel
    for label in [titleLabel, detailLabel] {
      label.numberOfLines = 0
      label.textAlignment = .center
      label.adjustsFontForContentSizeCategory = true
    }
    let statusBadge = UIView()
    statusBadge.backgroundColor = UIColor.systemOrange.withAlphaComponent(0.13)
    statusBadge.layer.cornerRadius = 25
    statusBadge.isAccessibilityElement = false
    statusImage.tintColor = .label
    statusImage.contentMode = .center
    for indicator in [statusImage, spinner] {
      indicator.translatesAutoresizingMaskIntoConstraints = false
      statusBadge.addSubview(indicator)
      NSLayoutConstraint.activate([
        indicator.centerXAnchor.constraint(equalTo: statusBadge.centerXAnchor),
        indicator.centerYAnchor.constraint(equalTo: statusBadge.centerYAnchor),
      ])
    }
    var button = UIButton.Configuration.filled()
    button.title = "닫기"
    button.cornerStyle = .capsule
    button.baseBackgroundColor = .label
    button.baseForegroundColor = .systemBackground
    button.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 28, bottom: 10, trailing: 28)
    closeButton.configuration = button
    closeButton.addTarget(self, action: #selector(close), for: .touchUpInside)

    var secondary = UIButton.Configuration.plain()
    secondary.title = "앱 열기"
    secondary.cornerStyle = .capsule
    secondary.baseForegroundColor = .label
    secondary.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 20, bottom: 8, trailing: 20)
    openButton.configuration = secondary
    openButton.isHidden = true
    openButton.addTarget(self, action: #selector(openApp), for: .touchUpInside)

    let stack = UIStackView(arrangedSubviews: [statusBadge, titleLabel, detailLabel, closeButton, openButton])
    stack.axis = .vertical
    stack.alignment = .center
    stack.spacing = 10
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerXAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerXAnchor),
      stack.centerYAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerYAnchor),
      stack.widthAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.widthAnchor, constant: -48),
      stack.widthAnchor.constraint(lessThanOrEqualToConstant: 360),
      statusBadge.widthAnchor.constraint(equalToConstant: 50),
      statusBadge.heightAnchor.constraint(equalToConstant: 50),
      closeButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
    ])
    show("땅콩에 보내는 중", "", icon: nil, canClose: false)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    guard !started else { return }
    started = true
    Task { await submit() }
  }

  @objc private func close() {
    extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
  }

  @objc private func openApp() {
    // 공유 시트에서 땅콩 앱을 바로 연다(앱이 큐를 이어서 담는다).
    guard let url = URL(string: "pinmap://capture") else { return }
    var responder: UIResponder? = self
    while let current = responder {
      if let application = current as? UIApplication {
        application.open(url, options: [:], completionHandler: nil)
        return
      }
      responder = current.next
    }
    extensionContext?.open(url, completionHandler: nil)
  }

  /// 공유를 App Group 에 보관한다. 앱이 다음에 열리면 이 큐를 읽어 다시 보낸다(2차 점검 F3).
  ///
  /// `account_id` 와 `collection_id` 를 함께 적는다(4차 점검). 앱은 로그인한 계정과 같은
  /// 항목만 자동으로 다시 보내고, 다른 계정·로그인 전 항목은 사용자에게 확인한 뒤 보낸다.
  /// 계정을 바꿔 로그인했을 때 남의 링크가 내 지도로 들어오는 일을 막는다.
  private func queue(_ content: SharedContent) {
    guard let defaults = UserDefaults(suiteName: group) else { return }
    var list = (defaults.array(forKey: pendingKey) as? [[String: Any]]) ?? []
    // 같은 링크를 여러 번 보관하지 않는다.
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

  private func show(_ title: String, _ detail: String, icon: String? = "exclamationmark", canClose: Bool = true) {
    titleLabel.text = title
    detailLabel.text = detail
    detailLabel.isHidden = detail.isEmpty
    statusImage.image = icon.flatMap { UIImage(systemName: $0, withConfiguration: UIImage.SymbolConfiguration(pointSize: 22, weight: .semibold)) }
    if icon == nil { spinner.startAnimating() }
    else { spinner.stopAnimating() }
    closeButton.isHidden = !canClose
    UIAccessibility.post(notification: .announcement, argument: [title, detail].joined(separator: " "))
  }

  private func showQueued(_ title: String, _ detail: String) {
    show(title, detail, icon: nil, canClose: true)
    spinner.stopAnimating()
    statusImage.image = UIImage(systemName: "tray.and.arrow.down.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 22, weight: .semibold))
    openButton.isHidden = false
  }

  private struct Credential: Decodable {
    let credential: String
    let alerts: Bool
    /// 앱이 함께 적어 두는 계정 id(예전 저장본에는 없을 수 있다).
    let accountId: String?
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

  private struct SharedContent: Encodable {
    let url: String
    let text: String
    let idempotency_key: String
    /// 공유 시트에서 바로 고른 폴더(선택). 분석이 끝나면 그 폴더에 담긴다.
    let folder_id: String?
  }

  private struct FolderList: Decodable {
    struct Item: Decodable {
      let id: String
      let title: String
    }
    let items: [Item]
  }

  /// 앱과 같은 계정 토큰(App Group)으로 내 폴더 목록을 읽는다. 실패하면 빈 목록(폴더 없이 보낸다).
  private func folders(_ token: String) async -> [FolderList.Item] {
    guard let url = URL(string: "__API_BASE_URL__/api/place-analysis-jobs/ios-share/folders") else { return [] }
    var request = URLRequest(url: url, timeoutInterval: 6)
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    guard let (data, response) = try? await URLSession.shared.data(for: request),
          let http = response as? HTTPURLResponse, http.statusCode == 200,
          let list = try? JSONDecoder().decode(FolderList.self, from: data) else { return [] }
    return Array(list.items.prefix(6))
  }

  /// 공유 시트 안에서 폴더를 고른다. '폴더 없이 보내기'는 nil.
  private func pickFolder(_ folders: [FolderList.Item]) async -> String? {
    await withCheckedContinuation { continuation in
      DispatchQueue.main.async {
        let alert = UIAlertController(
          title: "어느 폴더에 담을까요?",
          message: "지금 고르면 분석이 끝난 뒤 그 폴더에 담아요.",
          preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "폴더 없이 보내기", style: .cancel) { _ in
          continuation.resume(returning: nil)
        })
        for folder in folders {
          alert.addAction(UIAlertAction(title: folder.title, style: .default) { _ in
            continuation.resume(returning: folder.id)
          })
        }
        alert.popoverPresentationController?.sourceView = self.view
        alert.popoverPresentationController?.sourceRect = CGRect(
          x: self.view.bounds.midX, y: self.view.bounds.midY, width: 1, height: 1
        )
        self.present(alert, animated: true)
      }
    }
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
    let webLinks = Set(links.filter { ["https", "http"].contains($0.scheme?.lowercased() ?? "") })
    guard webLinks.count == 1, let link = webLinks.first, link.absoluteString.utf16.count <= 2000 else { return nil }
    let text = caption.replacingOccurrences(of: link.absoluteString, with: "").trimmingCharacters(in: .whitespacesAndNewlines)
    return SharedContent(
      url: link.absoluteString,
      text: String(text.prefix(4000)),
      idempotency_key: receipt,
      folder_id: nil
    )
  }

  private func submit() async {
    guard let found = await content(), let url = URL(string: api) else {
      show("보낼 링크를 확인해 주세요", "게시물 링크를 하나씩 공유해 주세요.")
      return
    }
    // 로그인 전이면 보관해 두고 앱에서 이어서 담게 한다(2차 점검 F3).
    guard let access = credential() else {
      queue(SharedContent(url: found.url, text: found.text, idempotency_key: found.idempotency_key, folder_id: nil))
      showQueued("공유를 담아 뒀어요", "땅콩을 열고 로그인하면 이 링크를 이어서 담아요.")
      return
    }
    // 폴더 목록을 읽어 바로 고르게 한다(읽지 못하면 폴더 없이 보낸다).
    let available = await folders(access.credential)
    let folderId = available.isEmpty ? nil : await pickFolder(available)
    let content = SharedContent(
      url: found.url, text: found.text, idempotency_key: found.idempotency_key, folder_id: folderId
    )
    var request = URLRequest(url: url, timeoutInterval: 20)
    request.httpMethod = "POST"
    request.setValue("Bearer \(access.credential)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    do {
      request.httpBody = try JSONEncoder().encode(content)
      let (_, response) = try await URLSession.shared.data(for: request)
      guard let http = response as? HTTPURLResponse, [200, 202].contains(http.statusCode) else {
        let expired = (response as? HTTPURLResponse)?.statusCode == 401
        // 로그인이 만료됐거나 서버가 잠시 거절해도 링크를 잃지 않게 보관한다(앱이 재전송).
        queue(content)
        showQueued(
          "공유를 담아 뒀어요",
          expired ? "땅콩을 열고 다시 로그인하면 이 링크를 이어서 담아요." : "땅콩을 열면 이 링크를 이어서 담아요."
        )
        return
      }
      if http.statusCode == 200 {
        show("이미 보낸 링크예요", "땅콩의 분석 결과에서 확인하세요.", icon: "checkmark", canClose: false)
      } else {
        show("땅콩에 링크를 보냈어요", access.alerts ? "분석이 끝나면 알려드릴게요." : "땅콩의 분석 결과에서 확인하세요.", icon: "checkmark", canClose: false)
      }
      try? await Task.sleep(nanoseconds: 1_600_000_000)
      close()
    } catch {
      // 오프라인·시간 초과: 링크를 보관해 앱이 다음에 열릴 때 다시 보내게 한다(F3).
      queue(content)
      showQueued("인터넷이 없어 담아 뒀어요", "땅콩을 열면 연결될 때 이 링크를 이어서 담아요.")
    }
  }
}
