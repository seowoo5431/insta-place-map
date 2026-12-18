import Foundation
import XCTest

final class LinkConsentUITests: XCTestCase {
    @MainActor private func screen(_ title: String) {
        let snapshot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        snapshot.name = title
        snapshot.lifetime = .keepAlways
        add(snapshot)
    }
    @MainActor private func button(_ app: XCUIApplication, _ title: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label == %@", title)).firstMatch
    }
    @MainActor private func tap(_ app: XCUIApplication, _ title: String) {
        let item = button(app, title)
        XCTAssertTrue(item.waitForExistence(timeout: 12), "Missing button: \(title)")
        item.tap()
    }
    @MainActor private func started() -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "com.seowoo.pinmap.simcheck")
        app.launch()
        let guest = button(app, "둘러보기")
        if guest.waitForExistence(timeout: 14) { guest.tap() }
        let later = button(app, "나중에 하기")
        if later.waitForExistence(timeout: 7) {
            screen("01 one-page guide")
            later.tap()
        }
        XCTAssertTrue(button(app, "안 간 곳").waitForExistence(timeout: 20))
        return app
    }
    @MainActor private func denyLocationIfAsked(_ app: XCUIApplication) {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let labels = ["Don’t Allow", "Don't Allow", "허용 안 함", "허용하지 않음"]
        for root in [springboard, app] {
            let decline = root.alerts.buttons.matching(NSPredicate(format: "label IN %@", labels)).firstMatch
            if decline.waitForExistence(timeout: 3) {
                decline.tap()
                return
            }
        }
    }
    @MainActor func testMapFiltersAndSortWithoutGPS() throws {
        let app = started()
        XCTAssertTrue(button(app, "가상 첫 피자").waitForExistence(timeout: 12))
        XCTAssertTrue(button(app, "가상 방문 피자").exists)
        screen("02 two saved map pins")
        tap(app, "안 간 곳")
        XCTAssertTrue(button(app, "가상 첫 피자").waitForExistence(timeout: 10))
        let missing = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: button(app, "가상 방문 피자"))
        XCTAssertEqual(XCTWaiter.wait(for: [missing], timeout: 10), .completed)
        tap(app, "저장한 곳 미리보기 펼치기")
        tap(app, "정렬·폴더·주변 열기")
        tap(app, "정렬 바꾸기")
        let near = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ OR label == %@", "가까운 순", "가까운 순, 선택됨")).firstMatch
        XCTAssertTrue(near.waitForExistence(timeout: 8))
        near.tap()
        denyLocationIfAsked(app)
        XCTAssertTrue(button(app, "가상 첫 피자").waitForExistence(timeout: 12))
        let warning = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "지도 중심 좌표가 필요")).firstMatch
        XCTAssertFalse(warning.exists)
        screen("03 selected filter and missing GPS with retained pin")
        tap(app, "전체")
        XCTAssertTrue(button(app, "가상 방문 피자").waitForExistence(timeout: 12))
        print("MAP_QA_FILTER_SORT_RESTORE_PASSED")
    }
    @MainActor func testSearchAddressAndReturnToSavedMap() throws {
        let app = started()
        let search = app.textFields.matching(NSPredicate(format: "label == %@", "장소 이름이나 지역으로 검색")).firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 12))
        search.tap()
        XCTAssertTrue(button(app, "장소 검색 닫기").waitForExistence(timeout: 8), "MAP_QA_SEARCH_NOT_OPEN")
        screen("03a search ready")
        // Compare real keyboard taps against the previous single typeText call.
        // Never retry or fill a missing prefix programmatically.
        let keyboard = app.keyboards.firstMatch
        guard keyboard.waitForExistence(timeout: 8) else {
            XCTFail("MAP_QA_KEYBOARD_MISSING")
            return
        }
        var prefix = ""
        for character in "pizza" {
            let letter = String(character)
            let key = keyboard.keys.matching(NSPredicate(format: "label ==[c] %@", letter)).firstMatch
            guard key.waitForExistence(timeout: 3), key.isHittable else {
                XCTFail("MAP_QA_KEY_UNAVAILABLE step=\(prefix.count + 1)")
                return
            }
            key.tap()
            prefix.append(character)
            let expected = XCTNSPredicateExpectation(
                predicate: NSPredicate(format: "value ==[c] %@", prefix),
                object: search
            )
            guard XCTWaiter.wait(for: [expected], timeout: 4) == .completed else {
                screen("03b incomplete prefix")
                XCTFail("MAP_QA_PREFIX_INCOMPLETE step=\(prefix.count)")
                return
            }
            print("MAP_QA_PREFIX_CONFIRMED step=\(prefix.count)")
        }
        let entered = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "value ==[c] %@", "pizza"),
            object: search
        )
        let inputState = XCTWaiter.wait(for: [entered], timeout: 5)
        screen("03b search after typing")
        guard inputState == .completed else {
            XCTFail("MAP_QA_SEARCH_INPUT_INCOMPLETE")
            return
        }
        print("MAP_QA_SEARCH_INPUT_CONFIRMED")
        let result = app.buttons.matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", "QA Pizza Bakery", "검증로 78")).firstMatch
        let found = result.waitForExistence(timeout: 14)
        XCTAssertEqual((search.value as? String)?.lowercased(), "pizza", "MAP_QA_SEARCH_INPUT_CHANGED")
        XCTAssertTrue(found, "MAP_QA_SEARCH_RESULT_MISSING")
        screen("04 road address in new place search")
        // iOS groups the name and address under the accessible result button.
        // Keep the row capture for visual review of clipping and rendered text.
        XCTAssertTrue(result.isHittable, "MAP_QA_ADDRESS_ROW_OBSCURED")
        XCTAssertTrue(result.label.contains("대전 유성구 검증로 78"), "MAP_QA_ROAD_ADDRESS_MISSING")
        let row = XCTAttachment(screenshot: result.screenshot())
        row.name = "04a search result row"
        row.lifetime = .keepAlways
        add(row)
        print("MAP_QA_ADDRESS_BUTTON_CONFIRMED")
        let close = button(app, "장소 검색 닫기")
        if close.exists { close.tap() } else { tap(app, "검색 닫기") }
        XCTAssertTrue(button(app, "가상 첫 피자").waitForExistence(timeout: 12))
        // One extra real screen sequence beyond the user's report: open a saved pin, close it, and reopen the other.
        tap(app, "가상 첫 피자")
        tap(app, "장소 카드 닫기")
        tap(app, "가상 방문 피자")
        XCTAssertTrue(button(app, "장소 카드 닫기").waitForExistence(timeout: 10))
        screen("05 saved place switched after closing preview")
        print("MAP_QA_SEARCH_REOPEN_PASSED")
    }
}
