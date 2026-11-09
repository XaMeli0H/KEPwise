use tauri::{WebviewUrl, WebviewWindowBuilder};

/// Куда ведёт главное окно: тот же сайт, что и в браузере.
pub const SITE_URL: &str = "https://kepwise.de/fleet";

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(SITE_URL.parse()?))
                .title("KEPwise")
                .inner_size(1366.0, 860.0)
                .min_inner_size(1024.0, 700.0)
                .zoom_hotkeys_enabled(false)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("ошибка запуска KEPwise");
}
