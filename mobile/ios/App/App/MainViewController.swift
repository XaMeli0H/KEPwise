import UIKit
import Capacitor

// Окно приложения. Подключено в Main.storyboard вместо стандартного CAPBridgeViewController.
class MainViewController: CAPBridgeViewController {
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
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // Холодный старт с включённым замком: крышка раньше, чем страница отрисуется.
        if LockFlag.enabled {
            LockCover.shared.show(verifying: true)
            LockCover.shared.verify()
        }
    }
}
