import ExpoModulesCore
import Foundation
import Security
import UIKit
import UserNotifications

/**
 * iOS 공유 확장이 백그라운드 URLSession(`nsurlsessiond`)으로 보낸 접수의 **완료 이벤트**를 본 앱에서 받는다(2026-12-19).
 *
 * 확장(`plugins/ios-share/ShareViewController.swift`)은 큐에 보관하고 파일 기반 `uploadTask`를 건 뒤
 * 응답을 기다리지 않고 창을 닫는다. 확장 프로세스가 끝나면 확장의 응답 콜백은 실행되지 않는다.
 *
 * 그래서 본 앱이 같은 세션 식별자(`<App Group>.ios-share.upload`)로 다시 붙어:
 * - `200/202` + 응답의 `job_id` 를 확인한 접수만, 작업 설명에 적힌 `account_id` 와 `idempotency_key`(receipt UUID)가
 *   큐 파일의 값과 **둘 다** 맞을 때 그 파일만 지운다.
 * - 그 밖(401·오프라인·5xx·응답 확인 불가)은 `upload_state = "failed"` 로 바꿔 앱 JS 가 같은 idempotency_key로
 *   다시 보내게 한다(서버가 owner·링크·캡션으로 중복을 거른다).
 * - "찾고 있어요" 접수 배너는 접수가 **확인된 뒤에만** 띄운다. 키체인 `acceptedBanner` 는 기본 켜짐
 *   (`?? true`)이고, 설정에서 끈 사용자(`false`)에게만 띄우지 않는다(#186).
 *
 * Expo 모듈 자동 연결: `modules/ttangkong-widget/expo-module.config.json` 의 `apple.appDelegateSubscribers`.
 */
public final class ShareUploadBackgroundSubscriber: ExpoAppDelegateSubscriber {
  private let appGroup = "group.com.seowoo.pinmap"
  private let pendingDirectoryPath = "Library/Application Support/ios-share/pending"
  private let uploadCachePath = "Library/Caches/ios-share-uploads"
  private var sessionIdentifier: String { "\(appGroup).ios-share.upload" }

  private static weak var registered: ShareUploadBackgroundSubscriber?
  private var checkingTasks = false
  private var firstMissing: [TaskMeta: TimeInterval] = [:]
  private var session: URLSession?
  private var responseBodies: [Int: Data] = [:]
  private var completions: [String: () -> Void] = [:]
  private var completionTimers: [String: DispatchWorkItem] = [:]

  // MARK: - ExpoAppDelegateSubscriber

