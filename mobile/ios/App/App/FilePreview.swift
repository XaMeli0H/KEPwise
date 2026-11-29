import UIKit
import WebKit
import QuickLook
import Capacitor

// Системный просмотр файла (QuickLook) в оболочке: документ сотрудника открывается
// штатным окном iOS с кнопками «Готово» и «Поделиться» — без пометок (Markup) и без
// переходов по ссылкам внутри документа, как в просмотрщике сайта. Спек —
// docs/superpowers/specs/2026-11-28-document-preview-design.md § 6.5.
//
// Открываем только файлы из Caches/downloads/ приложения: туда веб-часть кладёт
// скачанный документ, и любой другой путь плагину подсунуть нельзя. После закрытия
// окна файл удаляется: документы сотрудников не должны копиться на устройстве.
//
// QuickLook встаёт на экран с задержкой (готовит просмотр, бывает — секунды). Поэтому
// ответ — только когда окно показано, а показ, который за это время отменили (сайт —
// методом cancel, когда нажатие перестало быть в силе; замок — cancelPending) или который
// пришёл на страницу входа, закрывается сам, едва появится.

@objc(FilePreviewPlugin)
public class FilePreviewPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FilePreviewPlugin"
    public let jsName = "FilePreview"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise)
    ]

    // Для замка (cancelPending): плагин, через который открывали просмотр.
    private static weak var current: FilePreviewPlugin?

    // Сильная ссылка: QLPreviewController держит dataSource и delegate слабо.
    // Не nil — окно показано или ещё в пути, второе поверх не открываем.
    private var session: FilePreviewSession?

    @objc func open(_ call: CAPPluginCall) {
        guard let uri = call.getString("uri"),
              let url = URL(string: uri), url.isFileURL,
              let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first,
              Self.isAllowedCacheFile(url, caches: caches) else {
            call.reject("File is not in the app cache", "invalid")
            return
        }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) else {
            call.reject("File not found", "missing")
            return
        }
        // Каталог не открываем: закрытие удалило бы папку целиком.
        guard !isDirectory.boolValue else {
            call.reject("Not a file", "invalid")
            return
        }
        // Тот же список типов, что у сайта (systemPreviewAllowed): HTML, SVG и прочее
        // системному просмотру не отдаём, даже если сайт ошибся (решение владельца В3).
        guard FilePreviewPlugin.previewableExtensions.contains(url.pathExtension.lowercased()) else {
            call.reject("File type is not supported", "unsupported")
            return
        }
        let title = call.getString("title")
        let item = PreviewItem(url: url, title: (title?.isEmpty == false ? title : nil) ?? url.lastPathComponent)

        DispatchQueue.main.async { [self] in
            FilePreviewPlugin.current = self
            guard self.session == nil else {
                call.reject("Another preview is open", "busy")
                return
            }
            // На странице входа документов нет; открытие, пришедшее после «Выйти»
            // на замке, не должно всплыть над ней.
            guard !BiometricLoginPlugin.isLoginPage(self.bridge?.webView?.url) else {
                call.reject("Login page", "busy")
                return
            }
            guard let host = self.bridge?.viewController else {
                call.reject("No view controller", "unavailable")
                return
            }
            // Показывать можно, только когда хост на экране и ничем не занят (поверх ничего,
            // переходов нет): иначе UIKit молча откажет, и ответ на вызов не придёт никогда.
            guard host.viewIfLoaded?.window != nil,
                  host.transitionCoordinator == nil,
                  !host.isBeingPresented, !host.isBeingDismissed,
                  host.presentedViewController == nil else {
                call.reject("Something else is on screen", "busy")
                return
            }
            // QLPreviewController — UIViewController, трогаем только на main.
            guard QLPreviewController.canPreview(item) else {
                call.reject("File type is not supported", "unsupported")
                return
            }
            let session = FilePreviewSession(item: item, call: call) { [weak self] ended in
                if self?.session === ended { self?.session = nil }
            }
            let controller = FilePreviewController()
            controller.dataSource = session
            controller.delegate = session
            // «Выйти» на замке закрывает всё показанное программно — делегат может
            // не услышать этого, поэтому уборка ещё и на жизненном цикле самого окна.
            controller.onGone = { [weak session] in session?.finish() }
            // Окно появилось, а показ уже не нужен: его отменили (сайт, замок), страница — уже
            // вход, или сеанс давно закончил сторож — окну без сеанса незачем быть на экране.
            controller.shouldClose = { [weak self, weak session] in
                guard let session = session else { return true }
                return session.isCancelled || BiometricLoginPlugin.isLoginPage(self?.bridge?.webView?.url)
            }
            session.controller = controller
            self.session = session
            // QuickLook встаёт на экран с задержкой — отвечаем, когда окно показано
            // (если до того показ не отменили: тогда ответ уже ушёл — «cancelled»).
            host.present(controller, animated: true) { session.presented() }
            // Сторож: UIKit мог молча отбросить отложенный показ (хост к тому времени показал
            // другое) — тогда не будет ни ответа, ни закрытия. 25 с без показа — уборка.
            DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak session, weak controller] in
                guard let session = session, session.isWaiting, controller?.viewIfLoaded?.window == nil else { return }
                session.finish()
            }
        }
    }

    // Сайт: нажатие перестало быть в силе (✕, «назад», другая страница, новое «открыть»),
    // пока QuickLook встаёт на экран, — отменить показ тем же путём, что и замок. Иначе окно
    // всплыло бы потом поверх того, что уже на экране. Ответ — всегда успех.
    @objc func cancel(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            self.session?.cancel()
            call.resolve()
        }
    }

    /// Замок: «Выйти» и снятие крышки со страницы входа. Показ, который ещё в пути, не должен
    /// всплыть потом (появившись, закроется сам и до того невидим); показанный — закрыть сразу.
    static func cancelPending() {
        current?.session?.cancel()
    }

    // Расширения, которые сайт отдаёт системному просмотру (client.ts, SYSTEM_PREVIEW_EXT).
    static let previewableExtensions: Set<String> = [
        "pdf", "jpg", "jpeg", "png", "gif", "webp", "heic", "heif",
        "doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers", "key",
        "rtf", "txt", "csv"
    ]

    // Только Caches/downloads/ — с папками попыток сайта внутри (`downloads/<id>/<имя>`).
    // Оба пути приводим к одному виду (симлинки, «..»): префикс с «/» на конце не даёт
    // принять соседнюю папку вроде «downloads-evil».
    static func isAllowedCacheFile(_ url: URL, caches: URL) -> Bool {
        let file = url.resolvingSymlinksInPath().standardizedFileURL.path
        let root = caches.resolvingSymlinksInPath().standardizedFileURL.path
        return file.hasPrefix(root + "/downloads/")
    }

    /// Запуск приложения: Caches/downloads/ — целиком прочь (спек § 6.5). Копии от прерванных
    /// показов и отправок (приложение убили при открытом QuickLook) не живут на телефоне, даже
    /// если сайт не загрузится: без сети на экране offline.html, и уборка сайта не сработает.
    static func sweepDownloads() {
        guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return }
        try? FileManager.default.removeItem(at: caches.appendingPathComponent("downloads", isDirectory: true))
    }
}

