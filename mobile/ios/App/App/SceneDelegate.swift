import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = MainViewController()
        window?.makeKeyAndVisible()
        // Крышка замка (своё окно) могла встать ещё в viewDidLoad; makeKeyAndVisible забрал
        // у неё ключ — вернуть, чтобы клавиатура и VoiceOver достались крышке, а не странице.
        LockCover.shared.install()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    // Замок Face ID: уход в фон — крышка (размытие в переключателе), возврат —
    // проверка, если прошло LOCK_AFTER секунд, иначе крышка снимается.
    func sceneWillResignActive(_ scene: UIScene) {
        LockCover.shared.sceneWillResignActive()
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        LockCover.shared.sceneDidBecomeActive()
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
