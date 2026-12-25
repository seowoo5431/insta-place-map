import Foundation
import ObjectiveC
import XCTest

/// 땅콩 0.2.0 (1731 · 소스 101c8ea) 무서명·시뮬레이터 빌드의 주요 화면을 게스트(둘러보기) 흐름으로 캡처한다.
///
/// 2차(2026-12-25): 1차 실행에서 `땅콩 담기`(PasteLinkSheet) 를 누른 뒤 XCUITest 의 "app to idle"
/// 대기가 끝나지 않아 화면 캡처가 타임아웃됐다. 그래서
/// - 요소 `tap()`(누르기 전후 앱 idle 대기) 대신 **좌표 탭**을 쓴다(`tapCenter`).
/// - 화면 순서를 바꿔 위험한 `땅콩 담기` 시트를 맨 뒤의 별도 테스트(`testAddSheetFromHome`)로 뺀다.
/// - 각 화면 시각(ISO8601)을 로그에 찍어, 호스트에서 도는 `simctl io screenshot` 필름과 맞춘다.
final class SimScreensUITests: XCTestCase {
    private let appBundleId = "com.seowoo.pinmap"

    /// XCUITest 의 "app to idle"(quiesce) 대기를 끈다. 1차 실행에서 시뮬레이터의 네이버 지도가 실제로 그려진 뒤
    /// `땅콩 담기` 시트를 여는 순간 이 대기가 끝나지 않아 화면 캡처가 타임아웃됐다.
    /// Xcode 26 내부 구현이 달라 메서드를 못 찾으면 조용히 넘어간다(그 경우에도 테스트는 그대로 돈다).
    @MainActor private func disableIdleWaitIfPossible() {
        guard let cls = NSClassFromString("XCUIApplicationProcess") else {
            print("IDLE_WAIT_SWIZZLE class_missing")
            return
        }
        let sel = Selector(("waitForQuiescenceIncludingAnimationsIdle:"))
        guard let method = class_getInstanceMethod(cls, sel) else {
            print("IDLE_WAIT_SWIZZLE method_missing")
            return
        }
        let block: @convention(block) (AnyObject, Bool) -> Void = { _, _ in }
        method_setImplementation(method, imp_implementationWithBlock(block))
        print("IDLE_WAIT_SWIZZLE applied")
    }

