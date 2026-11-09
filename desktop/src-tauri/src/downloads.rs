//! Загрузки: файл ложится в «Загрузки» под свободным именем и открывается по готовности.

use std::path::{Path, PathBuf};

use tauri::webview::DownloadEvent;
use tauri::{Runtime, Url, Webview};

const FALLBACK_NAME: &str = "KEPwise-Download";

/// `dir/name`, а если такой файл уже есть — `name (2).ext`, `name (3).ext` …
pub fn unique_path(dir: &Path, file_name: &str) -> PathBuf {
    let first = dir.join(file_name);
    if !first.exists() {
        return first;
    }
    let name = Path::new(file_name);
    let stem = name.file_stem().and_then(|s| s.to_str()).unwrap_or(file_name);
    let ext = name.extension().and_then(|s| s.to_str());
    (2..)
        .map(|n| match ext {
            Some(ext) => dir.join(format!("{stem} ({n}).{ext}")),
            None => dir.join(format!("{stem} ({n})")),
        })
        .find(|p| !p.exists())
        .expect("бесконечный ряд номеров")
}

/// Имя файла: предложенное сайтом (WebView2 кладёт его в `destination`),
/// иначе последний сегмент пути URL, иначе `KEPwise-Download`.
pub fn file_name_from(url: &Url, suggested: &Path) -> String {
    let from_suggested = suggested.file_name().and_then(|s| s.to_str()).filter(|s| !s.is_empty());
    let from_url = || url.path_segments().and_then(|mut s| s.next_back()).filter(|s| !s.is_empty());
    from_suggested
        .or_else(from_url)
        .unwrap_or(FALLBACK_NAME)
        .to_string()
}

/// Обработчик `on_download` для окон приложения.
pub fn handle<R: Runtime>(_webview: Webview<R>, event: DownloadEvent<'_>) -> bool {
    match event {
        DownloadEvent::Requested { url, destination } => {
            if let Some(dir) = dirs::download_dir() {
                let name = file_name_from(&url, destination);
                *destination = unique_path(&dir, &name);
            }
            true
        }
        DownloadEvent::Finished { path: Some(path), success: true, .. } => {
            if let Err(e) = tauri_plugin_opener::open_path(&path, None::<&str>) {
                eprintln!("KEPwise: не удалось открыть {}: {e}", path.display());
            }
            true
        }
        _ => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;

    fn touch(dir: &Path, name: &str) {
        File::create(dir.join(name)).unwrap();
    }

    #[test]
    fn unique_path_appends_counter() {
        let d = tempfile::tempdir().unwrap();
        let d = d.path();
        touch(d, "Akt.pdf");
        touch(d, "Akt (2).pdf");
        assert_eq!(unique_path(d, "Akt.pdf").file_name().unwrap(), "Akt (3).pdf");
        assert_eq!(unique_path(d, "New.xlsx").file_name().unwrap(), "New.xlsx");
    }

    #[test]
    fn file_name_prefers_suggested_then_url() {
        assert_eq!(file_name_from(&"https://kepwise.de/api/x/report.pdf".parse().unwrap(), Path::new("")), "report.pdf");
        assert_eq!(file_name_from(&"blob:https://kepwise.de/uuid".parse().unwrap(), Path::new("Übergabe.pdf")), "Übergabe.pdf");
        assert_eq!(file_name_from(&"blob:https://kepwise.de/uuid".parse().unwrap(), Path::new("")), "KEPwise-Download");
    }
}
