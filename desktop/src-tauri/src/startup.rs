//! Запуск: заставка, проба сети и страница «Нет соединения».
//!
//! Главное окно строится скрытым, пока видна заставка. Показываем его, когда сходятся
//! оба сигнала — страница догрузилась и проба подтвердила, что сайт доступен. Одного
//! «догрузилась» мало: WebView2 сообщает о завершении и для неудавшейся навигации
//! (`NavigationCompleted` без проверки `IsSuccess`), и без сети пользователь увидел бы
//! системную страницу ошибки вместо нашей. Проба не прошла — ведём окно на `offline.html`.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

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

    /// Забрать право показать главное окно: `true` ровно один раз.
    fn claim_reveal(&self) -> bool {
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

/// Запустить пробу сети и страховочный таймер. Вызывать из `setup` после `build_main`.
pub fn spawn_probe(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if probe(PROBE_URL, PROBE_TIMEOUT).await {
            let state = handle.state::<StartupState>();
            state.online.store(true, Ordering::SeqCst);
            if state.page_loaded.load(Ordering::SeqCst) {
                reveal_main(&handle);
            }
        } else {
            show_offline(&handle);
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
    // reqwest собран без встроенного провайдера (`rustls-no-provider`): ставим ring для
    // процесса. Повторный вызов возвращает Err — значит, провайдер уже есть.
    let _ = rustls::crypto::ring::default_provider().install_default();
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
