//! Главное окно оболочки и правила: что открывается внутри приложения, а что — в браузере.

use std::sync::atomic::{AtomicUsize, Ordering};

use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Manager, Runtime, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

use crate::{downloads, SITE_URL, SUPABASE_HOST};

/// Номер следующего дочернего окна (`child-1`, `child-2`, …).
static CHILD_COUNTER: AtomicUsize = AtomicUsize::new(1);

/// User-Agent как у Edge на Windows плюс метка, по которой сайт узнаёт оболочку.
pub fn user_agent(version: &str) -> String {
    format!(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) \
         Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0 KEPwiseDesktop/{version}"
    )
}

/// Свой адрес — открывается в окне приложения; чужой — в системном браузере.
pub fn is_own_url(url: &Url) -> bool {
    if matches!(url.scheme(), "blob" | "data" | "about" | "tauri") {
        return true;
    }
    // `tauri dev`: встроенные страницы (offline.html) раздаёт локальный dev-сервер CLI.
    // В сборке для людей (`custom-protocol`) этой ветки нет.
    #[cfg(dev)]
    if url.scheme() == "http" && matches!(url.host_str(), Some("localhost" | "127.0.0.1")) {
        return true;
    }
    match url.host_str() {
        Some(host) => {
            host == "kepwise.de"
                || host.ends_with(".kepwise.de")
                || host == SUPABASE_HOST
                || matches!(host, "challenges.cloudflare.com" | "api.kepgeo.de" | "tauri.localhost")
        }
        None => false,
    }
}

/// Чужую ссылку отдаём системе. Только обычные веб-адреса, почта и телефон:
/// произвольные схемы (`file:`, `ms-settings:` …) со страницы не запускаем.
fn open_in_browser(url: &Url) {
    if !matches!(url.scheme(), "http" | "https" | "mailto" | "tel") {
        eprintln!("KEPwise: ссылка со схемой {} не открыта", url.scheme());
        return;
    }
    if let Err(e) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
        eprintln!("KEPwise: не удалось открыть {url} в браузере: {e}");
    }
}

/// Правила, общие для главного и всех дочерних окон: UA, навигация, новые окна, загрузки.
/// Дочерние окна строятся через эту же функцию, поэтому правила наследуют и «внуки».
fn apply_rules<'a, R: Runtime>(
    builder: WebviewWindowBuilder<'a, R, AppHandle<R>>,
    app: &AppHandle<R>,
    ua: &str,
) -> WebviewWindowBuilder<'a, R, AppHandle<R>> {
    let handle = app.clone();
    let child_ua = ua.to_string();
    builder
        .user_agent(ua)
        .on_navigation(|url| {
            if is_own_url(url) {
                true
            } else {
                open_in_browser(url);
                false
            }
        })
        .on_new_window(move |url, features| {
            if !is_own_url(&url) {
                open_in_browser(&url);
                return NewWindowResponse::Deny;
            }
            let label = format!("child-{}", CHILD_COUNTER.fetch_add(1, Ordering::Relaxed));
            // window_features связывает окно с открывшей страницей (та же среда WebView2 /
            // конфигурация WKWebView) — иначе about:blank-окно печати не получит HTML.
            let child = WebviewWindowBuilder::new(&handle, label, WebviewUrl::External(url))
                .title("KEPwise")
                .inner_size(1100.0, 800.0)
                .window_features(features);
            match apply_rules(child, &handle, &child_ua).build() {
                Ok(window) => NewWindowResponse::Create { window },
                Err(e) => {
                    eprintln!("KEPwise: не удалось открыть новое окно: {e}");
                    NewWindowResponse::Deny
                }
            }
        })
        .on_download(downloads::handle)
}

/// Главное окно: сайт KEPwise с правилами навигации, новых окон и загрузок.
/// `on_loaded` вызывается, когда в окне догрузилась страница сайта (не встроенная
/// `offline.html`) — по нему запуск убирает заставку.
pub fn build_main(
    app: &AppHandle,
    visible: bool,
    on_loaded: impl Fn(&WebviewWindow) + Send + Sync + 'static,
) -> tauri::Result<WebviewWindow> {
    let ua = user_agent(&app.package_info().version.to_string());
    let site: Url = SITE_URL.parse().map_err(tauri::Error::InvalidUrl)?;
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(site))
        .title("KEPwise")
        .inner_size(1366.0, 860.0)
        .min_inner_size(1024.0, 700.0)
        .zoom_hotkeys_enabled(false)
        .visible(visible)
        .on_page_load(move |window, payload| {
            let url = payload.url();
            let finished = payload.event() == PageLoadEvent::Finished;
            if finished && url.scheme() == "https" && is_own_url(url) {
                on_loaded(&window);
            }
        });
    let main = apply_rules(builder, app, &ua).build()?;
    // Крестик прячет окно в трей, а не закрывает приложение: выход — «Выйти» в меню
    // значка. Только для главного окна; дочерние (печать, документы) закрываются обычно.
    let hidden = main.clone();
    main.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if let Err(e) = hidden.hide() {
                eprintln!("KEPwise: не удалось спрятать главное окно: {e}");
            }
        }
    });
    Ok(main)
}

/// Вернуть главное окно пользователю: показать, развернуть из панели задач, дать фокус.
/// Для значка в трее, его меню и повторного запуска приложения.
pub fn show_main(app: &AppHandle) {
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    if let Err(e) = main.show() {
        eprintln!("KEPwise: не удалось показать главное окно: {e}");
    }
    if let Err(e) = main.unminimize() {
        eprintln!("KEPwise: не удалось развернуть главное окно: {e}");
    }
    let _ = main.set_focus();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_hosts() {
        for u in ["https://kepwise.de/fleet", "https://gps.kepwise.de/x", "https://qzqvvldtyhbsuvkwfatg.supabase.co/storage/v1/o", "https://challenges.cloudflare.com/turnstile", "https://api.kepgeo.de/v1", "blob:https://kepwise.de/uuid", "about:blank", "tauri://localhost/offline.html", "http://tauri.localhost/offline.html", "data:text/plain,hi"] {
            assert!(is_own_url(&u.parse().unwrap()), "{u}");
        }
    }

    #[test]
    fn foreign_hosts() {
        for u in ["https://apps.apple.com/app/id6822888608", "https://kepwise.de.evil.com/", "https://google.com/", "mailto:info@kepwise.de", "https://example.supabase.com/", "https://other.supabase.co/"] {
            assert!(!is_own_url(&u.parse().unwrap()), "{u}");
        }
    }

    #[test]
    fn ua_has_marker() {
        assert!(user_agent("1.0.0").ends_with(" KEPwiseDesktop/1.0.0"));
        assert!(user_agent("1.0.0").contains("Windows NT 10.0"));
    }
}
