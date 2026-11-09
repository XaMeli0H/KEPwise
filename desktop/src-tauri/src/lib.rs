mod downloads;
mod window;

/// Куда ведёт главное окно: тот же сайт, что и в браузере.
pub const SITE_URL: &str = "https://kepwise.de/fleet";

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            window::build_main(app.handle(), true)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("ошибка запуска KEPwise");
}
