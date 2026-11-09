//! Запуск: заставка, проба сети и страница «Нет соединения».
//!
//! Главное окно строится скрытым, пока видна заставка. Показываем его, когда сходятся
//! оба сигнала — страница догрузилась и проба подтвердила, что сайт доступен. Одного
//! «догрузилась» мало: WebView2 сообщает о завершении и для неудавшейся навигации
//! (`NavigationCompleted` без проверки `IsSuccess`), и без сети пользователь увидел бы
//! системную страницу ошибки вместо нашей. Проба не прошла, а страница так и не
//! догрузилась — ведём окно на `offline.html`. Проба не прошла, но страница уже
//! догрузилась — просто показываем окно: так бывает в офисной сети с прокси по PAC/WPAD,
//! который WebView видит, а проба (без PAC) — нет.
//!
//! После тихого обновления из трея программа перезапускается (установщик Windows или
//! `app.restart()` на Mac) — и должна вернуться в трей, а не выскочить заставкой:
//! перед установкой пишем метку `restart-hidden`, при запуске её забираем.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Once;
use std::time::{Duration, SystemTime};

use tauri::{AppHandle, Manager, Runtime, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Адрес пробы: лёгкая страница сайта, отвечает без входа.
pub const PROBE_URL: &str = "https://kepwise.de/offline";

/// Сколько ждём ответа пробы, прежде чем считать сеть недоступной.
pub const PROBE_TIMEOUT: Duration = Duration::from_secs(15);

/// Страховка: что бы ни случилось, через это время заставка уступает главному окну.
pub const REVEAL_FALLBACK: Duration = Duration::from_secs(20);

/// Состояние запуска, общее для обработчика загрузки страницы и задачи пробы.
#[derive(Default)]
pub struct StartupState {
    /// Главное окно уже показано (или вот-вот будет) — второй раз не показываем.
    revealed: AtomicBool,
    /// Страница сайта в главном окне догрузилась.
    page_loaded: AtomicBool,
    /// Проба подтвердила, что сайт доступен.
    online: AtomicBool,
}

impl StartupState {
    /// Запуск закончился: главное окно показано (или показывается), заставки больше нет.
    pub fn is_revealed(&self) -> bool {
        self.revealed.load(Ordering::SeqCst)
    }

    /// Забрать право показать главное окно: `true` ровно один раз. Запуск после тихого
    /// обновления забирает его сразу — тогда ни загрузка страницы, ни проба окно не покажут.
    pub fn claim_reveal(&self) -> bool {
        self.revealed
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    }
}

/// Заставка: маленькое окно без рамки с логотипом, пока грузится сайт.
pub fn show_splash(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    // skip_taskbar на macOS не поддерживается и просто игнорируется.
    WebviewWindowBuilder::new(app, "splash", WebviewUrl::App("splash.html".into()))
        .title("KEPwise")
        .inner_size(420.0, 300.0)
        .decorations(false)
        .center()
        .always_on_top(true)
        .resizable(false)
        .skip_taskbar(true)
        .build()
}

/// Показать главное окно и закрыть заставку. Повторные вызовы ничего не делают.
pub fn reveal_main(app: &AppHandle) {
    if app.state::<StartupState>().claim_reveal() {
        show_main_close_splash(app);
    }
}

/// Показать главное окно и закрыть заставку — без проверки «уже показано».
fn show_main_close_splash(app: &AppHandle) {
    crate::window::show_main(app);
    if let Some(splash) = app.get_webview_window("splash") {
        if let Err(e) = splash.close() {
            eprintln!("KEPwise: не удалось закрыть заставку: {e}");
        }
    }
}

/// Сайт догрузился в главном окне. Вызывается из `on_page_load`, поэтому сами окна
/// трогаем в отдельной задаче, а не внутри колбэка WebView.
pub fn page_loaded(app: &AppHandle) {
    let state = app.state::<StartupState>();
    if state.revealed.load(Ordering::SeqCst) {
        return;
    }
    state.page_loaded.store(true, Ordering::SeqCst);
    if state.online.load(Ordering::SeqCst) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { reveal_main(&app) });
    }
}

/// Что делать, когда проба ответила.
#[derive(Debug, PartialEq, Eq)]
pub enum ProbeAction {
    /// Показать главное окно с сайтом.
    Reveal,
    /// Сайт доступен, страница ещё грузится — окно покажет `page_loaded`.
    WaitForPage,
    /// Ни сайта, ни страницы — экран «Нет соединения».
    Offline,
}

