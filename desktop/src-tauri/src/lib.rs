mod downloads;
mod window;

/// Куда ведёт главное окно: тот же сайт, что и в браузере.
pub const SITE_URL: &str = "https://kepwise.de/fleet";

/// Хост проекта Supabase на проде (хранилище файлов): открывается внутри окна.
pub const SUPABASE_HOST: &str = "qzqvvldtyhbsuvkwfatg.supabase.co";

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