  @objc public func subscriberDidRegister() {
    // 앱이 켜질 때 진행 중인 백그라운드 접수가 있으면 같은 식별자로 다시 붙어 대기 중인 완료 이벤트를 받는다.
    reattachIfNeeded()
  }

  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    reattachIfNeeded()
    return true
  }

  public func applicationDidBecomeActive(_ application: UIApplication) {
    reattachIfNeeded()
  }

  public func application(
    _ application: UIApplication,
    handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    guard identifier == sessionIdentifier else {
      completionHandler()
      return
    }
    DispatchQueue.main.async {
      self.completions[identifier] = completionHandler
      // `urlSessionDidFinishEvents` 가 끝내 오지 않아도 시스템 핸들러를 오래 붙잡지 않는다.
      self.completionTimers[identifier]?.cancel()
      let timer = DispatchWorkItem { [weak self] in
        self?.finishEvents(identifier)
      }
      self.completionTimers[identifier] = timer
      DispatchQueue.main.asyncAfter(deadline: .now() + 25, execute: timer)
      self.ensureSession()
    }
  }

  // MARK: - 백그라운드 세션

  private func ensureSession() {
    guard session == nil else { return }
    let config = URLSessionConfiguration.background(withIdentifier: sessionIdentifier)
    config.sharedContainerIdentifier = appGroup
    // 본 앱이 시스템에 깨워 완료 이벤트를 받을 수 있게 둔다.
    config.sessionSendsLaunchEvents = true
    config.isDiscretionary = false
    // 완료 처리가 작은 응답 파싱·파일 정리뿐이라 메인 큐에서 순서대로 처리한다.
    session = URLSession(configuration: config, delegate: self, delegateQueue: .main)
  }

  // Called by the module from a foreground queue read. Only the subscriber owns the session.
  static func requestTaskCheck() {
    DispatchQueue.main.async { registered?.checkStaleUploads() }
  }

  private func checkStaleUploads() {
    guard !checkingTasks, UIApplication.shared.applicationState == .active else { return }
    let now = Date().timeIntervalSince1970
    let stale = Set(pendingItems().compactMap { entry -> TaskMeta? in
      let item = entry.item
      guard item["upload_state"] as? String == "uploading",
            let owner = item["account_id"] as? String, !owner.isEmpty,
            let key = item["idempotency_key"] as? String, Self.safeKey(key) else { return nil }
      let updated = (item["updated_at"] as? Double) ?? (item["created_at"] as? Double) ?? 0
      guard now - updated >= 120 else { return nil }
      return TaskMeta(accountId: owner, key: key)
    })
    guard !stale.isEmpty else { firstMissing.removeAll(); return }
    ensureSession()
    guard let current = session else { return }
    checkingTasks = true
    current.getAllTasks { [weak self] tasks in
      let metadata = tasks.compactMap { Self.taskMeta($0.taskDescription) }
      let complete = metadata.count == tasks.count
      DispatchQueue.main.async {
        guard let self, self.session === current else { return }
        self.checkingTasks = false
        guard complete, self.completions.isEmpty else {
          self.firstMissing.removeAll()
          return
        }
        // Give queued completion callbacks time to update the file before recovery.
        let timestamp = ProcessInfo.processInfo.systemUptime
        var waiting: [TaskMeta: TimeInterval] = [:]
        for item in stale.subtracting(metadata) {
          let first = self.firstMissing[item] ?? timestamp
          if timestamp - first >= 3 {
            self.markFailed(accountId: item.accountId, key: item.key)
          } else {
            waiting[item] = first
          }
        }
        self.firstMissing = waiting
        if metadata.isEmpty && !self.hasUploadingItem() {
          self.finishEvents(self.sessionIdentifier)
        }
      }
    }
  }

  private func reattachIfNeeded() {
    Self.registered = self
    guard session == nil else { return }
    guard hasUploadingItem() else { return }
    ensureSession()
  }

  private func pendingDirectoryURL() -> URL? {
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
      return nil
    }
    return container.appendingPathComponent(pendingDirectoryPath, isDirectory: true)
  }

  private func pendingItems() -> [(file: URL, item: [String: Any])] {
    guard let directory = pendingDirectoryURL() else { return [] }
    let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
    return files.filter { $0.pathExtension.lowercased() == "json" }.compactMap { file in
      guard let data = try? Data(contentsOf: file),
            let item = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
      return (file, item)
    }
  }

  private func hasUploadingItem() -> Bool {
    pendingItems().contains { ($0.item["upload_state"] as? String) == "uploading" }
  }

  private func finishEvents(_ identifier: String) {
    completionTimers[identifier]?.cancel()
    completionTimers.removeValue(forKey: identifier)
    // 처리 뒤에는 항상 세션을 무효화하고 완료 핸들러를 호출한다 — 그래야 다음 공유 때 확장이
    // `NSURLErrorBackgroundSessionInUseByAnotherProcess` 없이 같은 식별자 세션을 쓸 수 있다(니오 교차 확인 2번).
    checkingTasks = false
    firstMissing.removeAll()
    let current = session
    session = nil
    current?.finishTasksAndInvalidate()
    if let handler = completions.removeValue(forKey: identifier) {
      handler()
    }
  }

  // MARK: - 큐 항목 갱신

  private struct TaskMeta: Hashable {
    let accountId: String
    let key: String
  }

  private static func taskMeta(_ description: String?) -> TaskMeta? {
    guard let description, let data = description.data(using: .utf8),
          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let accountId = object["account_id"] as? String, !accountId.isEmpty,
          let key = object["idempotency_key"] as? String, !key.isEmpty else { return nil }
    return TaskMeta(accountId: accountId, key: key)
  }

  private static func jobId(from body: Data) -> String? {
    guard let object = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
          let jobId = object["job_id"] as? String, !jobId.isEmpty else { return nil }
    return jobId
  }

  private static func safeKey(_ key: String) -> Bool {
    !key.isEmpty && !key.contains("/") && !key.contains("..")
  }

  /// 200/202 + `job_id` 가 확인된 접수만 지운다 — 계정과 receipt 가 둘 다 맞는 파일만.
  private func removeAcceptedItem(accountId: String, key: String) -> Bool {
    guard Self.safeKey(key), let directory = pendingDirectoryURL() else { return false }
    let file = directory.appendingPathComponent("\(key).json")
    guard let data = try? Data(contentsOf: file),
          let item = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          (item["idempotency_key"] as? String) == key,
          ((item["account_id"] as? String) ?? "") == accountId else { return false }
    do {
      try FileManager.default.removeItem(at: file)
    } catch {
      return false
    }
    // 업로드용 임시 body 파일도 정리한다.
    if let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) {
      let uploadFile = container.appendingPathComponent(uploadCachePath, isDirectory: true)
        .appendingPathComponent("\(key).json")
      try? FileManager.default.removeItem(at: uploadFile)
    }
    return true
  }

  /// 성공을 확인하지 못한 접수는 상태만 바꿔 앱 재전송이 이어 받게 한다.
  private func markFailed(accountId: String, key: String) {
    guard Self.safeKey(key), let directory = pendingDirectoryURL() else { return }
    let file = directory.appendingPathComponent("\(key).json")
    guard let data = try? Data(contentsOf: file),
          var item = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          (item["idempotency_key"] as? String) == key,
          ((item["account_id"] as? String) ?? "") == accountId else { return }
    item["upload_state"] = "failed"
    item["updated_at"] = Date().timeIntervalSince1970
    if let next = try? JSONSerialization.data(withJSONObject: item) {
      try? next.write(to: file, options: .atomic)
    }
  }

  // MARK: - 접수 확인 배너(기본 켜짐)

  private struct ShareCredential: Decodable {
    let credential: String
    let alerts: Bool
    let accountId: String?
    let acceptedBanner: Bool?
  }

  private func shareCredential() -> ShareCredential? {
    let key = Data("pinmap.ios.share".utf8)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "pinmap-ios-share:no-auth",
      kSecAttrAccount as String: key,
      kSecAttrGeneric as String: key,
      kSecAttrAccessGroup as String: appGroup,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
    return try? JSONDecoder().decode(ShareCredential.self, from: data)
  }

  /// 접수가 확인된 뒤에만 띄운다. `acceptedBanner` 는 기본 켜짐(값이 없으면 켜짐, #186),
  /// 설정에서 끈 경우(`false`)에만 띄우지 않으며, 계정이 일치할 때만.
  private func notifyAcceptedIfEnabled(accountId: String, key: String) {
    let center = UNUserNotificationCenter.current()
    center.getNotificationSettings { settings in
      guard [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus) else { return }
      guard let credential = self.shareCredential(),
            credential.acceptedBanner ?? true,
            credential.accountId == accountId else { return }
      let content = UNMutableNotificationContent()
      content.title = "땅콩에서 장소를 찾고 있어요"
      content.body = "분석이 끝나면 알려드릴게요."
      content.sound = nil
      content.userInfo = ["pinmap.share": "accepted"]
      let request = UNNotificationRequest(
        identifier: "pinmap.share.accepted.\(key)", content: content, trigger: nil
      )
      center.add(request) { _ in }
    }
  }
}

