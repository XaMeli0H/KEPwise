//! Значок в трее (в строке меню на Mac): клик возвращает окно, меню — «Открыть»,
//! «Проверить обновления» и «Выйти».

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::AppHandle;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

use crate::updater;
use crate::window::show_main;

const OPEN_ID: &str = "open";
const CHECK_UPDATES_ID: &str = "check-updates";
const QUIT_ID: &str = "quit";

/// Тексты пунктов меню значка.
#[derive(Debug, PartialEq, Eq)]
pub struct MenuLabels {
    pub open: &'static str,
    pub check_updates: &'static str,
    pub quit: &'static str,
}

const fn labels(open: &'static str, check_updates: &'static str, quit: &'static str) -> MenuLabels {
    MenuLabels {
        open,
        check_updates,
        quit,
    }
}

/// Тексты меню по языку системы (`de`, `ru-RU`, `pl_PL` …).
/// Неизвестный язык — немецкий: немецкий рынок — основной.
pub fn menu_labels(lang: &str) -> MenuLabels {
    let code = lang.split(['-', '_']).next().unwrap_or("").to_ascii_lowercase();
    match code.as_str() {
        "ru" => labels("Открыть KEPwise", "Проверить обновления", "Выйти"),
        "ro" => labels("Deschide KEPwise", "Caută actualizări", "Ieșire"),
        "en" => labels("Open KEPwise", "Check for updates", "Quit"),
        "tr" => labels("KEPwise'ı aç", "Güncellemeleri denetle", "Çıkış"),
        "pl" => labels("Otwórz KEPwise", "Sprawdź aktualizacje", "Zakończ"),
        _ => labels("KEPwise öffnen", "Nach Updates suchen", "Beenden"),
    }
}

/// Поставить значок с подсказкой «KEPwise» и меню. Левый клик показывает окно, меню —
/// по правому клику.
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let lang = sys_locale::get_locale().unwrap_or_default();
    let text = menu_labels(&lang);
    let open = MenuItem::with_id(app, OPEN_ID, text.open, true, None::<&str>)?;
    let check = MenuItem::with_id(
        app,
        CHECK_UPDATES_ID,
        text.check_updates,
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, QUIT_ID, text.quit, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &check, &quit])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("KEPwise")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            OPEN_ID => show_main(app),
            CHECK_UPDATES_ID => updater::check_now(app),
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
        assert_eq!(
            menu_labels("de"),
            labels("KEPwise öffnen", "Nach Updates suchen", "Beenden")
        );
        assert_eq!(
            menu_labels("ru-RU"),
            labels("Открыть KEPwise", "Проверить обновления", "Выйти")
        );
        assert_eq!(
            menu_labels("pl_PL"),
            labels("Otwórz KEPwise", "Sprawdź aktualizacje", "Zakończ")
        );
        assert_eq!(menu_labels("EN-us").open, "Open KEPwise");
        assert_eq!(menu_labels("en").check_updates, "Check for updates");
        assert_eq!(menu_labels("ro").quit, "Ieșire");
        assert_eq!(menu_labels("ro").check_updates, "Caută actualizări");
        assert_eq!(menu_labels("tr-TR").quit, "Çıkış");
        assert_eq!(menu_labels("tr").check_updates, "Güncellemeleri denetle");
    }

    #[test]
    fn unknown_locale_falls_back_to_german() {
        let german = labels("KEPwise öffnen", "Nach Updates suchen", "Beenden");
        assert_eq!(menu_labels("fr-FR"), german);
        assert_eq!(menu_labels(""), german);
    }
}
