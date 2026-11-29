import XCTest

/// Прогонщик сценариев для оболочки KEPwise в симуляторе.
///
/// Симулятор командами не нажимает и не поворачивается — это умеет только XCUITest. Чтобы не
/// пересобирать тесты под каждый экран, сценарий лежит в JSON: список шагов (нажать, свайпнуть,
/// повернуть, снять экран). Путь к нему — в KW_SCENARIO, папка для снимков и итога — в KW_OUT
/// (обе переменные передаёт `run.sh` через TEST_RUNNER_…). Шаги описаны в README рядом.
final class ScenarioRunner: XCTestCase {
    struct Step: Decodable {
        let op: String
        /// Что искать (вхождение в подпись элемента) или что печатать.
        var text: String?
        /// button | link | text | field | image | any
        var kind: String?
        var index: Int?
        /// Доли экрана 0…1.
        var x: Double?
        var y: Double?
        var x2: Double?
        var y2: Double?
        var seconds: Double?
        var name: String?
        var orientation: String?
        /// app (по умолчанию) | springboard — системные окна (разрешения, «Поделиться» живёт в app).
        var scope: String?
        var scale: Double?
        var velocity: Double?
        var hold: Double?
        /// Для assert: ждём, что элемента НЕТ.
        var absent: Bool?
        /// Для launch: аргументы этого запуска (["-kw.lock", "YES"] — значение UserDefaults).
        var args: [String]?
    }

    struct Outcome: Encodable {
        let i: Int
        let op: String
        let ok: Bool
        let ms: Int
        let note: String
    }

    override func setUp() {
        continueAfterFailure = true
    }

