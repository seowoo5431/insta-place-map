import Foundation
import XCTest

final class LinkConsentUITests: XCTestCase {
    @MainActor private func button(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }
    @MainActor private func tap(_ app: XCUIApplication, _ label: String) {
        let item = button(app, label)
        XCTAssertTrue(item.waitForExistence(timeout: 14), "Missing: \(label)")
        item.tap()
    }
    @MainActor private func screenshot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
    @MainActor private func guest(_ app: XCUIApplication, name: String) {
        tap(app, "둘러보기")
        let skip = app.buttons.matching(NSPredicate(format: "label IN %@", ["나중에 하기", "나중에 할게요", "닫기"])).firstMatch
        if skip.waitForExistence(timeout: 4), skip.isHittable { skip.tap() }
        // In the verified simulator screen the fourth bottom tab is visible
        // but its native label is not exposed as an exact accessibility match.
        let profile = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@ OR identifier == %@", "내 정보", "내 정보")).firstMatch
        screenshot("signed-in home before opening profile")
        if profile.waitForExistence(timeout: 4), profile.isHittable {
            profile.tap()
        } else {
            print("ACCOUNT_QA_PROFILE_VISIBLE_POSITION_FALLBACK")
            print(app.debugDescription)
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.875, dy: 0.925)).tap()
        }
        XCTAssertTrue(app.staticTexts[name].waitForExistence(timeout: 15), "Wrong fixture owner; stop rather than tap account actions.")
        screenshot(name)
    }
    @MainActor private func scrollTo(_ app: XCUIApplication, _ label: String) {
        let item = button(app, label)
        let sheet = app.scrollViews.firstMatch
        for _ in 0..<5 where !item.isHittable {
            if sheet.exists { sheet.swipeUp() } else { app.swipeUp() }
        }
        XCTAssertTrue(item.isHittable, "Cannot reach \(label)")
        item.tap()
    }
    @MainActor private func confirm(_ app: XCUIApplication, title: String, label: String) {
        let heading = app.staticTexts[title].firstMatch
        XCTAssertTrue(heading.waitForExistence(timeout: 10), "Missing confirmation: \(title)")
        screenshot("confirmation before tapping: \(title)")
        let exact = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", label))
        let cancel = app.buttons.matching(NSPredicate(format: "label == %@", "취소"))
        let deadline = Date().addingTimeInterval(8)
        repeat {
            // In the custom confirmation card, Cancel and Confirm share a row.
            // Ignore the same-named setting underneath the translucent card.
            let anchors = cancel.allElementsBoundByIndex.filter { $0.isHittable && $0.frame.midY > heading.frame.midY }
            if anchors.count == 1, let anchor = anchors.first {
                let row = anchor.frame
                let visible = exact.allElementsBoundByIndex.filter {
                    $0.isHittable && !$0.frame.isEmpty && $0.frame.midX > row.maxX
                        && abs($0.frame.midY - row.midY) < 12
                }
                if let item = visible.first, visible.allSatisfy({
                    abs($0.frame.midX - item.frame.midX) < 8
                }) {
                    item.tap()
                    return
                }
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.3))
        } while Date() < deadline
        print(app.debugDescription)
        XCTFail("No unambiguous tappable confirmation in the card: \(title)")
    }
    @MainActor func testDisposableAccountLogoutAndDelete() {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "com.seowoo.pinmap.simcheck")
        app.launch()
        guest(app, name: "합성A")
        scrollTo(app, "로그아웃")
        confirm(app, title: "로그아웃할까요?", label: "로그아웃")
        XCTAssertTrue(button(app, "둘러보기").waitForExistence(timeout: 15))
        app.terminate()
        app.launch()
        XCTAssertTrue(button(app, "둘러보기").waitForExistence(timeout: 18), "Sign-out failed to survive relaunch")
        guest(app, name: "합성B")
        scrollTo(app, "계정 및 모든 데이터 삭제")
        confirm(app, title: "계정 및 모든 데이터 삭제", label: "삭제")
        XCTAssertTrue(button(app, "둘러보기").waitForExistence(timeout: 20))
        app.terminate()
        app.launch()
        XCTAssertTrue(button(app, "둘러보기").waitForExistence(timeout: 18), "Deleted session restored after relaunch")
        screenshot("anonymous after deleting B and relaunch")
        print("ACCOUNT_QA_UI_PASSED")
    }
}
