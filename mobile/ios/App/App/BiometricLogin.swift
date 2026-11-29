import UIKit
import WebKit
import Security
import LocalAuthentication
import Capacitor

// Face ID в оболочке: вход по сохранённым почте и паролю (Keychain) и замок при
// открытии. Спек — docs/superpowers/specs/2026-10-20-face-id-app-lock-design.md § 3.
//
// Политика хранения: запись читается только текущим набором лиц/пальцев
// (.biometryCurrentSet), только на этом устройстве и только пока на нём стоит код
// (WhenPasscodeSetThisDeviceOnly) — в бэкап не попадает. Запасного входа по коду
// устройства нет ни при чтении, ни при проверке замка: код знает не только владелец.

private let keychainService = "de.kepwise.app.login"
private let lockKey = "kw.lock"
// Сколько секунд в фоне прощается без повторной проверки Face ID.
let LOCK_AFTER: TimeInterval = 300

enum LockFlag {
    static var enabled: Bool {
        get { UserDefaults.standard.bool(forKey: lockKey) }
        set { UserDefaults.standard.set(newValue, forKey: lockKey) }
    }
}

// MARK: - Плагин

@objc(BiometricLoginPlugin)
public class BiometricLoginPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BiometricLoginPlugin"
    public let jsName = "BiometricLogin"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "has", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setLock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getLock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unlock", returnType: CAPPluginReturnPromise)
    ]

    @objc func available(_ call: CAPPluginCall) {
        let context = LAContext()
        var error: NSError?
        let ok = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
        let kind = context.biometryType == .touchID ? "touchId" : "faceId"
        call.resolve(["available": ok, "kind": kind])
    }

    @objc func has(_ call: CAPPluginCall) {
        // Без окна Face ID: запись под биометрией отвечает «нужно взаимодействие»
        // (errSecInteractionNotAllowed) — значит, она есть. interactionNotAllowed —
        // замена устаревшего kSecUseAuthenticationUIFail с тем же смыслом.
        let context = LAContext()
        context.interactionNotAllowed = true
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecMatchLimit as String: kSecMatchLimitOne,
            kSecUseAuthenticationContext as String: context
        ]
        let status = SecItemCopyMatching(query as CFDictionary, nil)
        call.resolve(["stored": status == errSecSuccess || status == errSecInteractionNotAllowed])
    }

    @objc func save(_ call: CAPPluginCall) {
        let account = call.getString("account") ?? ""
        let secret = call.getString("secret") ?? ""
        guard !account.isEmpty, !secret.isEmpty, let data = secret.data(using: .utf8) else {
            call.reject("Empty account or secret", "invalid")
            return
        }
        var acError: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(
            nil,
            kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
            .biometryCurrentSet,
            &acError
        ) else {
            call.reject("Access control unavailable", "failed")
            return
        }
        // Один слот: старая запись затирается.
        Keychain.deleteAll()
        let attributes: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account,
            kSecValueData as String: data,
            kSecAttrAccessControl as String: access
        ]
        let status = SecItemAdd(attributes as CFDictionary, nil)
        if status == errSecSuccess {
            call.resolve(["ok": true])
        } else {
            call.reject("Keychain add failed: \(status)", "failed")
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        let reason = call.getString("reason") ?? NSLocalizedString("lock_reason", comment: "")
        if let blocked = Self.biometryProblem() {
            call.reject(blocked, blocked)
            return
        }
        let context = LAContext()
        context.localizedReason = reason
        context.localizedFallbackTitle = "" // без кнопки «Ввести код»
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecMatchLimit as String: kSecMatchLimitOne,
            kSecReturnAttributes as String: true,
            kSecReturnData as String: true,
            kSecUseAuthenticationContext as String: context
        ]
        // SecItemCopyMatching держит поток, пока открыто окно Face ID.
        DispatchQueue.global(qos: .userInitiated).async {
            var result: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &result)
            switch status {
            case errSecSuccess:
                guard let item = result as? [String: Any],
                      let account = item[kSecAttrAccount as String] as? String,
                      let data = item[kSecValueData as String] as? Data,
                      let secret = String(data: data, encoding: .utf8) else {
                    call.reject("Unreadable item", "failed")
                    return
                }
                call.resolve(["account": account, "secret": secret])
            case errSecUserCanceled:
                call.reject("Cancelled", "cancelled")
            case errSecItemNotFound:
                // Нет записи или набор лиц сменился — запись считается стёртой.
                Keychain.deleteAll()
                call.reject("Not found", "notFound")
            case errSecAuthFailed:
                if Self.biometryProblem() == "lockout" {
                    call.reject("Biometry locked out", "lockout")
                } else {
                    call.reject("Authentication failed", "failed")
                }
            default:
                call.reject("Keychain read failed: \(status)", "failed")
            }
        }
    }

    @objc func clear(_ call: CAPPluginCall) {
        Keychain.deleteAll()
        call.resolve(["ok": true])
    }

    @objc func setLock(_ call: CAPPluginCall) {
        LockFlag.enabled = call.getBool("enabled") ?? false
        call.resolve(["ok": true])
    }

    @objc func getLock(_ call: CAPPluginCall) {
        call.resolve(["enabled": LockFlag.enabled])
    }

    // Снять крышку можно только со страницы входа kepwise.de: там данных нет.
    // Любая другая страница (в том числе www/offline.html — иначе авиарежим снимал
    // бы замок без Face ID) получает отказ, крышка остаётся. Зовёт только гостевая
    // страница входа — ею и кончается «Выйти» на крышке.
    @objc func unlock(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard Self.isLoginPage(self.bridge?.webView?.url) else {
                call.reject("forbidden", "forbidden")
                return
            }
            let cover = LockCover.shared
            // Страница входа зовёт unlock() при каждом показе: без крышки показанное
            // поверх страницы не наше дело — ничего не закрываем.
            guard cover.isShown else {
                cover.hide()
                call.resolve(["ok": true])
                return
            }
            // Сначала закрыть показанное поверх страницы (просмотр, «Поделиться»), потом
            // снять крышку — иначе оно осталось бы над страницей входа.
            cover.closePresented { outcome in
                switch outcome {
                case .closed:
                    // Просмотр, который QuickLook ещё ставит на экран, не всплывёт над входом.
                    FilePreviewPlugin.cancelPending()
                    cover.hide()
                    call.resolve(["ok": true])
                case .unlockedMeanwhile:
                    // Крышку уже сняли (Face ID) — или сняли и поставили новую: её не трогаем.
                    call.resolve(["ok": true])
                case .alert, .stuck:
                    // «Выйти» тут могли и не нажимать — его текстов не показываем, крышка как есть.
                    call.reject("Cover stays: content on screen could not be closed", "busy")
                }
            }
        }
    }

    // Только сам сайт: на других поддоменах (gps.kepwise.de и прочие) своя /login —
    // не наша страница входа, и снимать с неё крышку нельзя.
    static func isLoginPage(_ url: URL?) -> Bool {
        guard let url = url, url.scheme == "https", let host = url.host?.lowercased() else {
            return false
        }
        let ourHost = host == "kepwise.de" || host == "www.kepwise.de"
        return ourHost && (url.path == "/login" || url.path.hasPrefix("/login/"))
    }

    func emitSignOut() {
        notifyListeners("lockSignOut", data: [:])
    }

    // "lockout" — биометрия заблокирована после неудач; "unavailable" — нет или выключена.
    static func biometryProblem() -> String? {
        let context = LAContext()
        var error: NSError?
        if context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) {
            return nil
        }
        if let code = error.map({ LAError.Code(rawValue: $0.code) }), code == .biometryLockout {
            return "lockout"
        }
        return "unavailable"
    }
}