// Окно просмотра: сообщает о своём закрытии независимо от делегата и закрывает себя само,
// если, пока QuickLook готовил показ, тот перестал быть нужен.
final class FilePreviewController: QLPreviewController {
    var onGone: (() -> Void)?
    var shouldClose: (() -> Bool)?

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        // Показ уже отменён — документ не должен мелькнуть ни на миг.
        if shouldClose?() == true { view.alpha = 0 }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard shouldClose?() == true else { return }
        view.alpha = 0
        // Не внутри завершения показа: посреди перехода UIKit закрытие отклонил бы.
        DispatchQueue.main.async { [weak self] in self?.closePreview() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Лист поверх просмотра (его «Поделиться») — не закрытие.
        guard isBeingDismissed else { return }
        fireGone()
    }

    // Окно отпустили, так и не закрыв (UIKit отбросил отложенный показ; его закрыли, пока
    // оно ещё не появилось): освободить сеанс, иначе «busy» до перезапуска и файл в кэше.
    deinit {
        if let gone = onGone {
            DispatchQueue.main.async { gone() }
        }
    }

    /// Закрыть себя вместе со всем, что показано поверх (его «Поделиться»): dismiss у самого
    /// окна закрыл бы только лист над ним. Уборка — и по завершении закрытия.
    func closePreview() {
        guard viewIfLoaded?.window != nil, !isBeingDismissed else { return }
        presentingViewController?.dismiss(animated: false) { [weak self] in self?.fireGone() }
    }

