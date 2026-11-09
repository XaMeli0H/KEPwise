//! Тихое авто-обновление оболочки.
//!
//! Через 30 с после запуска и затем каждые 6 ч спрашиваем `latest.json` на GitHub.
//! Есть новая версия — сразу скачиваем в память (подпись сверяет плагин), а ставим,
//! только когда главное окно спрятано в трей: человек не потеряет начатую работу.
//! На Windows установщик NSIS ставит тихо (`installMode: quiet`, установка «для
//! пользователя») и сам закрывает программу; перед выходом сохраняем положение окна
//! и пишем метку `restart-hidden` — перезапущенная программа вернётся в трей.
//! Ошибки (релиза ещё нет, нет сети) — только строка в лог: без паники и окон.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

use crate::startup::{clear_restart_hidden_marker, write_restart_hidden_marker, StartupState};

/// Первая проверка — после запуска, когда окно уже показано.
pub const FIRST_CHECK_DELAY: Duration = Duration::from_secs(30);
/// Дальше проверяем раз в 6 часов.
pub const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
/// Скачанное обновление ждёт спрятанного окна: смотрим раз в минуту.
pub const INSTALL_POLL: Duration = Duration::from_secs(60);

/// Скачанное и проверенное обновление, ждущее установки.
struct PendingUpdate {
    update: Update,
    bytes: Vec<u8>,
}

/// Общее состояние обновления: одно на программу.
#[derive(Default)]
pub struct UpdaterState {
    /// Скачанное обновление. Замок никогда не держим через `.await`.
    pending: Mutex<Option<PendingUpdate>>,
    /// Идёт проверка или скачивание — вторая проверка в это время ничего не делает.
    busy: AtomicBool,
}

impl UpdaterState {
    fn has_pending(&self) -> bool {
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some()
    }

    fn take_pending(&self) -> Option<PendingUpdate> {
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
    }

    fn set_pending(&self, pending: PendingUpdate) {
        *self.pending.lock().unwrap_or_else(|e| e.into_inner()) = Some(pending);
    }

    /// Занять право проверять: `Some` ровно у одного, пока он не закончит.
    fn claim(&self) -> Option<BusyGuard<'_>> {
        self.busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| BusyGuard(&self.busy))
    }
}

/// Снимает флаг «идёт проверка» при выходе из функции, в том числе по ошибке.
struct BusyGuard<'a>(&'a AtomicBool);

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Можно ли ставить обновление: запуск закончился (заставка ушла) и главное окно
/// спрятано или его нет. `main_visible` — `None`, если окна нет или видимость не узнать.
pub fn may_install(revealed: bool, main_visible: Option<bool>) -> bool {
    revealed && main_visible != Some(true)
}

/// Плановые проверки: через [`FIRST_CHECK_DELAY`], затем каждые [`CHECK_INTERVAL`],
/// и отдельная задача, которая раз в [`INSTALL_POLL`] ставит скачанное, когда окно спрятано.
/// Вызывать из `setup` после `app.manage(UpdaterState::default())`.
pub fn schedule(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK_DELAY).await;
        let poller = handle.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                if try_install(&poller) {
                    break;
                }
                tokio::time::sleep(INSTALL_POLL).await;
            }
        });
        loop {
            check_and_download(&handle).await;
            tokio::time::sleep(CHECK_INTERVAL).await;
        }
    });
}

/// Проверка по пункту меню трея: проверить и скачать сейчас; окно спрятано — сразу
/// ставим, иначе обновление ждёт, пока его подберёт поминутная задача [`schedule`].
pub fn check_now(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        check_and_download(&handle).await;
        try_install(&handle);
    });
}

/// Спросить `latest.json` и, если есть новая версия, скачать её в память.
/// Уже скачано или другая проверка идёт — ничего не делаем.
async fn check_and_download(app: &AppHandle) {
    let state = app.state::<UpdaterState>();
    if state.has_pending() {
        return;
    }
    let Some(_busy) = state.claim() else {
        return;
    };
    let saver = app.clone();
    let updater = match app
        .updater_builder()
        .on_before_exit(move || {
            if let Err(e) = saver.save_window_state(StateFlags::all()) {
                eprintln!("KEPwise: не удалось сохранить положение окна: {e}");
            }
            // Установщик запустит программу заново с теми же аргументами — пусть она
            // вернётся в трей, а не выскочит заставкой посреди чужой работы.
            write_restart_hidden_marker(&saver);
        })
        .build()
    {
        Ok(updater) => updater,
        Err(e) => {
            eprintln!("KEPwise: обновление недоступно: {e}");
            return;
        }
    };
    let update = match updater.check().await {
        Ok(Some(update)) => update,
        Ok(None) => return,
        Err(e) => {
            eprintln!("KEPwise: проверка обновлений не удалась: {e}");
            return;
        }
    };
    match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => {
            eprintln!("KEPwise: скачано обновление {}", update.version);
            state.set_pending(PendingUpdate { update, bytes });
        }
        Err(e) => eprintln!(
            "KEPwise: не удалось скачать обновление {}: {e}",
            update.version
        ),
    }
}

/// Поставить скачанное обновление, если окно спрятано. `true` — установлено
/// (на Windows сюда уже не возвращаемся: установщик закрывает программу сам).
fn try_install(app: &AppHandle) -> bool {
    let revealed = app.state::<StartupState>().is_revealed();
    let visible = app
        .get_webview_window("main")
        .and_then(|w| w.is_visible().ok());
    if !may_install(revealed, visible) {
        return false;
    }
    let Some(PendingUpdate { update, bytes }) = app.state::<UpdaterState>().take_pending() else {
        return false;
    };
    // Метка до установки: на Windows установщик закрывает программу прямо в `install`.
    write_restart_hidden_marker(app);
    match update.install(&bytes) {
        Ok(()) => {
            relaunch(app);
            true
        }
        Err(e) => {
            clear_restart_hidden_marker(app);
            // Скачанное выбрасываем: следующая плановая проверка скачает заново.
            eprintln!(
                "KEPwise: не удалось установить обновление {}: {e}",
                update.version
            );
            false
        }
    }
}

/// На macOS и Linux установка заменяет файлы, но не перезапускает программу — делаем сами.
#[cfg(not(windows))]
fn relaunch(app: &AppHandle) {
    // Метка уже записана перед установкой; пишем ещё раз, чтобы отсчёт свежести шёл
    // от самого перезапуска.
    write_restart_hidden_marker(app);
    app.restart();
}

/// На Windows до сюда не доходим: установщик закрыл программу и запустит новую версию.
#[cfg(windows)]
fn relaunch(_app: &AppHandle) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installs_only_when_hidden_after_startup() {
        assert!(may_install(true, Some(false)));
        assert!(may_install(true, None));
        assert!(!may_install(true, Some(true)));
        assert!(!may_install(false, Some(false)));
        assert!(!may_install(false, None));
    }

    #[test]
    fn second_check_waits_for_first() {
        let state = UpdaterState::default();
        let first = state.claim();
        assert!(first.is_some());
        assert!(state.claim().is_none());
        drop(first);
        assert!(state.claim().is_some());
    }
}
