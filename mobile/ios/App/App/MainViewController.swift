import UIKit
import Capacitor
import WebKit

// Окно приложения. Подключено в Main.storyboard вместо стандартного CAPBridgeViewController.
class MainViewController: CAPBridgeViewController {
    /// Сборка iPad, запущенная на Mac с чипом Apple («Designed for iPad»).
    private var runsOnMac: Bool { ProcessInfo.processInfo.isiOSAppOnMac }

    // На Mac экранной клавиатуры нет, но стоит курсору попасть в поле ввода — система сообщает
    // приложению о «клавиатуре» высотой 44 pt у нижнего края (панель-помощник ввода). Плагин
    // клавиатуры в режиме `native` по этому событию сжимает область сайта, а его формула для iPad
    // на Mac отрезает не 44 pt, а около четверти окна: низ страницы то пропадал, то возвращался
    // (системный журнал магазинной сборки 1.0.1, 12.11.2026). На Mac плагин размер не трогает
    // вовсе; iPhone и iPad читают настройку как раньше.
    override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        guard runsOnMac else { return descriptor }
        var plugins = descriptor.pluginConfigurations as? [String: Any] ?? [:]
        var keyboard = plugins["Keyboard"] as? [String: Any] ?? [:]
        keyboard["resize"] = "none"
        plugins["Keyboard"] = keyboard
        descriptor.pluginConfigurations = plugins
        return descriptor
    }

    override func capacitorDidLoad() {
        // Свайп от левого края — «назад», как во всех приложениях iOS.
        // Переходы сайта (history.pushState) WebKit кладёт в ту же историю.
        webView?.allowsBackForwardNavigationGestures = true

        // Face ID: вход и замок (BiometricLogin.swift). Регистрация здесь успевает
        // до загрузки удалённой страницы — прокси плагина подставляется atDocumentStart.
        let biometric = BiometricLoginPlugin()
        bridge?.registerPluginInstance(biometric)
        LockCover.shared.plugin = biometric
        LockCover.shared.webView = webView

        // Просмотр скачанных файлов системным окном QuickLook (FilePreview.swift).
        bridge?.registerPluginInstance(FilePreviewPlugin())

        if runsOnMac {
            watchInputAssistant()
            silenceKeyboardPlugin()
            matchBrowserScale()
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // Холодный старт с включённым замком: крышка раньше, чем страница отрисуется.
        if LockFlag.enabled {
            LockCover.shared.show(verifying: true)
            LockCover.shared.verify()
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // Область ввода WebKit может появиться позже окна — повторяем, когда окно уже на экране.
        if runsOnMac { hideInputAssistant(reason: "appear") }
    }

    /// Система рисует приложение iPad на Mac уменьшенным до 77 %: окно в 1800 pt страница видит как
    /// 2338 px, поэтому колонка тонет в полях, а текст мельче, чем в браузере на том же Mac.
    /// Делаем область сайта меньше окна в те же 0,77 и растягиваем её обратно на всё окно: страница
    /// получает настоящую ширину окна и перестраивается сама, как в браузере.
    /// Что НЕ работает (проверено 12.11 на живом Mac): `pageZoom` — увеличивает картинку, а ширина
    /// страницы остаётся прежней, появляется прокрутка; метка viewport с `initial-scale` — в режиме
    /// «как настольный браузер» WebKit её игнорирует (замер: innerWidth 2338, scale 1).
    private static let macScale: CGFloat = 0.77

    /// Оболочка Capacitor делает область сайта корневым видом окна, а корневому виду размер задаёт
    /// система. Поэтому на Mac корневым становится пустой вид-подложка, а область сайта — его
    /// потомком, которому размер и растяжение задаём мы (`layoutScaledWebView`).
    private func matchBrowserScale() {
        guard let webView = webView else { return }
        let host = UIView(frame: webView.frame)
        host.backgroundColor = webView.backgroundColor ?? UIColor(red: 15 / 255, green: 27 / 255, blue: 53 / 255, alpha: 1)
        host.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.autoresizingMask = []
        view = host
        host.addSubview(webView)
        layoutScaledWebView()
    }

    private func layoutScaledWebView() {
        guard runsOnMac, let webView = webView, webView.superview === view else { return }
        let size = view.bounds.size
        guard size.width > 0, size.height > 0 else { return }
        let scale = Self.macScale
        webView.bounds = CGRect(x: 0, y: 0, width: size.width * scale, height: size.height * scale)
        webView.center = CGPoint(x: size.width / 2, y: size.height / 2)
        webView.transform = CGAffineTransform(scaleX: 1 / scale, y: 1 / scale)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutScaledWebView()
    }

    /// На Mac плагину клавиатуры делать нечего: события «клавиатура показана» приходят и без неё
    /// (курсор в поле ввода), а сайт по ним прячет нижнее меню и кнопку чата на время набора.
    /// Снимаем его подписки — страница на Mac о «клавиатуре» не узнаёт.
    private func silenceKeyboardPlugin() {
        guard let keyboard = bridge?.plugin(withName: "Keyboard") else { return }
        let center = NotificationCenter.default
        for name in [
            UIResponder.keyboardWillShowNotification, UIResponder.keyboardDidShowNotification,
            UIResponder.keyboardWillHideNotification, UIResponder.keyboardDidHideNotification,
        ] {
            center.removeObserver(keyboard, name: name, object: nil)
        }
    }

    /// Панель-помощник ввода — серая полоса у нижнего края окна на Mac, пока курсор в поле
    /// (в системном журнале: `assistant = <UIInputView … 2338×55>` при клавиатуре высотой 0).
    /// Кнопки панели принадлежат тому виду, что сейчас принимает ввод, — внутреннему виду WebKit;
    /// WebKit заново выставляет их, когда курсор попадает в поле (журнал 12.11: у WKWebView перед
    /// показом снова 2 группы), поэтому чистим и при запуске, и каждый раз, когда система собирается
    /// показать «клавиатуру», и просим её пересобрать панель.
    private var assistantObserver: NSObjectProtocol?

    private func watchInputAssistant() {
        hideInputAssistant(reason: "load")
        guard assistantObserver == nil else { return }
        assistantObserver = NotificationCenter.default.addObserver(
            forName: UIResponder.keyboardWillShowNotification, object: nil, queue: .main
        ) { [weak self] _ in
            self?.hideInputAssistant(reason: "willShow")
        }
    }

    private func firstResponder(in view: UIView) -> UIView? {
        if view.isFirstResponder { return view }
        for child in view.subviews {
            if let found = firstResponder(in: child) { return found }
        }
        return nil
    }

    private func hideInputAssistant(reason: String) {
        guard let webView = webView else { return }
        var responders: [UIResponder] = [webView] + webView.scrollView.subviews
        let focused = firstResponder(in: webView)
        if let focused = focused, !responders.contains(where: { $0 === focused }) { responders.append(focused) }
        var cleared = false
        for responder in responders {
            let item = responder.inputAssistantItem
            let had = item.leadingBarButtonGroups.count + item.trailingBarButtonGroups.count
            if had > 0 {
                item.leadingBarButtonGroups = []
                item.trailingBarButtonGroups = []
                cleared = true
            }
        }
        // Панель уже собрана с прежними кнопками — просим систему пересобрать её для вида с курсором.
        if cleared, reason != "load" { focused?.reloadInputViews() }
    }
}
