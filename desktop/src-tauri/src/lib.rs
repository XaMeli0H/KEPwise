mod downloads;
mod startup;
mod window;

use tauri::Manager;

/// Куда ведёт главное окно: тот же сайт, что и в браузере.
pub const SITE_URL: &str = "https://kepwise.de/fleet";

/// Хост проекта Supabase на проде (хранилище файлов): открывается внутри окна.
pub const SUPABASE_HOST: &str = "qzqvvldtyhbsuvkwfatg.supabase.co";

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            app.manage(startup::StartupState::default());
            startup::show_splash(app.handle())?;
            window::build_main(app.handle(), false, |w| startup::page_loaded(w.app_handle()))?;
            startup::spawn_probe(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("ошибка запуска KEPwise");
}
