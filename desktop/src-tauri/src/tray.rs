//! Значок в трее (в строке меню на Mac): клик возвращает окно, меню — «Открыть» и «Выйти».

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::AppHandle;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

use crate::window::show_main;

const OPEN_ID: &str = "open";
const QUIT_ID: &str = "quit";

/// Тексты меню «Открыть KEPwise» / «Выйти» по языку системы (`de`, `ru-RU`, `pl_PL` …).
/// Неизвестный язык — немецкий: немецкий рынок — основной.
pub fn menu_labels(lang: &str) -> (&'static str, &'static str) {
    let code = lang.split(['-', '_']).next().unwrap_or("").to_ascii_lowercase();
    match code.as_str() {
        "ru" => ("Открыть KEPwise", "Выйти"),
        "ro" => ("Deschide KEPwise", "Ieșire"),
        "en" => ("Open KEPwise", "Quit"),
        "tr" => ("KEPwise'ı aç", "Çıkış"),
        "pl" => ("Otwórz KEPwise", "Zakończ"),
        _ => ("KEPwise öffnen", "Beenden"),
    }
}

/// Поставить значок с подсказкой «KEPwise» и меню. Левый клик показывает окно, меню —
/// по правому клику.
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let lang = sys_locale::get_locale().unwrap_or_default();
    let (open_text, quit_text) = menu_labels(&lang);
    let open = MenuItem::with_id(app, OPEN_ID, open_text, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT_ID, quit_text, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("KEPwise")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            OPEN_ID => show_main(app),
            QUIT_ID => {
                if let Err(e) = app.save_window_state(StateFlags::all()) {
                    eprintln!("KEPwise: не удалось сохранить положение окна: {e}");
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_by_locale() {
        assert_eq!(menu_labels("de"), ("KEPwise öffnen", "Beenden"));
        assert_eq!(menu_labels("ru-RU"), ("Открыть KEPwise", "Выйти"));
        assert_eq!(menu_labels("pl_PL"), ("Otwórz KEPwise", "Zakończ"));
        assert_eq!(menu_labels("EN-us").0, "Open KEPwise");
        assert_eq!(menu_labels("ro").1, "Ieșire");
        assert_eq!(menu_labels("tr-TR").1, "Çıkış");
    }

    #[test]
    fn unknown_locale_falls_back_to_german() {
        assert_eq!(menu_labels("fr-FR"), ("KEPwise öffnen", "Beenden"));
        assert_eq!(menu_labels(""), ("KEPwise öffnen", "Beenden"));
    }
}
