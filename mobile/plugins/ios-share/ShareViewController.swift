import Security
import UIKit
import UniformTypeIdentifiers
import UserNotifications

// TTANGKONG_SHARE_VIEW_CONTROLLER — 이 표식은 plugins/ios-share/withIosShare.cjs 가 확인한다.
// expo-share-intent 의 기본 공유 화면이 마지막에 덮어썼다면 빌드가 멈추고, 조용히 사라지지 않는다.
//
// 2026-12-07 서우 님 확정: 전체 화면 완료 창은 두지 않고, 접수한 뒤 창을 닫는다.
// 2026-12-19 구름이·널 확정(검은 반화면 제거):
//   ① 공유 URL·캡션 추출, 키체인은 **한 번만** 읽어 계정·인증 일치 확인
//   ② App Group 큐(접수별 독립 파일)에 계정(account_id)+접수(receipt UUID)로 저장하고,
//      다시 읽어 저장 성공을 확인 (미전송 항목을 조용히 버리지 않는다)
//   ③ 토큰을 뺀 JSON 본문 임시 파일로 백그라운드 URLSession uploadTask.resume()
//   ④ 서버 응답을 기다리지 않고 completeRequest — 성공 경로만 즉시 닫는다
//
// 2026-12-21 서우 님 확정(쏙핀 스타일 폴더 선택 시트):
//   - 검은 반화면은 iOS 26 의 공유 확장 시트 배경이 호스트 앱에 그려지는 불투명 판이라
//     `view.backgroundColor = .clear`·`view.isHidden` 으로는 사라지지 않았다.
//   - 대신 공유 시트를 **항상 흰색**으로 칠하고(다크 모드에서도 라이트 고정),
//     상단 그랩바·`닫기`·제목·`앱에서 열기`·`+ 새 폴더 만들기`·폴더 목록(장소 수·최근 배지)을
//     그린다. 폴더를 누르면 위 ②③④를 그대로 밟고(고른 폴더 `folder_id`, 새 폴더 이름
//     `new_folder_name` 포함) 바로 닫는다.
//   - 폴더 목록은 본 앱이 App Group(`Library/Application Support/ios-share/folders.json`)에
//     동기화한 캐시를 먼저 그리고, 로그인 상태면 공유 전용 토큰으로 서버의 최신 목록을
//     짧게 확인한다. 캐시가 없거나 서버가 느려도 `내 장소에 저장`·`새 폴더 만들기`는 된다.
//
// 2026-12-25 서우 님 제보(헤더 아래 20pt만 보이고 나머지 흰 화면):
//   - iOS 26 은 공유 확장의 뷰를 **내용의 Auto Layout 높이**만큼만 잡는다. 빈 `UIScrollView` 는
//     높이에 아무것도 기여하지 않아 본문 높이가 0으로 붕괴했고, 그 밖은 호스트 시트의 흰 배경이었다.
//   - 게다가 iOS 26 의 공유 시트는 호스트가 large detent 하나로만 그리므로, 확장 쪽에서 시트 높이를
//     줄일 수 없다(detents 를 바꿔도 반영되지 않는다 — Apple Frameworks Engineer 답변).
//   - 그래서 확장 Info.plist 에 `NSExtensionShareWantsFullScreenPresentation = true`(withIosShare.cjs)로
//     전체 화면을 받고, 어두운 배경 위에 **키보드 높이(화면의 약 41%, 최대 360pt)의 하단 카드**를 직접 그린다.
//     카드 높이는 내용을 따라가되 최대에서 멈추고, 남는 폴더 목록은 카드 안에서 스크롤한다.
//
// 2026-12-25 서우 님 제보 2(글씨 위치가 이상하고 위쪽 빈 공간이 크다):
//   - 카드 안 스크롤 내용을 담는 `stack` 에 `translatesAutoresizingMaskIntoConstraints = false` 가 빠져
//     있었다. 자동 크기 조절 제약(frame 0×0)이 stack 을 0 높이로 잡아 스크롤 내용이 통째로 사라지고,
//     제목 레이블이 남는 높이를 다 차지해 글자가 아래로 처지고 부제와 `내 장소에 저장` 사이가 벌어졌다.
//   - 이제 stack 을 Auto Layout 으로 묶고, 카드 최소 높이(300pt)를 없애 내용 높이에 맞춰 촘촘하게 올린다.
//     그랩바 바로 아래(14pt)에 헤더, 헤더 바로 아래(4pt)에 부제를 붙인다.
//   - `닫기`·`앱에서 열기` 는 `UIButton(type: .custom)` + 밑줄 없는 글자 속성으로 그려
//     iOS 26 의 밑줄·파란 링크 모양을 없앴다.
//
//   알림 3단계(2026-12-25 서우 님):
//     ① 공유 접수 직후(이 확장): `현재 장소를 분석하는 중입니다` 로컬 배너
//     ② 장소 확인·자동 저장 / 확인 필요 / ③ 찾지 못함: 서버 푸시(analysis_push.py) 또는 앱 JS 알림
//   본 앱의 완료 처리(ShareUploadBackgroundSubscriber)는 더 이상 접수 배너를 따로 띄우지 않는다(중복 방지).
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
  /// 본 앱이 동기화해 둔 폴더 목록 캐시(본 앱 TtangkongWidgetModule.setShareFolders 와 같은 경로).
  private let foldersCachePath = "Library/Application Support/ios-share/folders.json"
  /// 처리되지 않은 공유는 20건까지 보관한다. 넘치면 오래된 항목을 버리지 않고 저장 실패로 알린다.
  private let maxPendingShares = 20
  private var started = false
  /// 알림을 이미 띄웠는지(확장이 두 번 뜨는 경우 중복 안내를 막는다).
  private var notified = false
  private var closing = false
  private var committing = false
  /// 링크 추출이 끝난 공유 내용(폴더는 사용자가 고른 뒤에 붙인다).
  private var prepared: SharedContent?
  /// 키체인은 한 번만 읽고 여기 담아 둔다(로그인·계정 확인).
  private var access: Credential?
  private var owner: String?
  private var fetchTask: Task<Void, Never>?
  /// 백그라운드 업로드 세션. 확장이 살아 있는 동안 붙잡아 둔다(전송 자체는 시스템이 이어 간다).
  private static var uploadSession: URLSession?
  /// 백그라운드 세션 델리게이트. 본 앱이 아직 세션을 붙잡고 있어 업로드가 즉시 실패하면
  /// 큐 항목을 `failed` 로 표시해 앱 재전송이 바로 이어받게 한다(니오 교차 확인 2번).
  private static var uploadDelegate: ShareUploadSessionDelegate?
  private let sheet = ShareSheetView(frame: .zero)

  override func viewDidLoad() {
    super.viewDidLoad()
    // 2026-12-21: 폰이 다크 모드여도 공유 시트는 늘 흰색이다(검은 반화면 제거·서우 님 시안).
    // 2026-12-25: 전체 화면(Info.plist 키) 위에 어두운 배경 + 흰 카드를 직접 그리므로 루트는 투명하다.
    overrideUserInterfaceStyle = .light
    view.backgroundColor = .clear
    sheet.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(sheet)
    NSLayoutConstraint.activate([
      sheet.topAnchor.constraint(equalTo: view.topAnchor),
      sheet.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      sheet.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      sheet.trailingAnchor.constraint(equalTo: view.trailingAnchor),
    ])
    sheet.onClose = { [weak self] in self?.close() }
    sheet.onOpenApp = { [weak self] in self?.openAppTapped() }
    sheet.onNewFolder = { [weak self] in self?.promptNewFolder() }
    sheet.onSelect = { [weak self] folderId in
      self?.accept(folderId: folderId, newFolderName: nil, openApp: false)
    }
    sheet.setBusy(true)
    sheet.setStatus("공유한 링크를 확인하고 있어요.")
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
    fetchTask?.cancel()
    extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
  }

  // MARK: - 준비 (링크 추출·계정 확인·폴더 목록)

  private func prepare() async {
    let found = await content()
    guard !closing else { return }
    guard let found else {
      sheet.setStatus(nil)
      sheet.showError("게시물 링크를 하나씩 공유해 주세요.")
      return
    }
    // 키체인은 여기서 한 번만 읽는다(계정·인증 일치 확인).
    let cred = credential()
    let account = cred.flatMap { Self.owner(of: $0) }
    prepared = found
    access = cred
    owner = account
    sheet.setBusy(false)
    sheet.setStatus(nil)

    // 1) 본 앱이 App Group 에 동기화해 둔 폴더 목록을 먼저 그린다(즉시 표시).
    let cached = cachedFolders(for: account)
    if !cached.isEmpty { sheet.setFolders(viewFolders(cached)) }

    guard let cred, let account, !cred.credential.isEmpty else {
      sheet.setStatus(cached.isEmpty ? "로그인하면 내 폴더도 고를 수 있어요." : nil)
      return
    }
    // 2) 공유 전용 토큰으로 서버의 최신 폴더 목록을 짧게 확인한다(캐시가 없을 때만 '불러오는 중' 표시).
    if cached.isEmpty { sheet.setStatus("폴더를 불러오는 중…") }
    fetchTask = Task { [weak self] in
      guard let self else { return }
      let remote = await self.fetchFolders(token: cred.credential)
      guard !Task.isCancelled, !self.closing, !self.committing else { return }
      if let remote {
        self.sheet.setFolders(self.mergeFolders(remote: remote, cached: cached))
        self.sheet.setStatus(remote.isEmpty ? "아직 폴더가 없어요. 새 폴더를 만들거나 내 장소에 바로 저장할 수 있어요." : nil)
      } else if cached.isEmpty {
        self.sheet.setStatus("폴더를 불러오지 못했어요. 내 장소에 바로 저장할 수 있어요.")
      }
    }
  }

  /// 폴더를 고르거나 `앱에서 열기`·`새 폴더 만들기`를 눌렀을 때: 큐에 먼저 보관하고
  /// 백그라운드 업로드를 건 뒤 바로 창을 닫는다(성공 경로).
  private func accept(folderId: String?, newFolderName: String?, openApp: Bool) {
    guard let prepared, !committing, !closing else { return }
    committing = true
    fetchTask?.cancel()
    sheet.setBusy(true)
    let payload = SharedContent(
      url: prepared.url, text: prepared.text, idempotency_key: prepared.idempotency_key,
      folder_id: folderId, new_folder_name: newFolderName
    )
    let token = access?.credential ?? ""
    let hasAuth = access != nil && owner != nil && !token.isEmpty
    // 계정+receipt UUID 로 먼저 보관하고 다시 읽어 저장 성공을 확인한다.
    // 저장 실패·용량 초과는 조용히 닫지 않는다 — 시트에 실패 안내를 띄우고 시트를 유지한다.
    guard let key = queue(payload, accountId: owner, state: hasAuth ? "uploading" : "queued") else {
      committing = false
      sheet.setBusy(false)
      sheet.showError("지금은 공유를 저장하지 못했어요. 잠시 후 다시 공유해 주세요.")
      return
    }
    let upload = SharedContent(
      url: payload.url, text: payload.text, idempotency_key: key,
      folder_id: payload.folder_id, new_folder_name: payload.new_folder_name
    )
    if hasAuth, let account = owner, let url = URL(string: api),
       scheduleBackgroundUpload(payload: upload, url: url, token: token, accountId: account, key: key) {
      // 접수 확인(200/202 + job_id)은 본 앱이 받는다. 응답을 기다리지 않고 바로 닫는다.
      // 2026-12-25 서우 님 3단계 알림 ①: 공유를 접수한 직후 "현재 장소를 분석하는 중입니다" 배너를
      // 먼저 예약하고 닫는다(알림 권한이 없거나 설정에서 끈 경우는 조용히 건너뛴다).
      let banner = analyzingBannerEnabled
      Task { [weak self] in
        guard let self else { return }
        if banner { await self.notifyAnalyzing() }
        if openApp { self.openApp() }
        self.close()
      }
      return
    }
    // 로그인 전이거나 백그라운드 업로드를 등록하지 못해도 위 큐에 남아 앱이 열릴 때 다시 보낸다.
    if hasAuth { markUploadState(key, state: "failed") }
    if openApp { self.openApp() }
    let title = "땅콩을 열면 이어서 담아요"
    let body = hasAuth ? "연결되면 이 링크를 분석해 드릴게요." : "로그인하면 이 링크를 분석해 드릴게요."
    Task { [weak self] in
      await self?.notify(title: title, body: body)
      self?.close()
    }
  }

  /// `앱에서 열기`: 기본(폴더 없이)으로 접수하고 땅콩 앱의 받은 링크 화면을 연다.
  private func openAppTapped() {
    guard !committing, !closing else { return }
    guard prepared != nil else { return }
    accept(folderId: nil, newFolderName: nil, openApp: true)
  }

  /// 땅콩 앱 열기 — 확장에는 UIApplication.shared 가 없어 응답자 사슬에서 찾아 연다
  /// (expo-share-intent 의 redirectToHostApp 과 같은 방식). 못 찾으면 extensionContext 로 시도한다.
  private func openApp() {
    guard let url = URL(string: "pinmap://share") else { return }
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

  /// `+ 새 폴더 만들기`: 폴더 이름을 한 줄 받아 그 이름으로 바로 접수한다.
  /// (폴더 생성은 서버가 계정에 하고, 확장은 이름만 `new_folder_name` 으로 보낸다.)
  private func promptNewFolder() {
    guard prepared != nil, !committing, !closing else { return }
    let alert = UIAlertController(title: "새 폴더 만들기", message: "폴더 이름을 입력해 주세요.", preferredStyle: .alert)
    alert.addTextField { field in
      field.placeholder = "예: 데이트 맛집"
      field.clearButtonMode = .whileEditing
      field.returnKeyType = .done
    }
    alert.addAction(UIAlertAction(title: "취소", style: .cancel))
    alert.addAction(UIAlertAction(title: "만들기", style: .default) { [weak self, weak alert] _ in
      let name = (alert?.textFields?.first?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      guard let self else { return }
      guard !name.isEmpty, name.count <= 30, name.unicodeScalars.count <= 40 else {
        self.sheet.showError("폴더 이름을 1~30자로 입력해 주세요. 복합 이모지는 더 짧게 입력해 주세요.")
        return
      }
      self.accept(folderId: nil, newFolderName: name, openApp: false)
    })
    present(alert, animated: true)
  }

  // MARK: - 폴더 목록 (App Group 캐시 + 공유 전용 서버)

  private struct FolderRecord {
    let id: String
    let title: String
    let emoji: String?
    let color: String?
    let placeCount: Int?
    let updatedAt: String?
  }

  private struct CachedFolders: Decodable {
    struct Entry: Decodable {
      let id: String
      let title: String
      let emoji: String?
      let color: String?
      let place_count: Int?
      let updated_at: String?
    }
    let account_id: String?
    let updated_at: Double?
    let items: [Entry]
  }

  private struct RemoteFolders: Decodable {
    struct Entry: Decodable {
      let id: String
      let title: String
      let emoji: String?
      let color: String?
      let place_count: Int?
      let updated_at: String?
    }
    let items: [Entry]
  }

  /// 본 앱이 App Group 에 동기화한 폴더 목록. 지금 로그인 계정의 캐시일 때만 쓴다.
  private func cachedFolders(for account: String?) -> [FolderRecord] {
    guard let account, !account.isEmpty,
          let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return [] }
    let file = container.appendingPathComponent(foldersCachePath)
    guard let data = try? Data(contentsOf: file),
          let cache = try? JSONDecoder().decode(CachedFolders.self, from: data),
          (cache.account_id ?? "") == account else { return [] }
    var seen = Set<String>()
    let records = cache.items.compactMap { entry -> FolderRecord? in
      let id = entry.id.trimmingCharacters(in: .whitespacesAndNewlines)
      let title = entry.title.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !id.isEmpty, !title.isEmpty, seen.insert(id).inserted else { return nil }
      return FolderRecord(
        id: id, title: title, emoji: entry.emoji, color: entry.color,
        placeCount: entry.place_count, updatedAt: entry.updated_at
      )
    }
    return Self.sortedByRecent(records)
  }

  /// 공유 확장 전용 자격증명으로 내 폴더 목록을 읽는다. 2초 안에 못 받으면 nil(캐시·기본 저장으로 계속).
  private func fetchFolders(token: String) async -> [FolderRecord]? {
    guard let url = URL(string: api + "/folders"), url.scheme == "https" else { return nil }
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.timeoutIntervalForRequest = 2.0
    configuration.timeoutIntervalForResource = 2.5
    let session = URLSession(configuration: configuration, delegate: RedirectBlocker(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 2.0)
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    guard let (data, response) = try? await session.data(for: request),
          (response as? HTTPURLResponse)?.statusCode == 200,
          let list = try? JSONDecoder().decode(RemoteFolders.self, from: data) else { return nil }
    var seen = Set<String>()
    var records: [FolderRecord] = []
    for entry in list.items {
      let id = entry.id.trimmingCharacters(in: .whitespacesAndNewlines)
      let title = entry.title.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !id.isEmpty, !title.isEmpty, seen.insert(id).inserted else { continue }
      records.append(FolderRecord(
        id: id, title: title, emoji: entry.emoji, color: entry.color,
        placeCount: entry.place_count, updatedAt: entry.updated_at
      ))
    }
    return records
  }

  /// 다른 호스트로 인증 토큰을 들고 넘어가지 않는다(리다이렉트 취소).
  private final class RedirectBlocker: NSObject, URLSessionTaskDelegate {
    func urlSession(
      _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
      newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
      completionHandler(nil)
    }
  }

  private static func sortedByRecent(_ records: [FolderRecord]) -> [FolderRecord] {
    guard !records.isEmpty, records.allSatisfy({ !($0.updatedAt ?? "").isEmpty }) else { return records }
    return records.sorted { ($0.updatedAt ?? "") > ($1.updatedAt ?? "") }
  }

  private func viewFolders(_ records: [FolderRecord]) -> [ShareSheetView.Folder] {
    records.enumerated().map { index, item in
      ShareSheetView.Folder(
        id: item.id, title: item.title, color: item.color, emoji: item.emoji,
        placeCount: item.placeCount, isRecent: index == 0
      )
    }
  }

  /// 서버 목록이 최신 이름·색을, 캐시가 장소 수·수정 시각을 채운다.
  private func mergeFolders(remote: [FolderRecord], cached: [FolderRecord]) -> [ShareSheetView.Folder] {
    var cachedById: [String: FolderRecord] = [:]
    for item in cached { cachedById[item.id] = item }
    var seen = Set<String>()
    var merged: [FolderRecord] = []
    for item in remote where seen.insert(item.id).inserted {
      let old = cachedById[item.id]
      merged.append(FolderRecord(
        id: item.id, title: item.title, emoji: item.emoji ?? old?.emoji, color: item.color ?? old?.color,
        placeCount: item.placeCount ?? old?.placeCount, updatedAt: item.updatedAt ?? old?.updatedAt
      ))
    }
    return viewFolders(Self.sortedByRecent(merged))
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
    var new_folder_name: String?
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
  /// - 저장 뒤 파일을 다시 읽어 같은 receipt·url·account·폴더 로 남았는지 확인한 때만 성공이다.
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
      account_id: accountId, collection_id: content.folder_id, new_folder_name: content.new_folder_name,
      created_at: now, updated_at: now, upload_state: state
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
      && (decoded.collection_id ?? "") == (item.collection_id ?? "")
      && (decoded.new_folder_name ?? "") == (item.new_folder_name ?? "")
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

  /// 공유 중 안내 배너("현재 장소를 분석하는 중입니다")를 띄울지 — 설정에서 끈 경우(`false`)에만 끈다.
  /// 기본값은 켜짐(#186).
  private var analyzingBannerEnabled: Bool { access?.acceptedBanner ?? true }

  /// 3단계 알림 ①: 공유를 접수한 직후 "현재 장소를 분석하는 중입니다".
  private func notifyAnalyzing() async {
    await notify(title: "현재 장소를 분석하는 중입니다", body: "장소를 확인하면 알려드릴게요.", kind: "analyzing")
  }

  /// iOS 상단 배너로만 알린다. 확장에서는 권한 창을 띄울 수 없으므로,
  /// 앱이 이미 받아 둔 알림 권한(`authorized`/`provisional`)이 있을 때만 보낸다.
  private func notify(title: String, body: String, kind: String = "accepted") async {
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
    content.userInfo = ["pinmap.share": kind]
    let request = UNNotificationRequest(
      identifier: "pinmap.share.\(kind).\(receipt)", content: content, trigger: nil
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
    /// 공유 시트에서 고른 폴더 id(선택). 앱이 결과를 저장할 때 이 폴더에 담는다.
    let folder_id: String?
    /// 공유 시트의 '새 폴더 만들기'로 적은 이름(선택). 서버가 그 이름의 폴더를 만들어 담는다.
    let new_folder_name: String?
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
      folder_id: nil,
      new_folder_name: nil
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

// MARK: - 공유 시트 화면 (쏙핀 스타일 폴더 선택 바텀 시트)

/// 공유 시트에서 폴더를 고르는 **흰색 하단 카드**(2026-12-21 서우 님 사진 시안 → 2026-12-25 컴팩트 카드).
///
/// 전체 화면을 덮는 어두운 배경(바깥을 누르면 닫기) 위에 카드를 아래에서 띄운다.
/// 카드 높이는 내용을 따라가되 키보드 높이(화면의 약 41%, 최대 360pt)에서 멈춘다(최소 높이 없음).
///
/// - 상단 그랩바·`닫기`·제목·`앱에서 열기`·부제
/// - 스크롤: `+ 새 폴더 만들기` 줄과 내 폴더 목록(색 아이콘·이름·`N개 장소`·`최근` 배지·화살표)
/// - 카드 하단 고정: `내 장소에 저장`(폴더 지정 없이 바로 담기) — 폴더가 많아도 항상 보인다.
final class ShareSheetView: UIView {
  struct Folder {
    let id: String
    let title: String
    let color: String?
    let emoji: String?
    let placeCount: Int?
    let isRecent: Bool
  }

  var onClose: (() -> Void)?
  var onOpenApp: (() -> Void)?
  var onNewFolder: (() -> Void)?
  /// nil 이면 폴더 지정 없이 내 장소에 바로 저장.
  var onSelect: ((String?) -> Void)?

  /// 화면 전체를 덮는 어두운 배경(바깥을 누르면 닫는다).
  private let backdrop = UIControl()
  /// 아래에서 올라오는 흰 카드 — 높이는 내용에 맞추되 최대 키보드 높이로 묶는다.
  private let card = UIView()
  private var cardMaxHeightConstraint: NSLayoutConstraint?
  private let grabber = UIView()
  // 2026-12-25: `UIButton(type: .system)` 은 iOS 26 공유 확장에서 밑줄·파란 링크 모양으로 그려졌다.
  // 커스텀 버튼에 속성 문자열(밑줄 없음)을 직접 지정해 `닫기`·`앱에서 열기`를 깔끔한 글자로 그린다.
  private let closeButton = UIButton(type: .custom)
  private let openAppButton = UIButton(type: .custom)
  private let titleLabel = UILabel()
  private let subtitleLabel = UILabel()
  private let topDivider = UIView()
  private let bottomDivider = UIView()
  private let scrollView = UIScrollView()

  /// 카드 최대 높이 — 키보드가 올라온 정도(화면의 약 41%, 최대 360pt).
  /// 최소 높이는 두지 않는다 — 헤더·폴더 목록·저장 버튼 높이에 맞춰 촘촘하게 올라온다.
  private static let cardHeightRatio: CGFloat = 0.41
  private static let cardHeightCap: CGFloat = 360
  private let stack = UIStackView()
  private let errorLabel = UILabel()
  private let newFolderButton = RowButton(
    iconBackground: UIColor(red: 0.91, green: 0.95, blue: 1.0, alpha: 1),
    iconColor: UIColor(red: 0.0, green: 0.48, blue: 1.0, alpha: 1),
    symbol: "plus", title: "새 폴더 만들기", subtitle: nil, badge: nil, showsChevron: false
  )
  private let folderStack = UIStackView()
  private let statusLabel = UILabel()
  private let defaultButton = RowButton(
    iconBackground: UIColor(red: 0.90, green: 0.95, blue: 1.0, alpha: 1),
    iconColor: UIColor(red: 0.18, green: 0.56, blue: 0.92, alpha: 1),
    symbol: "folder.fill", title: "내 장소에 저장", subtitle: "폴더 지정 없이 바로 담아요", badge: nil, showsChevron: true
  )
  private var folderButtons: [RowButton] = []
  private var isBusy = false

  fileprivate static let ink = UIColor(red: 0.07, green: 0.07, blue: 0.08, alpha: 1)
  fileprivate static let muted = UIColor(red: 0.56, green: 0.56, blue: 0.58, alpha: 1)
  fileprivate static let systemBlue = UIColor(red: 0.0, green: 0.48, blue: 1.0, alpha: 1)
  fileprivate static let lineColor = UIColor(red: 0.92, green: 0.92, blue: 0.94, alpha: 1)

  override init(frame: CGRect) {
    super.init(frame: frame)
    // 2026-12-25: 전체 화면을 덮는 투명 오버레이 — 흰색은 하단 카드(`card`)만 칠한다.
    backgroundColor = .clear
    build()
  }

  required init?(coder: NSCoder) {
    fatalError("ShareSheetView requires programmatic initialization")
  }

  // MARK: - 바깥에서 상태 바꾸기

  func setFolders(_ folders: [Folder]) {
    for button in folderButtons {
      button.removeFromSuperview()
    }
    folderButtons.removeAll()
    for view in folderStack.arrangedSubviews {
      view.removeFromSuperview()
    }
    for folder in folders {
      folderStack.addArrangedSubview(Self.insetDivider())
      let colors = Self.folderColors(folder.color)
      let subtitle = folder.placeCount.map { "\($0)개 장소" }
      let row = RowButton(
        iconBackground: colors.background, iconColor: colors.foreground, symbol: "folder.fill",
        title: folder.title, subtitle: subtitle, badge: folder.isRecent ? "최근" : nil,
        showsChevron: !folder.isRecent
      )
      row.onTap = { [weak self] in self?.onSelect?(folder.id) }
      folderStack.addArrangedSubview(row)
      folderButtons.append(row)
    }
    applyEnabled()
  }

  func setStatus(_ text: String?) {
    let value = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    statusLabel.text = value
    statusLabel.isHidden = value.isEmpty
  }

  func showError(_ message: String) {
    errorLabel.text = message
    errorLabel.isHidden = false
  }

  func setBusy(_ busy: Bool) {
    isBusy = busy
    applyEnabled()
  }

  private func applyEnabled() {
    let enabled = !isBusy
    openAppButton.isEnabled = enabled
    openAppButton.alpha = enabled ? 1 : 0.45
    newFolderButton.isEnabled = enabled
    defaultButton.isEnabled = enabled
    for button in folderButtons { button.isEnabled = enabled }
  }

  // MARK: - 만들기

  override func layoutSubviews() {
    super.layoutSubviews()
    // 화면 높이(세로·가로)에 맞춰 카드 최대 높이를 다시 정한다.
    guard bounds.height > 0 else { return }
    let cap = Self.maxCardHeight(for: bounds.height)
    if let constraint = cardMaxHeightConstraint, abs(constraint.constant - cap) > 0.5 {
      constraint.constant = cap
    }
  }

  /// 카드 최대 높이 — 세로에서는 화면의 약 41%(최대 360pt, 키보드 높이),
  /// 가로·아주 작은 화면에서는 화면의 82%까지 쓴다.
  static func maxCardHeight(for containerHeight: CGFloat) -> CGFloat {
    if containerHeight < 500 { return min(containerHeight * 0.82, cardHeightCap) }
    return min(containerHeight * cardHeightRatio, cardHeightCap)
  }

  private func build() {
    // 2026-12-25: 전체 화면 위에 어두운 배경 + 하단 카드(예전에는 루트를 흰색으로 칠해 시트 전체를 덮었다).
    backdrop.backgroundColor = UIColor(white: 0, alpha: 0.38)
    backdrop.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
    backdrop.accessibilityLabel = "공유 창 닫기"
    backdrop.accessibilityTraits = .button

    card.backgroundColor = .white
    card.layer.cornerRadius = 24
    card.layer.cornerCurve = .continuous
    card.layer.maskedCorners = [.layerMinXMinYCorner, .layerMaxXMinYCorner]
    card.clipsToBounds = true

    grabber.backgroundColor = UIColor(red: 0.78, green: 0.78, blue: 0.80, alpha: 1)
    grabber.layer.cornerRadius = 2.5

    closeButton.setAttributedTitle(NSAttributedString(string: "닫기", attributes: [
      .font: UIFont.systemFont(ofSize: 17, weight: .regular),
      .foregroundColor: Self.systemBlue,
    ]), for: .normal)
    closeButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
    closeButton.accessibilityLabel = "공유 창 닫기"

    let openTitle = NSAttributedString(string: "앱에서 열기", attributes: [
      .font: UIFont.systemFont(ofSize: 14, weight: .medium),
      .foregroundColor: Self.muted,
    ])
    openAppButton.setAttributedTitle(openTitle, for: .normal)
    openAppButton.addTarget(self, action: #selector(openAppTapped), for: .touchUpInside)
    openAppButton.accessibilityLabel = "땅콩 앱에서 열기"

    titleLabel.text = "어떤 폴더에 저장할까요?"
    titleLabel.font = .systemFont(ofSize: 17, weight: .bold)
    titleLabel.textColor = Self.ink
    titleLabel.textAlignment = .center
    titleLabel.adjustsFontSizeToFitWidth = true
    titleLabel.minimumScaleFactor = 0.8
    titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    titleLabel.accessibilityTraits.insert(.header)

    subtitleLabel.text = "분석은 뒤에서 하고, 끝나면 알려 드릴게요."
    subtitleLabel.font = .systemFont(ofSize: 13, weight: .regular)
    subtitleLabel.textColor = Self.muted
    subtitleLabel.textAlignment = .center
    subtitleLabel.numberOfLines = 0

    topDivider.backgroundColor = Self.lineColor

    errorLabel.font = .systemFont(ofSize: 14, weight: .medium)
    errorLabel.textColor = UIColor(red: 0.85, green: 0.25, blue: 0.22, alpha: 1)
    errorLabel.numberOfLines = 0
    errorLabel.isHidden = true
    let errorContainer = UIStackView(arrangedSubviews: [errorLabel])
    errorContainer.isLayoutMarginsRelativeArrangement = true
    errorContainer.layoutMargins = UIEdgeInsets(top: 12, left: 20, bottom: 0, right: 20)

    newFolderButton.onTap = { [weak self] in self?.onNewFolder?() }
    newFolderButton.accessibilityLabel = "새 폴더 만들기"

    folderStack.axis = .vertical
    folderStack.spacing = 0
    folderStack.alignment = .fill

    statusLabel.font = .systemFont(ofSize: 13, weight: .regular)
    statusLabel.textColor = Self.muted
    statusLabel.numberOfLines = 0
    statusLabel.isHidden = true
    let statusContainer = UIStackView(arrangedSubviews: [statusLabel])
    statusContainer.isLayoutMarginsRelativeArrangement = true
    statusContainer.layoutMargins = UIEdgeInsets(top: 6, left: 20, bottom: 10, right: 20)

    defaultButton.onTap = { [weak self] in self?.onSelect?(nil) }
    defaultButton.accessibilityLabel = "내 장소에 저장, 폴더 지정 없이 바로 담기"

    scrollView.alwaysBounceVertical = true
    scrollView.showsVerticalScrollIndicator = true
    scrollView.contentInsetAdjustmentBehavior = .never

    bottomDivider.backgroundColor = Self.lineColor

    stack.axis = .vertical
    stack.spacing = 0
    stack.alignment = .fill

    let topSpace = UIView()
    topSpace.backgroundColor = .clear
    let bottomSpace = UIView()
    bottomSpace.backgroundColor = .clear

    // 2026-12-25: `내 장소에 저장` 은 스크롤 밖 카드 하단에 고정한다 — 폴더가 많아도 항상 보인다.
    for arranged in [topSpace, errorContainer, newFolderButton, folderStack, statusContainer, bottomSpace] {
      stack.addArrangedSubview(arranged)
    }
    // 2026-12-25 (글자 위치 어그러짐의 원인): 이 한 줄이 빠져 있어 stack 이 자동 크기 조절 제약
    // (frame 0×0)을 달고 들어갔다. 그래서 stack 높이 0 → 스크롤 내용이 통째로 사라지고
    // 제목이 남는 공간을 다 차지해 글자가 아래로 처지고 부제와 `내 장소에 저장` 사이가 벌어졌다.
    stack.translatesAutoresizingMaskIntoConstraints = false
    scrollView.addSubview(stack)

    for subview in [backdrop, card] {
      subview.translatesAutoresizingMaskIntoConstraints = false
      addSubview(subview)
    }
    for subview in [grabber, closeButton, openAppButton, titleLabel, subtitleLabel, topDivider, scrollView, bottomDivider, defaultButton] {
      subview.translatesAutoresizingMaskIntoConstraints = false
      card.addSubview(subview)
    }

    // 375pt 폭에서도 제목이 `닫기`·`앱에서 열기`와 겹치지 않게 가운데를 우선하되,
    // 자리가 모자라면 버튼과의 여백(8pt)을 지키려고 살짝 왼쪽으로 밀린다.
    let titleCenter = titleLabel.centerXAnchor.constraint(equalTo: card.centerXAnchor)
    titleCenter.priority = .defaultHigh
    // 내용이 짧으면 카드가 내용 높이까지만 올라오고, 길면 이 최대 높이에서 멈추고 스크롤한다.
    let cardMaxHeight = card.heightAnchor.constraint(lessThanOrEqualToConstant: Self.cardHeightCap)
    cardMaxHeightConstraint = cardMaxHeight
    // 스크롤 영역은 내용 높이를 따라가되(750), 카드 최대 높이에 닿으면 그 자리에서 스크롤된다.
    let scrollFitsContent = scrollView.heightAnchor.constraint(equalTo: stack.heightAnchor)
    scrollFitsContent.priority = UILayoutPriority(750)

    NSLayoutConstraint.activate([
      backdrop.topAnchor.constraint(equalTo: topAnchor),
      backdrop.bottomAnchor.constraint(equalTo: bottomAnchor),
      backdrop.leadingAnchor.constraint(equalTo: leadingAnchor),
      backdrop.trailingAnchor.constraint(equalTo: trailingAnchor),

      card.leadingAnchor.constraint(equalTo: leadingAnchor),
      card.trailingAnchor.constraint(equalTo: trailingAnchor),
      card.bottomAnchor.constraint(equalTo: bottomAnchor),
      cardMaxHeight,

      grabber.topAnchor.constraint(equalTo: card.topAnchor, constant: 8),
      grabber.centerXAnchor.constraint(equalTo: card.centerXAnchor),
      grabber.widthAnchor.constraint(equalToConstant: 36),
      grabber.heightAnchor.constraint(equalToConstant: 5),

      // 2026-12-25: 그랩바 바로 아래(14pt)에 헤더를 붙여 위쪽 빈 공간을 없앤다.
      titleCenter,
      titleLabel.topAnchor.constraint(equalTo: grabber.bottomAnchor, constant: 14),
      titleLabel.leadingAnchor.constraint(greaterThanOrEqualTo: closeButton.trailingAnchor, constant: 8),
      titleLabel.trailingAnchor.constraint(lessThanOrEqualTo: openAppButton.leadingAnchor, constant: -8),

      closeButton.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
      closeButton.centerYAnchor.constraint(equalTo: titleLabel.centerYAnchor),
      closeButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 32),

      openAppButton.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
      openAppButton.centerYAnchor.constraint(equalTo: titleLabel.centerYAnchor),
      openAppButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 32),

      subtitleLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 4),
      subtitleLabel.centerXAnchor.constraint(equalTo: card.centerXAnchor),
      subtitleLabel.leadingAnchor.constraint(greaterThanOrEqualTo: card.leadingAnchor, constant: 20),
      subtitleLabel.trailingAnchor.constraint(lessThanOrEqualTo: card.trailingAnchor, constant: -20),

      topDivider.topAnchor.constraint(equalTo: subtitleLabel.bottomAnchor, constant: 12),
      topDivider.leadingAnchor.constraint(equalTo: card.leadingAnchor),
      topDivider.trailingAnchor.constraint(equalTo: card.trailingAnchor),
      topDivider.heightAnchor.constraint(equalToConstant: 0.5),

      scrollView.topAnchor.constraint(equalTo: topDivider.bottomAnchor),
      scrollView.leadingAnchor.constraint(equalTo: card.leadingAnchor),
      scrollView.trailingAnchor.constraint(equalTo: card.trailingAnchor),
      scrollView.bottomAnchor.constraint(equalTo: bottomDivider.topAnchor),
      scrollFitsContent,

      stack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor),
      stack.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor),
      stack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor),
      stack.widthAnchor.constraint(equalTo: scrollView.frameLayoutGuide.widthAnchor),

      bottomDivider.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
      bottomDivider.trailingAnchor.constraint(equalTo: card.trailingAnchor),
      bottomDivider.heightAnchor.constraint(equalToConstant: 0.5),
      bottomDivider.bottomAnchor.constraint(equalTo: defaultButton.topAnchor),

      defaultButton.leadingAnchor.constraint(equalTo: card.leadingAnchor),
      defaultButton.trailingAnchor.constraint(equalTo: card.trailingAnchor),
      defaultButton.bottomAnchor.constraint(equalTo: card.safeAreaLayoutGuide.bottomAnchor),

      topSpace.heightAnchor.constraint(equalToConstant: 6),
      bottomSpace.heightAnchor.constraint(equalToConstant: 10),
    ])
  }

  @objc private func closeTapped() { onClose?() }
  @objc private func openAppTapped() { onOpenApp?() }

  /// 폴더 줄 사이 구분선 — 글자 시작(78pt)에서 오른쪽 끝까지.
  private static func insetDivider() -> UIView {
    let container = UIView()
    let line = UIView()
    line.backgroundColor = lineColor
    line.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(line)
    NSLayoutConstraint.activate([
      container.heightAnchor.constraint(equalToConstant: 0.5),
      line.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 78),
      line.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      line.topAnchor.constraint(equalTo: container.topAnchor),
      line.bottomAnchor.constraint(equalTo: container.bottomAnchor),
    ])
    return container
  }

  /// 폴더 대표 색 이름(서버 `color`) → 아이콘 상자 배경과 폴더 기호 색.
  private static func folderColors(_ name: String?) -> (background: UIColor, foreground: UIColor) {
    switch (name ?? "").lowercased() {
    case "peanut":
      return (UIColor(red: 1.0, green: 0.95, blue: 0.83, alpha: 1), UIColor(red: 0.95, green: 0.69, blue: 0.0, alpha: 1))
    case "peach":
      return (UIColor(red: 1.0, green: 0.92, blue: 0.87, alpha: 1), UIColor(red: 1.0, green: 0.48, blue: 0.20, alpha: 1))
    case "rose":
      return (UIColor(red: 1.0, green: 0.90, blue: 0.92, alpha: 1), UIColor(red: 0.95, green: 0.32, blue: 0.42, alpha: 1))
    case "lavender":
      return (UIColor(red: 0.93, green: 0.91, blue: 1.0, alpha: 1), UIColor(red: 0.55, green: 0.44, blue: 0.84, alpha: 1))
    case "mint":
      return (UIColor(red: 0.88, green: 0.97, blue: 0.94, alpha: 1), UIColor(red: 0.12, green: 0.69, blue: 0.54, alpha: 1))
    case "olive":
      return (UIColor(red: 0.94, green: 0.96, blue: 0.86, alpha: 1), UIColor(red: 0.48, green: 0.61, blue: 0.18, alpha: 1))
    case "slate":
      return (UIColor(red: 0.92, green: 0.94, blue: 0.96, alpha: 1), UIColor(red: 0.36, green: 0.42, blue: 0.49, alpha: 1))
    default:
      return (UIColor(red: 0.90, green: 0.95, blue: 1.0, alpha: 1), UIColor(red: 0.18, green: 0.56, blue: 0.92, alpha: 1))
    }
  }

  /// 시트의 한 줄 — 색 아이콘 상자 + 제목/부제 + (`최근` 배지 또는 화살표).
  private final class RowButton: UIControl {
    var onTap: (() -> Void)?

    init(
      iconBackground: UIColor, iconColor: UIColor, symbol: String,
      title: String, subtitle: String?, badge: String?, showsChevron: Bool
    ) {
      super.init(frame: .zero)
      translatesAutoresizingMaskIntoConstraints = false
      isAccessibilityElement = true
      accessibilityTraits = .button
      accessibilityLabel = [title, subtitle].compactMap { $0 }.joined(separator: ", ")
      addTarget(self, action: #selector(tapped), for: .touchUpInside)

      let iconBox = UIView()
      iconBox.backgroundColor = iconBackground
      iconBox.layer.cornerRadius = 13
      iconBox.layer.cornerCurve = .continuous
      iconBox.isUserInteractionEnabled = false
      iconBox.translatesAutoresizingMaskIntoConstraints = false
      addSubview(iconBox)

      let imageView = UIImageView(image: UIImage(
        systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .semibold)
      ))
      imageView.tintColor = iconColor
      imageView.contentMode = .center
      imageView.isUserInteractionEnabled = false
      imageView.translatesAutoresizingMaskIntoConstraints = false
      iconBox.addSubview(imageView)

      let titleLabel = UILabel()
      titleLabel.text = title
      titleLabel.font = .systemFont(ofSize: 17, weight: .semibold)
      titleLabel.textColor = ShareSheetView.ink
      titleLabel.numberOfLines = 1
      titleLabel.isUserInteractionEnabled = false

      let subtitleLabel = UILabel()
      subtitleLabel.text = subtitle
      subtitleLabel.font = .systemFont(ofSize: 13, weight: .regular)
      subtitleLabel.textColor = ShareSheetView.muted
      subtitleLabel.numberOfLines = 1
      subtitleLabel.isHidden = subtitle == nil
      subtitleLabel.isUserInteractionEnabled = false

      let labels = UIStackView(arrangedSubviews: [titleLabel, subtitleLabel])
      labels.axis = .vertical
      labels.spacing = 2
      labels.alignment = .leading
      labels.isUserInteractionEnabled = false
      labels.translatesAutoresizingMaskIntoConstraints = false
      addSubview(labels)

      var trailing: UIView?
      if let badge {
        trailing = Self.badgeView(badge)
      } else if showsChevron {
        let arrow = UIImageView(image: UIImage(
          systemName: "chevron.right", withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold)
        ))
        arrow.tintColor = UIColor(red: 0.78, green: 0.78, blue: 0.80, alpha: 1)
        arrow.isUserInteractionEnabled = false
        trailing = arrow
      }
      if let trailing {
        trailing.isUserInteractionEnabled = false
        trailing.translatesAutoresizingMaskIntoConstraints = false
        addSubview(trailing)
      }

      NSLayoutConstraint.activate([
        heightAnchor.constraint(equalToConstant: 58),
        iconBox.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 20),
        iconBox.centerYAnchor.constraint(equalTo: centerYAnchor),
        iconBox.widthAnchor.constraint(equalToConstant: 45),
        iconBox.heightAnchor.constraint(equalToConstant: 45),
        imageView.centerXAnchor.constraint(equalTo: iconBox.centerXAnchor),
        imageView.centerYAnchor.constraint(equalTo: iconBox.centerYAnchor),
        labels.leadingAnchor.constraint(equalTo: iconBox.trailingAnchor, constant: 14),
        labels.centerYAnchor.constraint(equalTo: centerYAnchor),
      ])
      if let trailing {
        NSLayoutConstraint.activate([
          trailing.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -20),
          trailing.centerYAnchor.constraint(equalTo: centerYAnchor),
          labels.trailingAnchor.constraint(lessThanOrEqualTo: trailing.leadingAnchor, constant: -8),
        ])
      } else {
        NSLayoutConstraint.activate([
          labels.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -20),
        ])
      }
    }

    required init?(coder: NSCoder) {
      fatalError("RowButton requires programmatic initialization")
    }

    @objc private func tapped() { onTap?() }

    override var isHighlighted: Bool {
      didSet { updateAlpha() }
    }

    override var isEnabled: Bool {
      didSet { updateAlpha() }
    }

    private func updateAlpha() {
      alpha = isEnabled ? (isHighlighted ? 0.55 : 1) : 0.45
    }

    /// `최근` 연노랑 배지.
    private static func badgeView(_ text: String) -> UIView {
      let container = UIView()
      container.backgroundColor = UIColor(red: 1.0, green: 0.95, blue: 0.82, alpha: 1)
      container.layer.cornerRadius = 11
      let label = UILabel()
      label.text = text
      label.font = .systemFont(ofSize: 12, weight: .semibold)
      label.textColor = UIColor(red: 0.89, green: 0.55, blue: 0.0, alpha: 1)
      label.translatesAutoresizingMaskIntoConstraints = false
      container.addSubview(label)
      NSLayoutConstraint.activate([
        container.heightAnchor.constraint(equalToConstant: 22),
        label.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 9),
        label.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -9),
        label.centerYAnchor.constraint(equalTo: container.centerYAnchor),
      ])
      return container
    }
  }
}
