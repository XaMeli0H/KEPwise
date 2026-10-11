import UIKit
import Capacitor

// Окно приложения. Подключено в Main.storyboard вместо стандартного CAPBridgeViewController.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        // Свайп от левого края — «назад», как во всех приложениях iOS.
        // Переходы сайта (history.pushState) WebKit кладёт в ту же историю.
        webView?.allowsBackForwardNavigationGestures = true
    }
}