/// Решение после пробы. Страница уже догрузилась — показываем её, даже если проба не
/// прошла: проба не умеет прокси по PAC/WPAD, и в офисной сети она ложно говорит «нет сети».
pub fn probe_action(page_loaded: bool, probe_ok: bool) -> ProbeAction {
    match (page_loaded, probe_ok) {
        (true, _) => ProbeAction::Reveal,
        (false, true) => ProbeAction::WaitForPage,
        (false, false) => ProbeAction::Offline,
    }
}

/// Запустить пробу сети и страховочный таймер. Вызывать из `setup` после `build_main`.
pub fn spawn_probe(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let ok = probe(PROBE_URL, PROBE_TIMEOUT).await;
        let state = handle.state::<StartupState>();
        if ok {
            state.online.store(true, Ordering::SeqCst);
        }
        match probe_action(state.page_loaded.load(Ordering::SeqCst), ok) {
            ProbeAction::Reveal => reveal_main(&handle),
            ProbeAction::WaitForPage => {}
            ProbeAction::Offline => show_offline(&handle),
        }
    });

    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(REVEAL_FALLBACK).await;
        reveal_main(&handle);
    });
}

/// Сеть недоступна: главное окно ведём на встроенную страницу «Нет соединения» и показываем.
fn show_offline(app: &AppHandle) {
    if !app.state::<StartupState>().claim_reveal() {
        return;
    }
    if let Some(main) = app.get_webview_window("main") {
        if let Err(e) = main.navigate(offline_url_for(app)) {
            eprintln!("KEPwise: не удалось открыть страницу «Нет соединения»: {e}");
        }
    }
    show_main_close_splash(app);
}

/// Адрес `offline.html` для этого запуска. В `tauri dev` встроенные файлы раздаёт
/// dev-сервер CLI (`devUrl`), а не протокол `tauri:`; в сборке для людей — [`offline_url`].
fn offline_url_for(app: &AppHandle) -> Url {
    #[cfg(dev)]
    if let Some(Ok(url)) = app
        .config()
        .build
        .dev_url
        .as_ref()
        .map(|d| d.join("offline.html"))
    {
        return url;
    }
    let _ = app;
    offline_url()
}

/// Доступен ли сайт: HEAD по адресу, любой ответ ниже 500 — доступен.
/// Ошибка TLS (сертификат прокси с инспекцией, которому мы не доверяем) — тоже доступен:
/// соединение установилось, а сертификат пусть оценивает WebView, у него своё хранилище.
/// Нет соединения, DNS или таймаут — недоступен.
pub async fn probe(url: &str, timeout: Duration) -> bool {
    install_crypto_provider();
    let client = match reqwest::Client::builder()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none())
        .build()
    {
        Ok(client) => client,
        Err(e) => {
            eprintln!("KEPwise: не удалось создать клиент пробы: {e}");
            return false;
        }
    };
    match client.head(url).send().await {
        Ok(resp) => resp.status().as_u16() < 500,
        Err(e) => is_tls_error(&e),
    }
}

/// reqwest собран без встроенного провайдера (`rustls-no-provider`): ставим ring для
/// процесса один раз. Зовут `run()` и проба (тестам — без `run()`).
pub fn install_crypto_provider() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        // Err — провайдер уже поставил кто-то другой; нам подходит любой.
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

/// Метка «перезапуск после тихого обновления — остаться в трее» живёт столько.
/// Старше — это не наш перезапуск (установка сорвалась, человек запустил позже).
pub const RESTART_HIDDEN_TTL: Duration = Duration::from_secs(5 * 60);

/// Где лежит метка `restart-hidden`: локальная папка данных программы.
pub fn restart_hidden_marker_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|dir| dir.join("restart-hidden"))
}

/// Записать метку перед тихой установкой: следующий запуск останется в трее.
pub fn write_restart_hidden_marker<R: Runtime>(app: &AppHandle<R>) {
    let Some(path) = restart_hidden_marker_path(app) else {
        eprintln!("KEPwise: нет папки данных для метки перезапуска");
        return;
    };
    let result = path
        .parent()
        .map_or(Ok(()), std::fs::create_dir_all)
        .and_then(|()| std::fs::write(&path, b""));
    if let Err(e) = result {
        eprintln!("KEPwise: не удалось записать метку перезапуска: {e}");
    }
}

/// Убрать метку: установка не удалась, перезапуска не будет.
pub fn clear_restart_hidden_marker<R: Runtime>(app: &AppHandle<R>) {
    if let Some(path) = restart_hidden_marker_path(app) {
        let _ = std::fs::remove_file(path);
    }
}

