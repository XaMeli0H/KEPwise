import UIKit
import WebKit
import QuickLook
import Capacitor

// Системный просмотр файла (QuickLook) в оболочке: документ сотрудника открывается
// штатным окном iOS с кнопками «Готово» и «Поделиться». Спек —
// docs/superpowers/specs/2026-11-28-document-preview-design.md § 6.5.
//
// Открываем только файлы из Caches приложения: сюда веб-часть кладёт скачанный
// документ (downloads/<имя>), и любой другой путь плагину подсунуть нельзя.
// После закрытия окна файл удаляется: документы сотрудников не должны копиться
// на устройстве.

@objc(FilePreviewPlugin)
public class FilePreviewPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FilePreviewPlugin"
    public let jsName = "FilePreview"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise)
    ]

    // Сильная ссылка: QLPreviewController держит dataSource и delegate слабо.
    // Не nil — окно уже показано, второе поверх не открываем.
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
        let title = call.getString("title")
        let item = PreviewItem(url: url, title: (title?.isEmpty == false ? title : nil) ?? url.lastPathComponent)

        DispatchQueue.main.async {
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
            // Поверх уже что-то показано (например, лист «Поделиться»): UIKit молча
            // отказал бы, и ответ на вызов не пришёл бы никогда.
            guard host.presentedViewController == nil else {
                call.reject("Something else is on screen", "busy")
                return
            }
            // QLPreviewController — UIViewController, трогаем только на main.
            guard QLPreviewController.canPreview(item) else {
                call.reject("File type is not supported", "unsupported")
                return
            }
            let session = FilePreviewSession(item: item) { [weak self] ended in
                if self?.session === ended { self?.session = nil }
            }
            let controller = FilePreviewController()
            controller.dataSource = session
            controller.delegate = session
            // «Выйти» на замке закрывает всё показанное программно — делегат может
            // не услышать этого, поэтому уборка ещё и на жизненном цикле самого окна.
            controller.onGone = { [weak session] in session?.finish() }
            self.session = session
            host.present(controller, animated: true) { call.resolve() }
            if controller.presentingViewController == nil {
                // UIKit отказал показать: completion не придёт. Копию не удаляем:
                // «Поделиться» сайта следом перепишет и уберёт её, остальное — уборка при запуске.
                self.session = nil
                call.reject("Preview could not be shown", "unavailable")
            }
        }
    }

    // Оба пути приводим к одному виду (симлинки, «..»): префикс с «/» на конце не даёт
    // принять соседнюю папку вроде «Caches-evil».
    static func isAllowedCacheFile(_ url: URL, caches: URL) -> Bool {
        let file = url.resolvingSymlinksInPath().standardizedFileURL.path
        let root = caches.resolvingSymlinksInPath().standardizedFileURL.path
        return file.hasPrefix(root + "/")
    }
}

// Окно просмотра, которое сообщает о своём закрытии независимо от делегата.
final class FilePreviewController: QLPreviewController {
    var onGone: (() -> Void)?

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Лист поверх просмотра (его «Поделиться») — не закрытие.
        guard isBeingDismissed else { return }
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

    init(item: PreviewItem, onFinish: @escaping (FilePreviewSession) -> Void) {
        self.item = item
        self.onFinish = onFinish
        super.init()
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        item
    }

    // previewController(_:editingModeFor:) намеренно не реализован: по умолчанию пометки
    // и правка выключены, файл только смотрят.

    // Уборка один раз: делегат и viewDidDisappear могут прийти оба.
    func finish() {
        guard let done = onFinish else { return }
        onFinish = nil
        if let url = item.previewItemURL {
            try? FileManager.default.removeItem(at: url)
        }
        done(self)
    }

    func previewControllerDidDismiss(_ controller: QLPreviewController) { finish() }
}