    private func isoNow() -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: Date())
    }

    @MainActor private func shotDir() -> URL {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("SimShots", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    @MainActor private func shot(_ name: String) {
        let screen = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screen)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        do {
            try screen.pngRepresentation.write(to: shotDir().appendingPathComponent("\(name).png"))
            print("SHOT \(name) iso=\(isoNow())")
        } catch {
            print("SHOT_WRITE_FAILED \(name): \(error)")
        }
    }

    @MainActor private func exactButton(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    @MainActor private func anyLabel(_ app: XCUIApplication, _ format: String, _ args: Any...) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: format, argumentArray: args)).firstMatch
    }

    /// 앱이 idle 이 되길 기다리지 않고 요소 한가운데를 좌표로 누른다.
    @MainActor @discardableResult
    private func tapCenter(_ app: XCUIApplication, _ el: XCUIElement, _ what: String = "") -> Bool {
        guard el.exists else {
            print("COORD_TAP_MISSING \(what)")
            return false
        }
        let f = el.frame
        guard f.width > 0, f.height > 0 else {
            print("COORD_TAP_ZERO_FRAME \(what)")
            return false
        }
        print("COORD_TAP \(what) frame=\(f)")
        app.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: f.midX, dy: f.midY)).tap()
        return true
    }

    /// 위치·알림 같은 시스템 권한 창이 뜨면 첫 동작을 눌러 화면을 막지 않게 한다.
    @MainActor private func dismissSystemAlerts(_ app: XCUIApplication) {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let preferred = ["앱을 사용하는 동안 허용", "Allow While Using App", "허용", "Allow", "확인", "OK"]
        for _ in 0..<3 {
            var handled = false
            for root in [springboard, app] {
                let alert = root.alerts.firstMatch
                if !alert.exists { continue }
                print("SYSTEM_ALERT \(alert.label)")
                var tapped = false
                for label in preferred {
                    let b = alert.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch
                    if b.exists && b.isHittable {
                        b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                        tapped = true
                        break
                    }
                }
                if !tapped {
                    let b = alert.buttons.firstMatch
                    if b.exists && b.isHittable {
                        b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                        tapped = true
                    }
                }
                if tapped {
                    handled = true
                    break
                }
            }
            if !handled { break }
            Thread.sleep(forTimeInterval: 1.0)
        }
    }

    /// 하단 탭(지도·폴더·내 정보): 라벨이 화면 아래쪽에 있으면 그 좌표로, 아니면 탭 칸 좌표로 누른다.
    @MainActor private func tapBottomTab(_ app: XCUIApplication, label: String, x: CGFloat) {
        let tab = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
        if tab.exists && tab.frame.width > 0 && tab.frame.minY > app.frame.height * 0.78 {
            if tapCenter(app, tab, "tab:\(label)") { return }
        }
        print("TAB_BY_COORD \(label) x=\(x)")
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.93)).tap()
    }

    // MARK: - 1) 게스트 둘러보기 화면 캡처 (01 → 10, 위험한 담기 시트 제외)

    @MainActor func testGuestBrowseScreens() {
        continueAfterFailure = true
        print("TEST_START guest iso=\(isoNow())")
        disableIdleWaitIfPossible()
        let app = XCUIApplication(bundleIdentifier: appBundleId)
        app.launch()

        // 1) 첫 화면(로그인). 스플래시 인트로가 걷히고 '둘러보기' 가 나타날 때까지 기다린다.
        let browse = exactButton(app, "둘러보기")
        let loginReady = browse.waitForExistence(timeout: 45)
        print("STEP login_ready=\(loginReady)")
        // 로그인 화면은 스플래시 뒤에 배지→제목→한 줄 설명→빼꼼 땅콩 마크→버튼→둘러보기 순서로 떠오른다(약 1.1초).
        // 페이드가 끝난 모습을 찍도록 넉넉히 기다린다.
        Thread.sleep(forTimeInterval: 6.0)
        dismissSystemAlerts(app)
        // 2026-12-24 수정(318e402): 배지 문구·빼꼼 땅콩 마크·버튼 4개가 모두 완전히 보이는지 기록.
        let badge = app.staticTexts["링크로 담는 맛집 지도"]
        print("STEP login_badge_exists=\(badge.exists) images=\(app.images.count)")
        for label in ["카카오로 시작하기", "네이버로 시작하기", "Apple로 로그인", "Google로 로그인"] {
            let b = exactButton(app, label)
            let exists = b.exists
            print("STEP login_button \(label) exists=\(exists) hittable=\(exists && b.isHittable) frame=\(exists ? b.frame : .zero)")
        }
        shot("01-login")
        if !loginReady {
            print("LOGIN_DEBUG_BEGIN")
            print(String(app.debugDescription.prefix(6000)))
            print("LOGIN_DEBUG_END")
            XCTFail("Login screen did not appear")
            return
        }

        // 2) 둘러보기(좌표 탭) → 첫 실행 안내(온보딩 가이드) 또는 지도 홈.
        tapCenter(app, browse, "둘러보기")
        let addButton = exactButton(app, "땅콩 담기")
        let laterButton = app.buttons.matching(NSPredicate(format: "label IN %@", ["나중에 하기", "나중에 할게요"])).firstMatch
        let nextButton = exactButton(app, "다음")
        let guideDeadline = Date().addingTimeInterval(90)
        var guideShown = false
        while Date() < guideDeadline {
            if addButton.exists && addButton.isHittable { break }
            if (laterButton.exists && laterButton.isHittable) || (nextButton.exists && nextButton.isHittable) {
                guideShown = true
                break
            }
            dismissSystemAlerts(app)
            Thread.sleep(forTimeInterval: 1.0)
        }
        print("STEP after_browse guide=\(guideShown) add=\(addButton.exists)")
        if guideShown {
            // 첫 실행 안내는 홈 위를 덮는다. 한 장 남기고 '나중에 하기' 로 닫는다.
            Thread.sleep(forTimeInterval: 1.2)
            shot("02-first-run-guide")
            if laterButton.exists && laterButton.isHittable {
                tapCenter(app, laterButton, "나중에 하기")
            } else {
                let close = exactButton(app, "사용 방법 닫기")
                if close.exists && close.isHittable {
                    tapCenter(app, close, "사용 방법 닫기")
                } else if nextButton.exists {
                    tapCenter(app, nextButton, "다음")
                }
            }
            Thread.sleep(forTimeInterval: 2.0)
            dismissSystemAlerts(app)
        }
        var homeReady = addButton.waitForExistence(timeout: 75)
        if !homeReady {
            dismissSystemAlerts(app)
            homeReady = addButton.waitForExistence(timeout: 20)
        }
        print("STEP home_ready=\(homeReady)")
        if !homeReady {
            print("HOME_DEBUG_BEGIN")
            print(String(app.debugDescription.prefix(6000)))
            print("HOME_DEBUG_END")
            shot("02-home-not-ready")
            XCTFail("Home screen did not appear after browsing")
            return
        }
        Thread.sleep(forTimeInterval: 1.5)
        dismissSystemAlerts(app)

        // 안내가 아직 남아 있으면 한 장 남기고 닫는다.
        if laterButton.exists && laterButton.isHittable {
            shot("02b-guide-after")
            tapCenter(app, laterButton, "나중에 하기(2)")
            Thread.sleep(forTimeInterval: 1.8)
            dismissSystemAlerts(app)
        }
        // 메타·폴더·장소를 불러와 그리기를 마칠 시간을 준다.
        Thread.sleep(forTimeInterval: 6.0)
        dismissSystemAlerts(app)
        shot("03-map-home")

        // 3) 지도 검색 패널 (게스트는 숨김일 수 있음)
        let searchOpen = exactButton(app, "장소 검색 열기")
        if searchOpen.exists && searchOpen.isHittable {
            tapCenter(app, searchOpen, "장소 검색 열기")
            Thread.sleep(forTimeInterval: 1.6)
            dismissSystemAlerts(app)
            shot("04-map-search")
            let closeSearch = exactButton(app, "장소 검색 닫기")
            if closeSearch.exists && closeSearch.isHittable {
                tapCenter(app, closeSearch, "장소 검색 닫기")
            } else {
                let cancel = exactButton(app, "검색 닫기")
                if cancel.exists && cancel.isHittable { tapCenter(app, cancel, "검색 닫기") }
            }
            Thread.sleep(forTimeInterval: 1.2)
        } else {
            print("STEP map_search_entry_missing")
        }

        // 4) 폴더 탭
        tapBottomTab(app, label: "폴더", x: 0.375)
        Thread.sleep(forTimeInterval: 2.5)
        dismissSystemAlerts(app)
        shot("06-folders")

        // 5) 동선 입구: 게스트는 담은 곳이 없어 안내 토스트가 뜬다(저장 없이 확인 가능한 동선 화면).
        var routeEntry = anyLabel(app, "label BEGINSWITH %@", "동선 짜기")
        if !(routeEntry.exists && routeEntry.isHittable) {
            // 폴더 화면에 없으면 지도 홈 시트에서 찾는다.
            tapBottomTab(app, label: "지도", x: 0.125)
            Thread.sleep(forTimeInterval: 2.0)
            routeEntry = anyLabel(app, "label BEGINSWITH %@", "동선 짜기")
        }
        if routeEntry.waitForExistence(timeout: 6), routeEntry.isHittable {
            tapCenter(app, routeEntry, "동선 짜기 입구")
            Thread.sleep(forTimeInterval: 0.7)
            shot("07-route-entry-hint")
            Thread.sleep(forTimeInterval: 1.4)
        } else {
            print("STEP route_entry_missing")
        }

        // 6) 폴더 관리 화면
        let manage = exactButton(app, "폴더 관리")
        if !(manage.exists && manage.isHittable) {
            tapBottomTab(app, label: "폴더", x: 0.375)
            Thread.sleep(forTimeInterval: 1.8)
        }
        if manage.waitForExistence(timeout: 5), manage.isHittable {
            tapCenter(app, manage, "폴더 관리")
            Thread.sleep(forTimeInterval: 2.0)
            dismissSystemAlerts(app)
            shot("08-folder-manage")
            let back = exactButton(app, "뒤로")
            if back.exists && back.isHittable {
                tapCenter(app, back, "뒤로")
            } else {
                let close = exactButton(app, "닫기")
                if close.exists && close.isHittable { tapCenter(app, close, "닫기") }
            }
            Thread.sleep(forTimeInterval: 1.3)
        } else {
            print("STEP folder_manage_missing")
        }

        // 7) 내 정보
        tapBottomTab(app, label: "내 정보", x: 0.875)
        let accountClose = exactButton(app, "내 정보 닫기")
        let accountReady = accountClose.waitForExistence(timeout: 8)
        print("STEP account_ready=\(accountReady)")
        Thread.sleep(forTimeInterval: 1.6)
        dismissSystemAlerts(app)
        shot("09-account")
        if accountReady, accountClose.isHittable {
            tapCenter(app, accountClose, "내 정보 닫기")
            Thread.sleep(forTimeInterval: 1.2)
        }

        // 8) 지도 탭으로 복귀
        tapBottomTab(app, label: "지도", x: 0.125)
        Thread.sleep(forTimeInterval: 2.2)
        shot("10-map-home-after")

        print("GUEST_BROWSE_SCREENS_DONE iso=\(isoNow())")
    }

    // MARK: - 2) 담기 시트 best effort (1차에서 idle 대기가 멈췄던 단계)

    @MainActor func testAddSheetFromHome() {
        continueAfterFailure = true
        print("TEST_START add_sheet iso=\(isoNow())")
        disableIdleWaitIfPossible()
        let app = XCUIApplication(bundleIdentifier: appBundleId)
        let addButton = exactButton(app, "땅콩 담기")
        if !(app.state == .runningForeground && addButton.exists) {
            // 앞 테스트가 남긴 상태가 아니면 로그인/둘러보기에서 홈까지 간다.
            app.launch()
            let browse = exactButton(app, "둘러보기")
            if browse.waitForExistence(timeout: 30) {
                Thread.sleep(forTimeInterval: 3.0)
                tapCenter(app, browse, "둘러보기(재진입)")
                let laterButton = app.buttons.matching(NSPredicate(format: "label IN %@", ["나중에 하기", "나중에 할게요"])).firstMatch
                Thread.sleep(forTimeInterval: 3.0)
                if laterButton.exists && laterButton.isHittable { tapCenter(app, laterButton, "나중에 하기(재진입)") }
            }
            _ = addButton.waitForExistence(timeout: 40)
        }
        Thread.sleep(forTimeInterval: 2.0)
        if !addButton.exists {
            print("ADD_STEP add_button_missing")
            return
        }
        print("ADD_STEP before_tap iso=\(isoNow()) frame=\(addButton.frame)")
        tapCenter(app, addButton, "땅콩 담기")
        Thread.sleep(forTimeInterval: 3.0)
        print("ADD_STEP after_tap iso=\(isoNow()) state=\(app.state.rawValue)")
        let title = app.staticTexts["땅콩 담기"]
        let linkInput = app.textFields["링크 입력"]
        let close = exactButton(app, "닫기")
        print("ADD_STEP probe title_exists=\(title.exists) link_input_exists=\(linkInput.exists) close_exists=\(close.exists)")
        shot("05-add-sheet")
        Thread.sleep(forTimeInterval: 1.2)
        shot("05b-add-sheet-settled")

        // 닫기: 라벨이 같은 요소가 여러 개면 가장 작은 것(닫기 버튼)을 누른다.
        let closes = app.buttons.matching(NSPredicate(format: "label == '닫기'")).allElementsBoundByIndex
        var smallest: XCUIElement?
        for c in closes where c.exists && c.frame.width > 0 {
            print("ADD_STEP close_candidate frame=\(c.frame)")
            if smallest == nil || c.frame.width * c.frame.height < smallest!.frame.width * smallest!.frame.height {
                smallest = c
            }
        }
        if let c = smallest, c.isHittable {
            tapCenter(app, c, "닫기")
            Thread.sleep(forTimeInterval: 1.5)
            shot("05c-after-close")
        } else {
            print("ADD_STEP close_button_missing")
        }
        print("ADD_SHEET_DONE iso=\(isoNow())")
    }

    // MARK: - 3) iOS 공유 확장 best effort (Safari → 공유 → 땅콩)

    /// 앱 트리들에서 라벨이 같은 요소(버튼이든 글자든)를 찾는다 — Safari 첫 실행 안내는
    /// Safari 프로세스 밖(SpringBoard 등)에 그려지는 경우도 있다.
    @MainActor private func findAnywhere(_ apps: [XCUIApplication], label: String) -> XCUIElement? {
        for a in apps {
            let b = a.buttons[label].firstMatch
            if b.exists && b.isHittable && b.frame.width > 0 { return b }
            let d = a.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
            if d.exists && d.isHittable && d.frame.width > 0 { return d }
        }
        return nil
    }

    /// Safari 첫 실행 안내("Continue" / 시트 닫기 X 등)를 넘긴다.
    @MainActor private func clearSafariOnboarding(_ safari: XCUIApplication, rounds: Int = 10) {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let apps = [safari, springboard]
        let labels = ["Continue", "계속", "Not Now", "나중에", "Close", "Done", "OK", "확인"]
        for _ in 0..<rounds {
            var tapped = false
            for label in labels {
                if let b = findAnywhere(apps, label: label) {
                    print("SHARE_STEP onboarding_tap=\(label) frame=\(b.frame)")
                    b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                    tapped = true
                    Thread.sleep(forTimeInterval: 1.3)
                    break
                }
            }
            if !tapped { break }
        }
    }

    /// Safari 에서 example.com 을 열고 공유 시트에서 `땅콩` 공유 확장을 띄워 본다.
    /// 화면 캡처(11 ~ 16)와 단계 로그만 남기고, 무엇이 막혀도 XCTFail 로 실행을 멈추지 않는다.
    @MainActor func testShareExtensionFromSafari() {
        continueAfterFailure = true
        print("TEST_START share iso=\(isoNow())")
        disableIdleWaitIfPossible()
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let apps = [safari, springboard]
        safari.launch()
        Thread.sleep(forTimeInterval: 4.0)
        print("SHARE_STEP safari_launched state=\(safari.state.rawValue) iso=\(isoNow())")

        clearSafariOnboarding(safari)
        // 시작 페이지 꾸미기 시트("Start Page")가 떠 있으면 X 로 닫는다(버튼 라벨이 안 잡히면 좌표).
        if findAnywhere(apps, label: "Start Page") != nil {
            print("SHARE_STEP start_page_sheet_present")
            var closed = false
            for label in ["Close", "Done", "닫기", "완료"] {
                if let b = findAnywhere(apps, label: label) {
                    print("SHARE_STEP start_page_close=\(label) frame=\(b.frame)")
                    b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                    closed = true
                    break
                }
            }
            if !closed {
                print("SHARE_STEP start_page_close_coord")
                safari.coordinate(withNormalizedOffset: CGVector(dx: 0.883, dy: 0.13)).tap()
            }
            Thread.sleep(forTimeInterval: 1.5)
            clearSafariOnboarding(safari)
        }
        shot("11-safari-start")

        // 주소창 열기 → (첫 실행 안내가 이어서 뜨면 넘기고) → URL 입력 → 이동
        let addressPred = NSPredicate(
            format: "label CONTAINS[c] 'Address' OR label CONTAINS[c] '주소' OR label CONTAINS[c] 'Search or enter' OR label CONTAINS[c] '검색 또는 웹' OR label CONTAINS[c] '웹 검색'"
        )
        let addressButton = safari.buttons.matching(addressPred).firstMatch
        if addressButton.exists && addressButton.isHittable {
            print("SHARE_STEP address_button=\(addressButton.label)")
            addressButton.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        } else {
            print("SHARE_STEP address_fallback_coord")
            safari.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.925)).tap()
        }
        Thread.sleep(forTimeInterval: 1.8)
        clearSafariOnboarding(safari)
        shot("11b-safari-after-address-tap")

        var typed = false
        for attempt in 0..<4 {
            let field = safari.textFields.firstMatch
            if field.exists && field.isHittable {
                field.tap()
                Thread.sleep(forTimeInterval: 0.6)
                for chunk in ["https://", "example.com", "/"] {
                    field.typeText(chunk)
                    Thread.sleep(forTimeInterval: 0.4)
                }
                Thread.sleep(forTimeInterval: 0.8)
                let go = safari.keyboards.buttons.matching(
                    NSPredicate(format: "label IN %@", ["go", "Go", "이동", "이동하기", "검색", "Search"])
                ).firstMatch
                if go.exists && go.isHittable {
                    print("SHARE_STEP keyboard_go=\(go.label)")
                    go.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                } else {
                    print("SHARE_STEP keyboard_go_missing return_key")
                    safari.typeText("\n")
                }
                typed = true
                break
            }
            print("SHARE_STEP textfield_missing attempt=\(attempt) safari_textfields=\(safari.textFields.count) springboard_fields=\(springboard.textFields.count)")
            clearSafariOnboarding(safari, rounds: 5)
            if addressButton.exists && addressButton.isHittable {
                addressButton.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            } else {
                safari.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.925)).tap()
            }
            Thread.sleep(forTimeInterval: 1.8)
            clearSafariOnboarding(safari, rounds: 5)
        }
        print("SHARE_STEP url_typed=\(typed)")
        Thread.sleep(forTimeInterval: 5.0)
        dismissSystemAlerts(safari)
        shot("12-safari-page")

        // 공유 버튼 — iOS 26 Safari 는 공유를 아래 오른쪽 `•••` 메뉴 안으로 옮겼다.
        // 5차에서 `•••` 메뉴 안내 팝오버("View Bookmarks, Share Menu, and Open Tabs")가 떠 있던 것을 보고
        // 팝오버 → ••• 좌표 탭 → Share 항목 순서로 시도한다.
        let sharePred = NSPredicate(
            format: "label == 'Share' OR label == '공유' OR label == 'Share…' OR label == '공유…' OR label CONTAINS[c] 'share' OR label CONTAINS[c] '공유'"
        )
        var shared = false
        // 팝오버가 떠 있으면 먼저 닫는다.
        let popoverHint = safari.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'View Bookmarks'")).firstMatch
        let popHint2 = springboard.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'View Bookmarks'")).firstMatch
        if popoverHint.exists || popHint2.exists {
            print("SHARE_STEP menu_popover_present")
            if let closeP = findAnywhere(apps, label: "Close") {
                print("SHARE_STEP popover_close=\(closeP.label) frame=\(closeP.frame)")
                closeP.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            } else {
                print("SHARE_STEP popover_close_coord")
                safari.coordinate(withNormalizedOffset: CGVector(dx: 0.90, dy: 0.71)).tap()
            }
            Thread.sleep(forTimeInterval: 1.2)
        }
        // 공유 버튼이 바로 보이면(구형 배치) 먼저 시도.
        let shareButton = safari.buttons.matching(sharePred).firstMatch
        if shareButton.exists && shareButton.isHittable {
            print("SHARE_STEP share_button=\(shareButton.label)")
            shareButton.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            shared = true
        } else {
            // ••• 메뉴 열기 (아래 오른쪽)
            print("SHARE_STEP more_menu_coord")
            safari.coordinate(withNormalizedOffset: CGVector(dx: 0.853, dy: 0.925)).tap()
            Thread.sleep(forTimeInterval: 1.8)
            shot("13a-safari-menu")
            // 메뉴 안에서 Share 항목 찾기 — 버튼/글자 어디든.
            var shareItem: XCUIElement?
            for label in ["Share", "공유", "Share…", "공유…"] {
                if let it = findAnywhere(apps, label: label) { shareItem = it; break }
            }
            if shareItem == nil {
                shareItem = safari.buttons.matching(sharePred).firstMatch.exists ? safari.buttons.matching(sharePred).firstMatch : nil
            }
            if let item = shareItem {
                print("SHARE_STEP share_menu_item=\(item.label) frame=\(item.frame)")
                item.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                shared = true
            } else {
                print("SHARE_STEP share_menu_item_missing")
                print("SHARE_DEBUG_BEGIN")
                print(String(safari.debugDescription.prefix(4000)))
                print("SHARE_DEBUG_END")
            }
        }
        print("SHARE_STEP share_sheet_opened=\(shared)")
        Thread.sleep(forTimeInterval: 2.5)
        shot("13-share-sheet")

        if shared {
            // 공유 시트에서 '땅콩' 확장 찾기 — 안 보이면 앱 줄을 왼쪽으로 밀어 본다.
            let extPred = NSPredicate(
                format: "label CONTAINS '땅콩' OR label CONTAINS 'PinmapShare' OR identifier CONTAINS 'PinmapShare'"
            )
            func findExtension() -> XCUIElement? {
                let el = safari.descendants(matching: .any).matching(extPred).firstMatch
                if el.exists { return el }
                let el2 = springboard.descendants(matching: .any).matching(extPred).firstMatch
                if el2.exists { return el2 }
                return nil
            }
            var picked: XCUIElement?
            for attempt in 0..<4 {
                if let el = findExtension() {
                    print("SHARE_STEP ext_candidate attempt=\(attempt) label=\(el.label) hittable=\(el.isHittable) frame=\(el.frame)")
                    if el.isHittable { picked = el; break }
                    let f = el.frame
                    if f.midY > 0 && f.midY < safari.frame.height - 1 {
                        let from = safari.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: safari.frame.width - 24, dy: f.midY))
                        let to = safari.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 24, dy: f.midY))
                        from.press(forDuration: 0.05, thenDragTo: to)
                        Thread.sleep(forTimeInterval: 1.0)
                        continue
                    }
                }
                print("SHARE_STEP ext_not_found attempt=\(attempt)")
                Thread.sleep(forTimeInterval: 1.0)
            }
            if picked == nil { picked = findExtension() }
            if let el = picked {
                print("SHARE_STEP ext_tap label=\(el.label) frame=\(el.frame)")
                el.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                // 공유 확장이 전체 화면(어두운 배경 + 흰 하단 카드)으로 뜬다.
                Thread.sleep(forTimeInterval: 3.5)
                shot("14-share-extension")
                let title = safari.staticTexts["어떤 폴더에 저장할까요?"]
                let sbTitle = springboard.staticTexts["어떤 폴더에 저장할까요?"]
                let save = safari.buttons.matching(NSPredicate(format: "label BEGINSWITH '내 장소에 저장'")).firstMatch
                let sbSave = springboard.buttons.matching(NSPredicate(format: "label BEGINSWITH '내 장소에 저장'")).firstMatch
                print("SHARE_STEP title safari=\(title.exists) springboard=\(sbTitle.exists) save safari=\(save.exists) springboard=\(sbSave.exists)")
                Thread.sleep(forTimeInterval: 2.5)
                shot("15-share-extension-loaded")
                if !title.exists && !sbTitle.exists {
                    print("SHARE_DEBUG_BEGIN")
                    print(String(safari.debugDescription.prefix(6000)))
                    print("SHARE_DEBUG_END")
                }
                // 닫기 — '공유 창 닫기' 라벨을 가진 요소 중 가장 좁은 것(닫기 버튼)을 누른다.
                let closeCandidates = safari.buttons.matching(NSPredicate(format: "label == '공유 창 닫기'")).allElementsBoundByIndex
                var closeButton: XCUIElement?
                for c in closeCandidates where c.exists && c.frame.width > 0 {
                    print("SHARE_STEP close_candidate frame=\(c.frame)")
                    if closeButton == nil || c.frame.width < closeButton!.frame.width { closeButton = c }
                }
                if let c = closeButton, c.isHittable {
                    c.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                    Thread.sleep(forTimeInterval: 1.5)
                    shot("16-share-closed")
                } else {
                    let sbClose = springboard.buttons["공유 창 닫기"].firstMatch
                    if sbClose.exists && sbClose.isHittable {
                        sbClose.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                        Thread.sleep(forTimeInterval: 1.5)
                        shot("16-share-closed")
                    } else {
                        print("SHARE_STEP close_button_missing")
                    }
                }
            } else {
                print("SHARE_STEP ext_tap_skipped")
                print("SHARE_DEBUG_BEGIN")
                print(String(safari.debugDescription.prefix(6000)))
                print("SHARE_DEBUG_END")
            }
        }

        print("SHARE_EXTENSION_DONE iso=\(isoNow())")
    }
}