    // О закрытии — ровно один раз, что бы ни пришло первым.
    private func fireGone() {
        let gone = onGone
        onGone = nil
        gone?()
    }
}

final class PreviewItem: NSObject, QLPreviewItem {
    let previewItemURL: URL?
    let previewItemTitle: String?

    init(url: URL, title: String?) {
        previewItemURL = url
        previewItemTitle = title
        super.init()
    }
}

// Один показ: источник данных и делегат окна просмотра.
final class FilePreviewSession: NSObject, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    private let item: PreviewItem
    private var onFinish: ((FilePreviewSession) -> Void)?
    // Окно этого показа; держит его UIKit, пока оно показано.
    weak var controller: FilePreviewController?
    // Показ отменили (сайт или замок) или сеанс уже кончился: окно, появившись, закроется само.
    private(set) var isCancelled = false
    // Вызов open, который ждёт показа. Ответ ровно один: показали — resolve, отменили до
    // показа — reject «cancelled»; что придёт вторым, уже ничего не меняет.
    private var pendingCall: CAPPluginCall?

    init(item: PreviewItem, call: CAPPluginCall, onFinish: @escaping (FilePreviewSession) -> Void) {
        self.item = item
        self.pendingCall = call
        self.onFinish = onFinish
        super.init()
    }

    /// UIKit показал окно — ответить open, если показ не отменили раньше.
    func presented() {
        let call = pendingCall
        pendingCall = nil
        call?.resolve()
    }

    /// open ещё ждёт ответа: окно не показано и показ не отменён.
    var isWaiting: Bool { pendingCall != nil }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        item
    }

    // Пометки и правка выключены явно: файл только смотрят (без этого на iOS 27 кнопка
    // Markup видна).
    func previewController(_ controller: QLPreviewController, editingModeFor previewItem: QLPreviewItem) -> QLPreviewItemEditingMode {
        .disabled
    }

    // Ссылки внутри документа не открываем — как просмотрщик сайта.
    func previewController(_ controller: QLPreviewController, shouldOpen url: URL, for item: QLPreviewItem) -> Bool {
        false
    }

    /// Показ отменили (сайт или замок). Вызов open, который ещё ждёт показа, получает
    /// «cancelled». Уже показанное окно закрывается сразу; то, что ещё встаёт на экран,
    /// становится невидимым и закроется само, едва появится. Файл удалит finish().
    func cancel() {
        isCancelled = true
        if let call = pendingCall {
            pendingCall = nil
            call.reject("Preview cancelled", "cancelled")
        }
        // Сторож: отменённое окно, которое так и не появится, не держит сеанс вечно. Окно на
        // экране не трогаем — его файл ещё показывают, уберёт его закрытие.
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
            guard let session = self, session.controller?.viewIfLoaded?.window == nil else { return }
            session.finish()
        }
        guard let controller = controller else { return }
        if controller.viewIfLoaded?.window != nil, !controller.isBeingPresented {
            controller.closePreview()
        } else {
            controller.viewIfLoaded?.alpha = 0
        }
    }

    // Уборка один раз: делегат, viewDidDisappear, закрытие, deinit окна и сторожа могут прийти
    // в любом порядке. open, так и не дождавшийся показа, получает ответ — «unavailable».
    func finish() {
        guard let done = onFinish else { return }
        onFinish = nil
        // Окно, которое появится уже после конца сеанса (приложение уходило в фон посреди
        // показа), — без файла и без ответа open: пусть закроется само, а не стоит пустым.
        isCancelled = true
        if let call = pendingCall {
            pendingCall = nil
            call.reject("Preview could not be shown", "unavailable")
        }
        if let url = item.previewItemURL {
            try? FileManager.default.removeItem(at: url)
        }
        done(self)
    }

    func previewControllerDidDismiss(_ controller: QLPreviewController) { finish() }
}
