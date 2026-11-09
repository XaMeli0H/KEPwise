//! Загрузки: файл ложится в «Загрузки» под свободным именем и открывается по готовности.

use std::path::{Path, PathBuf};

use percent_encoding::percent_decode_str;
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
/// иначе последний сегмент пути URL (раскодированный), иначе `KEPwise-Download`.
/// Итог всегда пригоден для Windows: без запрещённых символов и зарезервированных имён.
pub fn file_name_from(url: &Url, suggested: &Path) -> String {
    let from_suggested = suggested
        .file_name()
        .and_then(|s| s.to_str())
        .map(str::to_string);
    let from_url = || {
        url.path_segments()
            .and_then(|mut s| s.next_back())
            .map(|s| percent_decode_str(s).decode_utf8_lossy().into_owned())
    };
    from_suggested
        .and_then(|n| safe_name(&n))
        .or_else(|| from_url().and_then(|n| safe_name(&n)))
        .unwrap_or_else(|| FALLBACK_NAME.to_string())
}

/// Делает имя безопасным для Windows; `None`, если безопасного имени не получилось.
fn safe_name(name: &str) -> Option<String> {
    let replaced: String = name
        .chars()
        .map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { '_' } else { c })
        .collect();
    let trimmed = replaced.trim_end_matches(['.', ' ']);
    let stem = trimmed.split('.').next().unwrap_or("").trim_end();
    if stem.is_empty() || is_reserved(stem) {
        return None;
    }
    Some(trimmed.to_string())
}

fn is_reserved(stem: &str) -> bool {
    let upper = stem.to_ascii_uppercase();
    if matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL") {
        return true;
    }
    let bytes = upper.as_bytes();
    bytes.len() == 4
        && (bytes.starts_with(b"COM") || bytes.starts_with(b"LPT"))
        && (b'1'..=b'9').contains(&bytes[3])
}

/// Открываем сами только документы и картинки; остальное показываем в папке, не запуская.
pub fn is_openable(file_name: &str) -> bool {
    // Архивы (zip) не открываем: их показываем в папке, как всё остальное.
    const OPENABLE: [&str; 8] = ["pdf", "xlsx", "xls", "csv", "docx", "png", "jpg", "jpeg"];
    Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| OPENABLE.iter().any(|ok| ok.eq_ignore_ascii_case(e)))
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
            let openable = path.file_name().and_then(|n| n.to_str()).is_some_and(is_openable);
            let result = if openable {
                tauri_plugin_opener::open_path(&path, None::<&str>)
            } else {
                tauri_plugin_opener::reveal_item_in_dir(&path)
            };
            if let Err(e) = result {
                eprintln!("KEPwise: не удалось показать {}: {e}", path.display());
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
    fn unique_path_without_extension() {
        let d = tempfile::tempdir().unwrap();
        let d = d.path();
        touch(d, "README");
        touch(d, "README (2)");
        assert_eq!(unique_path(d, "README").file_name().unwrap(), "README (3)");
    }

    #[test]
    fn file_name_from_url_is_decoded_and_safe() {
        let name = |u: &str| file_name_from(&u.parse().unwrap(), Path::new(""));
        assert_eq!(name("https://kepwise.de/x/report%20x.pdf"), "report x.pdf");
        assert_eq!(name("https://kepwise.de/x/a:b%3F.pdf"), "a_b_.pdf");
        assert_eq!(name("https://kepwise.de/x/CON.pdf"), "KEPwise-Download");
        assert_eq!(name("https://kepwise.de/x/lpt9"), "KEPwise-Download");
        assert_eq!(name("https://kepwise.de/x/report.pdf.%20."), "report.pdf");
        assert_eq!(name("https://kepwise.de/x/%C3%9C%C3%9C"), "ÜÜ");
        assert_eq!(name("https://kepwise.de/x/COM10.txt"), "COM10.txt");
    }

    #[test]
    fn only_documents_open_automatically() {
        for f in ["report.PDF", "Liste.xlsx", "a.xls", "b.csv", "c.docx", "d.png", "e.JPG", "f.jpeg"] {
            assert!(is_openable(f), "{f}");
        }
        for f in ["setup.exe", "run.bat", "x.lnk", "README", "pdf", "g.zip"] {
            assert!(!is_openable(f), "{f}");
        }
    }

    #[test]
    fn file_name_prefers_suggested_then_url() {
        assert_eq!(file_name_from(&"https://kepwise.de/api/x/report.pdf".parse().unwrap(), Path::new("")), "report.pdf");
        assert_eq!(file_name_from(&"blob:https://kepwise.de/uuid".parse().unwrap(), Path::new("Übergabe.pdf")), "Übergabe.pdf");
        assert_eq!(file_name_from(&"blob:https://kepwise.de/uuid".parse().unwrap(), Path::new("")), "KEPwise-Download");
    }
}