/// Забрать метку при запуске: файл удаляется всегда, `true` — если он свежий
/// (моложе [`RESTART_HIDDEN_TTL`] относительно `now`). Часы ушли назад (метка «из
/// будущего») — считаем свежей: перезапуск только что был.
pub fn take_restart_hidden_marker(path: &Path, now: SystemTime) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    let fresh = meta
        .modified()
        .map(|mtime| now.duration_since(mtime).unwrap_or(Duration::ZERO) <= RESTART_HIDDEN_TTL)
        .unwrap_or(false);
    if let Err(e) = std::fs::remove_file(path) {
        eprintln!("KEPwise: не удалось удалить метку перезапуска: {e}");
    }
    fresh
}

/// Есть ли в цепочке причин ошибка rustls. `io::Error::source()` пропускает
/// обёрнутую ошибку (и io::Error бывает вложен в io::Error), поэтому через
/// `io::Error` идём по `get_ref`, а не по `source`.
fn is_tls_error(err: &reqwest::Error) -> bool {
    let mut cur: Option<&(dyn std::error::Error + 'static)> = Some(err);
    while let Some(e) = cur {
        if e.is::<rustls::Error>() {
            return true;
        }
        cur = match e.downcast_ref::<std::io::Error>() {
            Some(io) => io
                .get_ref()
                .map(|inner| inner as &(dyn std::error::Error + 'static)),
            None => e.source(),
        };
    }
    false
}

/// Адрес встроенной `offline.html`: на Windows Tauri отдаёт свои файлы с
/// `http://tauri.localhost/`, на macOS и Linux — с `tauri://localhost/`.
pub fn offline_url() -> Url {
    let raw = if cfg!(windows) {
        "http://tauri.localhost/offline.html"
    } else {
        "tauri://localhost/offline.html"
    };
    Url::parse(raw).expect("адрес offline.html задан константой и корректен")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[tokio::test]
    async fn probe_false_on_unreachable() {
        assert!(!probe("https://127.0.0.1:9/", Duration::from_millis(500)).await);
    }

    /// Сервер отвечает не TLS-ом: соединение есть, рукопожатие падает — сеть считаем рабочей
    /// (так выглядит и прокси с TLS-инспекцией, чьему сертификату rustls не доверяет).
    #[tokio::test]
    async fn probe_true_on_tls_error() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            use std::io::Write;
            if let Ok((mut stream, _)) = listener.accept() {
                let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n");
            }
        });
        let url = format!("https://127.0.0.1:{port}/");
        assert!(probe(&url, Duration::from_secs(5)).await);
    }

    #[test]
    fn page_loaded_wins_over_failed_probe() {
        assert_eq!(probe_action(true, true), ProbeAction::Reveal);
        assert_eq!(probe_action(true, false), ProbeAction::Reveal);
        assert_eq!(probe_action(false, true), ProbeAction::WaitForPage);
        assert_eq!(probe_action(false, false), ProbeAction::Offline);
    }

    fn marker_with_mtime(dir: &Path, mtime: SystemTime) -> PathBuf {
        let path = dir.join("restart-hidden");
        let file = std::fs::File::create(&path).unwrap();
        file.set_modified(mtime).unwrap();
        path
    }

    #[test]
    fn fresh_marker_is_taken_and_removed() {
        let dir = tempfile::tempdir().unwrap();
        let mtime = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        let path = marker_with_mtime(dir.path(), mtime);
        assert!(take_restart_hidden_marker(&path, mtime + Duration::from_secs(60)));
        assert!(!path.exists());
        // Второй запуск — метки уже нет.
        assert!(!take_restart_hidden_marker(&path, mtime + Duration::from_secs(61)));
    }

    #[test]
    fn stale_marker_is_removed_and_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let mtime = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        let path = marker_with_mtime(dir.path(), mtime);
        assert!(!take_restart_hidden_marker(&path, mtime + Duration::from_secs(6 * 60)));
        assert!(!path.exists());
    }

    #[test]
    fn marker_from_the_future_counts_as_fresh() {
        let dir = tempfile::tempdir().unwrap();
        let mtime = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        let path = marker_with_mtime(dir.path(), mtime);
        assert!(take_restart_hidden_marker(&path, mtime - Duration::from_secs(5)));
    }

    #[test]
    fn missing_marker_is_false() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!take_restart_hidden_marker(&dir.path().join("restart-hidden"), SystemTime::now()));
    }

    #[test]
    fn claim_reveal_only_once() {
        let state = StartupState::default();
        assert!(state.claim_reveal());
        assert!(!state.claim_reveal());
    }

    #[test]
    fn offline_url_is_local() {
        assert!(offline_url().as_str().contains("offline.html"));
    }
}