private enum Keychain {
    static func deleteAll() {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService
        ]
        SecItemDelete(query as CFDictionary)
    }
}

// MARK: - Крышка-замок

// Нативная крышка поверх окна: веб-шторка опаздывает (SSR рисуется до гидратации).
// Состояния: скрыта; «приватность» (ушли в фон — размытие в переключателе, проверка
// не нужна); «закрыто» (нужен Face ID — снимается только успехом или unlock() с гостевой
// страницы входа; «Выйти» ведёт туда, а крышку не снимает).
// Биометрия выключена в системе — тоже «закрыто», но без «Повторить»: только «Выйти».
//
// Крышка живёт в своём окне выше .alert: всё, что окно приложения покажет позже
// (просмотр QuickLook, «Поделиться», алерты), ложится под неё. Пока крышка стоит, её
// окно — ключевое: клавиатура (в т.ч. внешняя) и VoiceOver достаются ей, а не странице.
final class LockCover: UIView {
    static let shared = LockCover()

    weak var plugin: BiometricLoginPlugin?
    weak var webView: WKWebView?

    private(set) var isShown = false
    private var needsAuth = false
    private var verifying = false
    private var verifyWhenActive = false
    private var attempt = 0
    // Растёт при каждом снятии: отложенный шаг closePresented и проверка выхода узнают по
    // нему, что крышку, ради которой они ждали, уже сняли.
    private var hideCount = 0
    // Номер нажатия «Выйти»: проверка через 8 с отвечает только за своё нажатие.
    private var signOutRound = 0
    private var resignedAt: Date?
    private var context: LAContext?
    // Тип биометрии — из контекста, у которого уже вызван canEvaluatePolicy
    // (у свежего LAContext biometryType всегда .none).
    private var biometryType: LABiometryType = .none

