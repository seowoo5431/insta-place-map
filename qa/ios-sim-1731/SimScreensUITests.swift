import Foundation
import XCTest

/// 땅콩 0.2.0 (1731 · 소스 101c8ea) 무서명·시뮬레이터 빌드의 주요 화면을 게스트(둘러보기) 흐름으로 캡처한다.
///
/// - 로그인 없이 `둘러보기` 만 누른다. 저장·삭제 같은 실서버 쓰기는 하지 않는다.
/// - 화면 캡처는 (1) XCTest 첨부(xcresult) 와 (2) UI 테스트 러너의 Documents/SimShots PNG 두 곳에 남긴다.
///   러너 컨테이너에서 직접 꺼낼 수 있어 xcresulttool 이 실패해도 스크린샷을 잃지 않는다.
/// - `testShareExtensionFromSafari` 는 Safari 에서 링크를 공유해 땅콩 공유 시트(ShareViewController)가
///   시뮬레이터에서 실제로 뜨는지 보는 **best effort** 확인이다. 실패해도 XCTFail 로 실행을 멈추지 않는다.
final class SimScreensUITests: XCTestCase {
    private let appBundleId = "com.seowoo.pinmap"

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
            print("SHOT \(name)")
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
                        b.tap()
                        tapped = true
                        break
                    }
                }
                if !tapped {
                    let b = alert.buttons.firstMatch
                    if b.exists && b.isHittable {
                        b.tap()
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

    /// 하단 탭(지도·폴더·내 정보)은 접근성 라벨이 컨테이너에 안 붙는 경우가 있어
    /// 라벨이 화면 아래쪽에 있으면 라벨로, 아니면 탭 칸 좌표로 누른다.
    @MainActor private func tapBottomTab(_ app: XCUIApplication, label: String, x: CGFloat) {
        let tab = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
        if tab.waitForExistence(timeout: 2), tab.exists, tab.isHittable,
           tab.frame.minY > app.frame.height * 0.78 {
            print("TAB_BY_LABEL \(label)")
            tab.tap()
            return
        }
        print("TAB_BY_COORD \(label) x=\(x)")
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.93)).tap()
    }

    // MARK: - 1) 게스트 둘러보기 화면 캡처 (01 ~ 10)

    @MainActor func testGuestBrowseScreens() {
        continueAfterFailure = true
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
            print(app.debugDescription)
            print("LOGIN_DEBUG_END")
            XCTFail("Login screen did not appear")
            return
        }

        // 2) 둘러보기 → 첫 실행 안내(온보딩 가이드) 또는 지도 홈.
        //    서버(무료 플랜)가 잠들어 있으면 첫 응답이 오래 걸릴 수 있어 넉넉히 기다린다.
        browse.tap()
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
                laterButton.tap()
            } else {
                let close = exactButton(app, "사용 방법 닫기")
                if close.exists && close.isHittable { close.tap() } else if nextButton.exists { nextButton.tap() }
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
            print(app.debugDescription)
            print("HOME_DEBUG_END")
            shot("02-home-not-ready")
            XCTFail("Home screen did not appear after browsing")
            return
        }
        Thread.sleep(forTimeInterval: 1.5)
        dismissSystemAlerts(app)

        // 안내가 아직 남아 있으면 한 장 남기고 닫는다.
        if laterButton.waitForExistence(timeout: 2), laterButton.isHittable {
            shot("02b-guide-after")
            laterButton.tap()
            Thread.sleep(forTimeInterval: 1.8)
            dismissSystemAlerts(app)
        }
        // 메타·폴더·장소를 불러와 그리기를 마칠 시간을 준다.
        Thread.sleep(forTimeInterval: 6.0)
        dismissSystemAlerts(app)
        shot("03-map-home")

        // 3) 지도 검색 패널
        let searchOpen = exactButton(app, "장소 검색 열기")
        if searchOpen.waitForExistence(timeout: 6), searchOpen.isHittable {
            searchOpen.tap()
            Thread.sleep(forTimeInterval: 1.6)
            dismissSystemAlerts(app)
            shot("04-map-search")
            let closeSearch = exactButton(app, "장소 검색 닫기")
            if closeSearch.waitForExistence(timeout: 4), closeSearch.isHittable {
                closeSearch.tap()
            } else {
                let cancel = exactButton(app, "검색 닫기")
                if cancel.exists && cancel.isHittable { cancel.tap() }
            }
            Thread.sleep(forTimeInterval: 1.2)
        } else {
            print("STEP map_search_entry_missing")
        }

        // 4) 담기 시트
        if addButton.waitForExistence(timeout: 4), addButton.isHittable {
            addButton.tap()
            Thread.sleep(forTimeInterval: 1.8)
            dismissSystemAlerts(app)
            shot("05-add-sheet")
            let close = exactButton(app, "닫기")
            if close.waitForExistence(timeout: 4), close.isHittable {
                close.tap()
            } else {
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
            }
            Thread.sleep(forTimeInterval: 1.3)
        } else {
            print("STEP add_button_missing")
        }

        // 5) 폴더 탭
        tapBottomTab(app, label: "폴더", x: 0.375)
        Thread.sleep(forTimeInterval: 2.5)
        dismissSystemAlerts(app)
        shot("06-folders")

        // 6) 동선 입구: 게스트는 담은 곳이 없어 안내 토스트가 뜬다(저장 없이 확인 가능한 동선 화면).
        let routeEntry = anyLabel(app, "label BEGINSWITH %@", "동선 짜기")
        if routeEntry.waitForExistence(timeout: 6), routeEntry.isHittable {
            routeEntry.tap()
            Thread.sleep(forTimeInterval: 0.7)
            shot("07-route-entry-hint")
            Thread.sleep(forTimeInterval: 1.4)
        } else {
            print("STEP route_entry_missing")
        }

        // 7) 폴더 관리 화면
        let manage = exactButton(app, "폴더 관리")
        if manage.waitForExistence(timeout: 5), manage.isHittable {
            manage.tap()
            Thread.sleep(forTimeInterval: 2.0)
            dismissSystemAlerts(app)
            shot("08-folder-manage")
            let back = exactButton(app, "뒤로")
            if back.waitForExistence(timeout: 4), back.isHittable {
                back.tap()
            } else {
                let close = exactButton(app, "닫기")
                if close.exists && close.isHittable { close.tap() }
            }
            Thread.sleep(forTimeInterval: 1.3)
        } else {
            print("STEP folder_manage_missing")
        }

        // 8) 내 정보
        tapBottomTab(app, label: "내 정보", x: 0.875)
        let accountClose = exactButton(app, "내 정보 닫기")
        let accountReady = accountClose.waitForExistence(timeout: 8)
        print("STEP account_ready=\(accountReady)")
        Thread.sleep(forTimeInterval: 1.6)
        dismissSystemAlerts(app)
        shot("09-account")
        if accountReady, accountClose.isHittable {
            accountClose.tap()
            Thread.sleep(forTimeInterval: 1.2)
        }

        // 9) 지도 탭으로 복귀
        tapBottomTab(app, label: "지도", x: 0.125)
        Thread.sleep(forTimeInterval: 2.2)
        shot("10-map-home-after")

        print("GUEST_BROWSE_SCREENS_DONE")
    }

    // MARK: - 2) iOS 공유 확장 best effort (Safari → 공유 → 땅콩)

    /// Safari 에서 example.com 을 열고 공유 시트에서 `땅콩` 공유 확장을 띄워 본다.
    /// 화면 캡처(11 ~ 16)와 단계 로그만 남기고, 무엇이 막혀도 XCTFail 로 실행을 멈추지 않는다.
    @MainActor func testShareExtensionFromSafari() {
        continueAfterFailure = true
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        safari.launch()
        Thread.sleep(forTimeInterval: 4.0)
        print("SHARE_STEP safari_launched state=\(safari.state.rawValue)")

        // 첫 실행 안내가 있으면 넘긴다.
        for label in ["Continue", "계속", "Start Browsing", "Not Now", "나중에", "확인", "OK"] {
            let b = safari.buttons[label]
            if b.exists && b.isHittable {
                print("SHARE_STEP onboarding_tap=\(label)")
                b.tap()
                Thread.sleep(forTimeInterval: 1.0)
            }
        }
        shot("11-safari-start")

        // 주소창 열기 → URL 입력 → 이동
        let addressPred = NSPredicate(
            format: "label CONTAINS[c] 'Address' OR label CONTAINS[c] '주소' OR label CONTAINS[c] 'Search or enter' OR label CONTAINS[c] '검색 또는 웹'"
        )
        let addressButton = safari.buttons.matching(addressPred).firstMatch
        if addressButton.waitForExistence(timeout: 4), addressButton.isHittable {
            print("SHARE_STEP address_button=\(addressButton.label)")
            addressButton.tap()
        } else if safari.textFields.firstMatch.waitForExistence(timeout: 2), safari.textFields.firstMatch.isHittable {
            print("SHARE_STEP address_textfield_direct")
            safari.textFields.firstMatch.tap()
        } else {
            print("SHARE_STEP address_fallback_coord")
            safari.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.92)).tap()
        }
        Thread.sleep(forTimeInterval: 1.2)

        let field = safari.textFields.firstMatch
        if field.waitForExistence(timeout: 5), field.isHittable {
            field.tap()
            Thread.sleep(forTimeInterval: 0.5)
            field.typeText("https://example.com/")
            Thread.sleep(forTimeInterval: 0.8)
            let go = safari.keyboards.buttons.matching(
                NSPredicate(format: "label IN %@", ["go", "Go", "이동", "이동하기", "검색", "Search"])
            ).firstMatch
            if go.exists && go.isHittable {
                print("SHARE_STEP keyboard_go=\(go.label)")
                go.tap()
            } else {
                print("SHARE_STEP keyboard_go_missing return_key")
                safari.typeText("\n")
            }
            print("SHARE_STEP url_typed")
        } else {
            print("SHARE_STEP textfield_missing")
        }
        Thread.sleep(forTimeInterval: 5.0)
        dismissSystemAlerts(safari)
        shot("12-safari-page")

        // 공유 버튼
        let sharePred = NSPredicate(
            format: "label == 'Share' OR label == '공유' OR label == 'Share…' OR label == '공유…' OR label CONTAINS[c] 'share' OR label CONTAINS[c] '공유'"
        )
        var shared = false
        let shareButton = safari.buttons.matching(sharePred).firstMatch
        if shareButton.waitForExistence(timeout: 4), shareButton.isHittable {
            print("SHARE_STEP share_button=\(shareButton.label)")
            shareButton.tap()
            shared = true
        } else {
            let menu = safari.buttons.matching(
                NSPredicate(format: "label CONTAINS[c] 'Page Menu' OR label CONTAINS[c] 'More' OR label CONTAINS[c] '더보기' OR label CONTAINS[c] '메뉴'")
            ).firstMatch
            if menu.waitForExistence(timeout: 3), menu.isHittable {
                print("SHARE_STEP page_menu=\(menu.label)")
                menu.tap()
                Thread.sleep(forTimeInterval: 1.5)
                let b2 = safari.buttons.matching(sharePred).firstMatch
                if b2.waitForExistence(timeout: 3), b2.isHittable {
                    print("SHARE_STEP share_button_in_menu=\(b2.label)")
                    b2.tap()
                    shared = true
                }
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
                    c.tap()
                    Thread.sleep(forTimeInterval: 1.5)
                    shot("16-share-closed")
                } else {
                    let sbClose = springboard.buttons["공유 창 닫기"].firstMatch
                    if sbClose.exists && sbClose.isHittable {
                        sbClose.tap()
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

        print("SHARE_EXTENSION_DONE")
    }
}
