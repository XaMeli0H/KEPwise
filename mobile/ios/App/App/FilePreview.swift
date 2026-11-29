import UIKit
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
        guard FileManager.default.fileExists(atPath: url.path) else {
            call.reject("File not found", "missing")
            return
        }
        let title = call.getString("title")
        let item = PreviewItem(url: url, title: (title?.isEmpty == false ? title : nil) ?? url.lastPathComponent)
        guard QLPreviewController.canPreview(item) else {
            call.reject("File type is not supported", "unsupported")
            return
        }

        DispatchQueue.main.async {
            guard self.session == nil else {
                call.reject("Another preview is open", "busy")
                return
            }
            guard let host = self.bridge?.viewController else {
                call.reject("No view controller", "unavailable")
                return
            }
            let session = FilePreviewSession(item: item) { [weak self] in
                self?.session = nil
            }
            self.session = session
            let controller = QLPreviewController()
            controller.dataSource = session
            controller.delegate = session
            host.present(controller, animated: true) {
                call.resolve()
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
    private let onFinish: () -> Void

    init(item: PreviewItem, onFinish: @escaping () -> Void) {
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

    func previewControllerDidDismiss(_ controller: QLPreviewController) {
        if let url = item.previewItemURL {
            try? FileManager.default.removeItem(at: url)
        }
        onFinish()
    }
}