    // Окно крышки. UIKit окна не удерживает — держим сами; снятая крышка окно только
    // прячет, следующий показ его переиспользует.
    private var coverWindow: UIWindow?
    // Окно приложения, спрятанное от VoiceOver, — ему же вернуть голос при снятии.
    private weak var coveredWindow: UIWindow?

    private let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterialDark))
    private let logo = UIImageView(image: UIImage(named: "Splash"))
    private let titleLabel = UILabel()
    private let messageLabel = UILabel()
    private let retryButton = UIButton(type: .system)
    private let signOutButton = UIButton(type: .system)

    private init() {
        super.init(frame: .zero)
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        backgroundColor = .clear

        blur.frame = bounds
        blur.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(blur)

        logo.contentMode = .scaleAspectFill
        logo.layer.cornerRadius = 28
        logo.clipsToBounds = true
        logo.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            logo.widthAnchor.constraint(equalToConstant: 120),
            logo.heightAnchor.constraint(equalToConstant: 120)
        ])

        titleLabel.text = NSLocalizedString("lock_title", comment: "")
        titleLabel.font = .preferredFont(forTextStyle: .title3)
        titleLabel.textColor = .white
        titleLabel.textAlignment = .center
        titleLabel.numberOfLines = 0

        messageLabel.font = .preferredFont(forTextStyle: .subheadline)
        messageLabel.textColor = UIColor(white: 1, alpha: 0.75)
        messageLabel.textAlignment = .center
        messageLabel.numberOfLines = 0

        var retryConfig = UIButton.Configuration.filled()
        retryConfig.title = NSLocalizedString("lock_retry_button", comment: "")
        retryConfig.baseBackgroundColor = UIColor(red: 0x1d / 255, green: 0x5c / 255, blue: 1, alpha: 1)
        retryConfig.baseForegroundColor = .white
        retryConfig.cornerStyle = .medium
        retryConfig.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 24, bottom: 12, trailing: 24)
        retryButton.configuration = retryConfig
        retryButton.addTarget(self, action: #selector(retryTapped), for: .touchUpInside)

        signOutButton.setTitle(NSLocalizedString("lock_signout_button", comment: ""), for: .normal)
        signOutButton.titleLabel?.font = .preferredFont(forTextStyle: .body)
        signOutButton.setTitleColor(UIColor(white: 1, alpha: 0.85), for: .normal)
        signOutButton.addTarget(self, action: #selector(signOutTapped), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [logo, titleLabel, messageLabel, retryButton, signOutButton])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 14
        stack.setCustomSpacing(24, after: logo)
        stack.setCustomSpacing(24, after: messageLabel)
        stack.translatesAutoresizingMaskIntoConstraints = false
        blur.contentView.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: blur.contentView.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: blur.contentView.centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: blur.contentView.leadingAnchor, constant: 32),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: blur.contentView.trailingAnchor, constant: -32)
        ])
        setControls(visible: false)
        // Ключ у крышки могут увести: окно приложения при запуске (makeKeyAndVisible),
        // поле страницы под крышкой, ставшее first responder. Пока крышка стоит — вернуть.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(windowBecameKey(_:)),
            name: UIWindow.didBecomeKeyNotification,
            object: nil
        )
    }

    // VoiceOver не должен дотянуться до страницы под крышкой.
    override var accessibilityViewIsModal: Bool {
        get { true }
        set {}
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    // MARK: Показ

    /// verifying: true — нужна проверка Face ID (крышка не снимется без успеха);
    /// false — только размытие при уходе в фон.
    func show(verifying: Bool) {
        if verifying { needsAuth = true }
        if !isShown {
            messageLabel.text = nil
            setControls(visible: false)
        }
        isShown = true
        install()
    }

    /// Ставит окно крышки поверх всего и делает его ключевым. Зовётся несколько раз: из
    /// show() (на холодном старте — в viewDidLoad, окно приложения ещё не на экране), из
    /// SceneDelegate после makeKeyAndVisible (тот забрал ключ — вернуть) и при уходе в фон.
    func install() {
        guard isShown, let app = appWindow(), let scene = app.windowScene else { return }
        if coverWindow?.windowScene !== scene {
            coverWindow?.isHidden = true
            let window = UIWindow(windowScene: scene)
            window.windowLevel = UIWindow.Level(rawValue: UIWindow.Level.alert.rawValue + 1)
            let root = LockCoverController()
            window.rootViewController = root
            frame = root.view.bounds
            root.view.addSubview(self)
            coverWindow = window
        }
        guard let window = coverWindow else { return }
        let appeared = window.isHidden
        window.isHidden = false
        if !window.isKeyWindow { window.makeKey() }
        guard appeared || coveredWindow !== app else { return }
        // Клавиатура живёт в своём окне над крышкой — убрать, чтобы в скрытую
        // страницу нельзя было печатать.
        app.endEditing(true)
        // VoiceOver не должен дотянуться до страницы под крышкой.
        coveredWindow?.accessibilityElementsHidden = false
        app.accessibilityElementsHidden = true
        coveredWindow = app
        window.rootViewController?.setNeedsStatusBarAppearanceUpdate()
        UIAccessibility.post(notification: .screenChanged, argument: self)
    }

    func hide() {
        isShown = false
        needsAuth = false
        verifying = false
        verifyWhenActive = false
        attempt += 1 // ответ Face ID, пришедший после снятия крышки, игнорируется
        hideCount += 1
        // Окно Face ID от прерванной проверки (unlock() со страницы входа) закрыть сразу.
        context?.invalidate()
        context = nil
        coveredWindow?.accessibilityElementsHidden = false
        coveredWindow = nil
        guard let window = coverWindow, !window.isHidden else { return }
        window.isHidden = true
        let app = appWindow()
        app?.accessibilityElementsHidden = false
        // Ключ — обратно окну приложения: поле страницы снова принимает ввод.
        app?.makeKey()
        app?.rootViewController?.setNeedsStatusBarAppearanceUpdate()
        UIAccessibility.post(notification: .screenChanged, argument: nil)
    }

    /// Чем кончилось закрытие показанного поверх страницы.
    enum CloseOutcome {
        /// Поверх страницы ничего не осталось.
        case closed
        /// Крышку тем временем сняли (успешный Face ID) — закрывать уже не нам.
        case unlockedMeanwhile
        /// Поверх страницы alert/confirm страницы — закрыть его без ответа нельзя.
        case alert
        /// Закрыть не вышло за отведённые попытки (переход так и не кончился).
        case stuck
    }

    /// Закрыть всё показанное поверх страницы (просмотр, «Поделиться»): иначе после снятия
    /// крышки оно осталось бы на экране — над страницей входа, с файлом и кнопками
    /// отправки. Крышку не снимает — это решает вызвавший. Ответ — ровно один раз.
    func closePresented(_ done: @escaping (CloseOutcome) -> Void) {
        let target = hideCount
        var triesLeft = 8
        var settled = false
        func settle(_ outcome: CloseOutcome) {
            guard !settled else { return }
            settled = true
            done(outcome)
        }
        func step() {
            guard !settled else { return }
            guard isShown, hideCount == target else {
                settle(.unlockedMeanwhile)
                return
            }
            guard let root = appWindow()?.rootViewController, root.presentedViewController != nil else {
                settle(.closed)
                return
            }
            let stack = LockCover.presentedStack(over: root)
            // alert()/confirm() страницы: WebKit ждёт ответа, а закрытое без ответа окно
            // роняет приложение. Ответить за человека нельзя — крышка остаётся.
            if stack.contains(where: { $0 is UIAlertController }) {
                settle(.alert)
                return
            }
            // QuickLook ещё встаёт на экран (готовит себя, бывает — секундами): ждать его
            // нельзя — отменить. Он невидим и закроется сам, едва появится.
            if stack.count == 1, let preview = stack.first as? FilePreviewController, preview.isBeingPresented {
                FilePreviewPlugin.cancelPending()
                settle(.closed)
                return
            }
            guard triesLeft > 0 else {
                settle(.stuck)
                return
            }
            triesLeft -= 1
            // Посреди показа или закрытия UIKit отклоняет dismiss и не зовёт его
            // completion — дождаться конца перехода.
            if stack.contains(where: { $0.isBeingPresented || $0.isBeingDismissed }) {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { step() }
                return
            }
            root.dismiss(animated: false) { step() }
            // Отказ без completion — проверить ещё раз самим.
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { step() }
        }
        step()
    }

    // Ключ увели, пока крышка стоит, — вернуть. Не внутри самой смены ключа: асинхронно.
    @objc private func windowBecameKey(_ note: Notification) {
        guard isShown, let window = coverWindow, !window.isHidden,
              let other = note.object as? UIWindow, other !== window,
              other.windowScene === window.windowScene else { return }
        DispatchQueue.main.async {
            guard self.isShown, !window.isHidden, !window.isKeyWindow else { return }
            window.makeKey()
        }
    }

    // MARK: Проверка

    func verify() {
        guard isShown, !verifying else { return }
        needsAuth = true
        verifying = true
        verifyWhenActive = false
        attempt += 1
        let current = attempt
        messageLabel.text = nil
        setControls(visible: false)

        let context = LAContext()
        self.context = context
        context.localizedFallbackTitle = "" // без кнопки «Ввести код»
        var error: NSError?
        let canEvaluate = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
        biometryType = context.biometryType
        guard canEvaluate else {
            finish(current, success: false, code: error.map { LAError.Code(rawValue: $0.code) } ?? nil)
            return
        }
        context.evaluatePolicy(
            .deviceOwnerAuthenticationWithBiometrics,
            localizedReason: NSLocalizedString("lock_reason", comment: "")
        ) { success, err in
            let code = (err as? LAError)?.code
            DispatchQueue.main.async { self.finish(current, success: success, code: code) }
        }
    }

    private func finish(_ current: Int, success: Bool, code: LAError.Code?) {
        guard current == attempt, isShown else { return }
        verifying = false
        context = nil
        if success {
            hide()
            return
        }
        switch code {
        case .biometryNotAvailable?, .biometryNotEnrolled?, .passcodeNotSet?:
            // Биометрию выключили в системе (или сняли код устройства — тогда Face ID
            // выключается вместе с ним). Крышка НЕ снимается и флаг не трогаем: кто
            // знает код телефона, иначе выключил бы Face ID для KEPwise в настройках
            // iOS и вошёл бы в живую сессию. Только «Выйти»: флаг после выхода снимает
            // гостевая страница входа (setLock(false)).
            // Вернулись в приложение (например, из Настроек, включив Face ID
            // обратно) — проверим ещё раз сами. Тот же набор кодов read() называет
            // «unavailable».
            verifyWhenActive = true
            messageLabel.text = NSLocalizedString("lock_biometry_off", comment: "")
            setControls(visible: true, retry: false)
        case .systemCancel?, .appCancel?:
            // Сцена ушла из активных (холодный старт до активации, звонок, уход
            // в фон): проверку повторим сами, когда приложение снова станет активным.
            // Кнопки всё равно показываем — если сцена уже активна, повтор за человеком.
            verifyWhenActive = true
            messageLabel.text = NSLocalizedString("lock_retry", comment: "")
            setControls(visible: true)
        case .biometryLockout?:
            let key = biometryType == .touchID ? "lock_lockout_touchid" : "lock_lockout"
            messageLabel.text = NSLocalizedString(key, comment: "")
            setControls(visible: true)
        default:
            messageLabel.text = NSLocalizedString("lock_retry", comment: "")
            setControls(visible: true)
        }
    }

    // MARK: Жизненный цикл сцены

    func sceneWillResignActive() {
        // Окно Face ID тоже уводит сцену из активных — его не считаем уходом в фон.
        guard LockFlag.enabled, !verifying else { return }
        if !needsAuth { resignedAt = Date() }
        show(verifying: false)
    }

    func sceneDidBecomeActive() {
        guard isShown, !verifying else { return }
        if needsAuth {
            // Закрыто: ждём «Повторить» или «Выйти» — кроме прерванной системой проверки.
            if verifyWhenActive { verify() }
            return
        }
        let away = resignedAt.map { Date().timeIntervalSince($0) } ?? 0
        if away >= LOCK_AFTER {
            verify()
        } else {
            hide()
        }
    }

    // MARK: Кнопки

    @objc private func retryTapped() {
        verify()
    }

    // «Выйти» крышку не снимает и флаг замка не трогает: крышку снимет гостевая страница
    // входа (unlock()), флаг выключит она же (setLock(false)). Иначе выход без связи
    // (авиарежим: страница выхода не грузится, offline.html ведёт в /fleet) оставлял живую
    // сессию без крышки и без Face ID. Face ID всё это время работает и снимает крышку, как
    // всегда. Keychain не трогаем: вход по Face ID остаётся.
    @objc private func signOutTapped() {
        signOutRound += 1
        let round = signOutRound
        say("lock_signing_out")
        // Второе нажатие, пока идёт выход, — не второй выход.
        setButtons(enabled: false)
        // Сначала закрыть показанное поверх страницы (просмотр, «Поделиться»): иначе оно
        // осталось бы над страницей входа.
        closePresented { outcome in
            switch outcome {
            case .closed:
                // Просмотр, который QuickLook ещё ставит на экран, не всплывёт потом.
                FilePreviewPlugin.cancelPending()
                self.plugin?.emitSignOut()
                if let url = URL(string: "https://kepwise.de/login?signout=1") {
                    self.webView?.load(URLRequest(url: url))
                }
                self.checkSignOut(round: round, late: false)
            case .unlockedMeanwhile:
                // Face ID успел раньше: человек внутри, выходить не нужно.
                break
            case .alert:
                // Окно сообщения страницы не закрыть без ответа — помогает только перезапуск.
                self.showSignOutProblem("lock_signout_blocked")
            case .stuck:
                self.showSignOutProblem("lock_signout_retry")
            }
        }
    }

    /// Закрыть показанное не вышло: крышка стоит — сказать человеку, что делать, и вернуть кнопки.
    private func showSignOutProblem(_ key: String) {
        say(key)
        setButtons(enabled: true)
    }

    // Через 8 с крышка всё ещё стоит, а страницы входа нет (нет связи: на экране offline.html
    // или прежняя страница) — сказать об этом и вернуть кнопки. На странице входа выход ещё
    // может идти — подождать ещё раз, но не бесконечно, иначе без кнопок был бы тупик.
    private func checkSignOut(round: Int, late: Bool) {
        let target = hideCount
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) {
            // Успешный Face ID (крышку сняли) или новое «Выйти» — проверка не наша; идёт
            // проверка Face ID — её итог сам покажет кнопки.
            guard self.isShown, self.hideCount == target, self.signOutRound == round, !self.verifying else { return }
            if !late, BiometricLoginPlugin.isLoginPage(self.webView?.url) {
                self.checkSignOut(round: round, late: true)
                return
            }
            self.say("lock_signout_offline")
            self.setButtons(enabled: true)
        }
    }

    // Сообщение на крышке — и голосом VoiceOver: нажатая кнопка о нём не скажет.
    private func say(_ key: String) {
        let text = NSLocalizedString(key, comment: "")
        messageLabel.text = text
        messageLabel.isHidden = false
        UIAccessibility.post(notification: .announcement, argument: text)
    }

    private func setButtons(enabled: Bool) {
        retryButton.isEnabled = enabled
        signOutButton.isEnabled = enabled
    }

    private func setControls(visible: Bool, retry: Bool = true) {
        messageLabel.isHidden = !visible
        retryButton.isHidden = !visible || !retry
        signOutButton.isHidden = !visible
        setButtons(enabled: true)
    }

    /// Окно приложения — то, что SceneDelegate создал под страницу. Не окно крышки: став
    /// ключевым, оно нашлось бы поиском по key само. И не системное окно клавиатуры.
    private func appWindow() -> UIWindow? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let ordered = scenes.filter { $0.activationState == .foregroundActive }
            + scenes.filter { $0.activationState != .foregroundActive }
        for scene in ordered {
            if let window = (scene.delegate as? SceneDelegate)?.window, window !== coverWindow {
                return window
            }
        }
        let windows = ordered.flatMap { $0.windows }.filter { $0 !== coverWindow }
        return windows.first(where: { $0.isKeyWindow })
            ?? windows.first(where: { $0.windowLevel == .normal })
    }

    // Всё, что показано поверх страницы, снизу вверх.
    private static func presentedStack(over root: UIViewController) -> [UIViewController] {
        var stack: [UIViewController] = []
        var next = root.presentedViewController
        while let controller = next {
            stack.append(controller)
            next = controller.presentedViewController
        }
        return stack
    }
}

// Корень окна крышки: сам вид прозрачный, рисует крышка. Строка состояния светлая — под
// ней тёмное размытие; повороты — как у приложения: iPhone только портрет (№108).
private final class LockCoverController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        UIDevice.current.userInterfaceIdiom == .phone ? .portrait : .all
    }
}
