mod downloads;
mod startup;
mod tray;
mod updater;
mod window;

use std::time::SystemTime;

use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

/// Куда ведёт главное окно: тот же сайт, что и в браузере.
pub const SITE_URL: &str = "https://kepwise.de/fleet";

/// Хост проекта Supabase на проде (хранилище файлов): открывается внутри окна.
pub const SUPABASE_HOST: &str = "qzqvvldtyhbsuvkwfatg.supabase.co";

pub fn run() {
    startup::install_crypto_provider();
    tauri::Builder::default()
        // Первым: вторая копия программы не стартует, а поднимает окно первой.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::show_main(app)
        }))
        // Помним размер и положение только главного окна. Видимость не восстанавливаем:
        // окно показывает запуск (`startup::reveal_main`), когда сайт догрузился.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() - StateFlags::VISIBLE)
                .with_filter(|label| label == "main")
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            app.manage(startup::StartupState::default());
            app.manage(updater::UpdaterState::default());
            // Перезапуск после тихого обновления из трея: без заставки, окно остаётся
            // спрятанным, пока человек не нажмёт на значок.
            let quiet_restart = startup::restart_hidden_marker_path(app.handle())
                .is_some_and(|p| startup::take_restart_hidden_marker(&p, SystemTime::now()));
            if !quiet_restart {
                startup::show_splash(app.handle())?;
            }
            window::build_main(app.handle(), false, |w| startup::page_loaded(w.app_handle()))?;
            if quiet_restart {
                eprintln!("KEPwise: перезапуск после обновления — окно остаётся в трее");
                // Право показать окно забрано: ни загрузка страницы, ни проба его не покажут.
                app.state::<startup::StartupState>().claim_reveal();
            } else {
                startup::spawn_probe(app.handle());
            }
            tray::install(app.handle())?;
            updater::schedule(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("ошибка запуска KEPwise");
}