extension ShareUploadBackgroundSubscriber: URLSessionDataDelegate {
  public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    var buffer = responseBodies[dataTask.taskIdentifier] ?? Data()
    if buffer.count < 64 * 1024 { buffer.append(data) }
    responseBodies[dataTask.taskIdentifier] = buffer
  }

  public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let body = responseBodies.removeValue(forKey: task.taskIdentifier) ?? Data()
    guard let meta = Self.taskMeta(task.taskDescription) else {
      // 작업 설명이 없으면 어느 접수인지 알 수 없다 — 큐는 그대로 두고 앱 재전송에 맡긴다.
      return
    }
    let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
    let accepted = error == nil && [200, 202].contains(status) && Self.jobId(from: body) != nil
    if accepted {
      guard removeAcceptedItem(accountId: meta.accountId, key: meta.key) else { return }
      notifyAcceptedIfEnabled(accountId: meta.accountId, key: meta.key)
    } else {
      markFailed(accountId: meta.accountId, key: meta.key)
    }
  }

  public func urlSession(_ session: URLSession, didBecomeInvalidWithError error: Error?) {
    guard self.session === session else { return }
    self.session = nil
    checkingTasks = false
    firstMissing.removeAll()
  }

  public func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    guard self.session === session else { return }
    finishEvents(session.configuration.identifier ?? sessionIdentifier)
  }
}
