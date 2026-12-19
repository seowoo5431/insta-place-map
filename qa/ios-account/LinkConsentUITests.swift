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
    @MainActor func testDisposableAccountLogoutAndDelete() {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "com.seowoo.pinmap.simcheck")
        app.launch()
        guest(app, name: "합성A")
        scrollTo(app, "로그아웃")
        XCTAssertTrue(app.staticTexts["로그아웃할까요?"].waitForExistence(timeout: 10))
        let signOut = app.buttons.matching(NSPredicate(format: "label == %@", "로그아웃")).allElementsBoundByIndex.last
        XCTAssertTrue(signOut?.isHittable ?? false)
        signOut?.tap()
        XCTAssertTrue(button(app, "둘러보기").waitForExistence(timeout: 15))
        app.terminate()
        app.launch()
        XCTAssertTrue(button(app, "둘러보기").waitForExistence(timeout: 18), "Sign-out failed to survive relaunch")
        guest(app, name: "합성B")
        scrollTo(app, "계정 및 모든 데이터 삭제")
        XCTAssertTrue(app.staticTexts["계정 및 모든 데이터 삭제"].waitForExistence(timeout: 10), "Missing account-delete confirmation")
        tap(app, "삭제")
        XCTAssertTrue(button(app, "둘러보기").waitForExistence(timeout: 20))
        app.terminate()
        app.launch()
        XCTAssertTrue(button(app, "둘러보기").waitForExistence(timeout: 18), "Deleted session restored after relaunch")
        screenshot("anonymous after deleting B and relaunch")
        print("ACCOUNT_QA_UI_PASSED")
    }
}
