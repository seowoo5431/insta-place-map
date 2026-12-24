import Foundation
import XCTest

/// 땅콩 0.2.0 (1691) 무서명·시뮬레이터 빌드의 주요 화면을 게스트(둘러보기) 흐름으로 캡처한다.
///
/// - 로그인 없이 `둘러보기` 만 누른다. 저장·삭제 같은 실서버 쓰기는 하지 않는다.
/// - 화면 캡처는 (1) XCTest 첨부(xcresult) 와 (2) UI 테스트 러너의 Documents/SimShots PNG 두 곳에 남긴다.
///   러너 컨테이너에서 직접 꺼낼 수 있어 xcresulttool 이 실패해도 스크린샷을 잃지 않는다.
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

    @MainActor func testGuestBrowseScreens() {
        continueAfterFailure = true
        let app = XCUIApplication(bundleIdentifier: appBundleId)
        app.launch()

        // 1) 첫 화면(로그인). 스플래시 인트로가 걷히고 '둘러보기' 가 나타날 때까지 기다린다.
        let browse = exactButton(app, "둘러보기")
        let loginReady = browse.waitForExistence(timeout: 45)
        print("STEP login_ready=\(loginReady)")
        // 로그인 화면은 스플래시 뒤에 배지→제목→버튼→둘러보기 순서로 떠오른다(약 0.9초).
        // 페이드가 끝난 모습을 찍도록 넉넉히 기다린다.
        Thread.sleep(forTimeInterval: 6.0)
        dismissSystemAlerts(app)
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
}