    func testScenario() throws {
        let env = ProcessInfo.processInfo.environment
        guard let scenarioPath = env["KW_SCENARIO"], let outDir = env["KW_OUT"] else {
            throw XCTSkip("KW_SCENARIO / KW_OUT не заданы")
        }
        let steps = try JSONDecoder().decode([Step].self, from: Data(contentsOf: URL(fileURLWithPath: scenarioPath)))
        try FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

        let app = XCUIApplication(bundleIdentifier: env["KW_BUNDLE"] ?? "de.kepwise.app")
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        var outcomes: [Outcome] = []

        func root(_ s: Step) -> XCUIApplication { s.scope == "springboard" ? springboard : app }

        func find(_ s: Step) -> XCUIElement {
            let type: XCUIElement.ElementType
            switch s.kind ?? "any" {
            case "button": type = .button
            case "link": type = .link
            case "text": type = .staticText
            case "field": type = .textField
            case "image": type = .image
            default: type = .any
            }
            let needle = s.text ?? ""
            let query = root(s).descendants(matching: type)
                .matching(NSPredicate(format: "label CONTAINS[c] %@ OR placeholderValue CONTAINS[c] %@", needle, needle))
            return query.element(boundBy: s.index ?? 0)
        }

        func point(_ s: Step, _ x: Double?, _ y: Double?) -> XCUICoordinate {
            root(s).coordinate(withNormalizedOffset: CGVector(dx: x ?? 0.5, dy: y ?? 0.5))
        }

        func save() {
            if let data = try? JSONEncoder().encode(outcomes) {
                try? data.write(to: URL(fileURLWithPath: outDir + "/result.json"))
            }
        }

        for (i, s) in steps.enumerated() {
            let started = Date()
            var ok = true
            var note = ""
            let timeout = s.seconds ?? 15

            switch s.op {
            case "launch":
                // Холодный старт: сколько до окна и до первого содержимого страницы.
                app.terminate()
                // Аргументы — только этого запуска: шаг без args запускает без них.
                app.launchArguments = s.args ?? []
                let t0 = Date()
                app.launch()
                let web = app.webViews.firstMatch.waitForExistence(timeout: 40)
                let webMs = Int(Date().timeIntervalSince(t0) * 1000)
                if let needle = s.text {
                    var probe = s
                    probe.text = needle
                    ok = find(probe).waitForExistence(timeout: timeout)
                } else {
                    ok = web
                }
                note = "webview=\(web) after \(webMs) ms; content after \(Int(Date().timeIntervalSince(t0) * 1000)) ms"
            case "terminate":
                app.terminate()
            case "activate":
                app.activate()
            case "home":
                XCUIDevice.shared.press(.home)
            case "wait":
                Thread.sleep(forTimeInterval: s.seconds ?? 1)
            case "waitFor":
                ok = find(s).waitForExistence(timeout: timeout)
                note = ok ? "found" : "NOT found: \(s.text ?? "")"
            case "assert":
                let exists = find(s).waitForExistence(timeout: s.absent == true ? 2 : timeout)
                ok = s.absent == true ? !exists : exists
                note = "exists=\(exists)"
            case "tap":
                let el = find(s)
                if el.waitForExistence(timeout: timeout) {
                    if el.isHittable {
                        el.tap()
                    } else {
                        // Не «нажимаемый» по мнению XCUITest (перекрыт, за краем) — жмём в центр рамки.
                        el.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                        note = "not hittable, tapped center; frame=\(el.frame)"
                    }
                } else {
                    ok = false
                    note = "NOT found: \(s.text ?? "")"
                }
            case "tapXY":
                point(s, s.x, s.y).tap()
            case "doubleTapXY":
                point(s, s.x, s.y).doubleTap()
            case "longPress":
                if s.text != nil {
                    let el = find(s)
                    if el.waitForExistence(timeout: timeout) { el.press(forDuration: 1.0) } else { ok = false; note = "NOT found" }
                } else {
                    point(s, s.x, s.y).press(forDuration: 1.0)
                }
            case "swipe":
                // Палец от (x, y) к (x2, y2); seconds — сколько держать перед движением.
                point(s, s.x, s.y).press(forDuration: s.seconds ?? 0.05, thenDragTo: point(s, s.x2, s.y2))
            case "flick":
                point(s, s.x, s.y).press(
                    forDuration: 0.02, thenDragTo: point(s, s.x2, s.y2), withVelocity: .fast, thenHoldForDuration: 0)
            case "drag":
                // Полный контроль: seconds — держать перед движением, velocity — точек в секунду,
                // hold — держать в конце (жесту с порогом «дотянул/не дотянул» это важно).
                point(s, s.x, s.y).press(
                    forDuration: s.seconds ?? 0.05, thenDragTo: point(s, s.x2, s.y2),
                    withVelocity: XCUIGestureVelocity(rawValue: CGFloat(s.velocity ?? 400)), thenHoldForDuration: s.hold ?? 0)
            case "edgeBack":
                // Системный жест «назад»: от самого левого края вправо.
                point(s, 0.0, s.y ?? 0.5).press(forDuration: 0.05, thenDragTo: point(s, 0.85, s.y ?? 0.5))
            case "edgeForward":
                point(s, 1.0, s.y ?? 0.5).press(forDuration: 0.05, thenDragTo: point(s, 0.15, s.y ?? 0.5))
            case "pinch":
                let scale = CGFloat(s.scale ?? 2)
                app.webViews.firstMatch.pinch(withScale: scale, velocity: scale >= 1 ? 1 : -1)
            case "type":
                app.typeText(s.text ?? "")
            case "rotate":
                switch s.orientation ?? "portrait" {
                case "landscapeLeft": XCUIDevice.shared.orientation = .landscapeLeft
                case "landscapeRight": XCUIDevice.shared.orientation = .landscapeRight
                case "portraitUpsideDown": XCUIDevice.shared.orientation = .portraitUpsideDown
                default: XCUIDevice.shared.orientation = .portrait
                }
                Thread.sleep(forTimeInterval: 1.2)
            case "screenshot":
                let file = outDir + "/" + (s.name ?? "step-\(i)") + ".png"
                do {
                    try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: file))
                    note = file
                } catch {
                    ok = false
                    note = "write failed: \(error)"
                }
            case "dump":
                // Дерево доступности — чтобы найти подпись элемента для следующего шага.
                let file = outDir + "/" + (s.name ?? "tree-\(i)") + ".txt"
                try? root(s).debugDescription.write(toFile: file, atomically: true, encoding: .utf8)
                note = file
            case "frame":
                let w = app.windows.firstMatch.frame
                note = "window=\(Int(w.width))x\(Int(w.height)) orientation=\(XCUIDevice.shared.orientation.rawValue) keyboard=\(app.keyboards.count > 0)"
            default:
                ok = false
                note = "unknown op"
            }

            outcomes.append(Outcome(i: i, op: s.op, ok: ok, ms: Int(Date().timeIntervalSince(started) * 1000), note: note))
            save()
        }
        // Провал шага — не провал прогона: итог читают из result.json, там видно каждый шаг.
    }
}
