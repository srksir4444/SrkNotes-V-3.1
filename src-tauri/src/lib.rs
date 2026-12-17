use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AssetEntry {
    name: String,
    path: String,
    rel_path: String,
    ext: String,
}

#[tauri::command]
fn get_opened_file() -> Option<String> {
    for arg in std::env::args().skip(1) {
        let trimmed = arg.trim().trim_matches('"');
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if lower.ends_with(".srknotes")
            || lower.ends_with(".json")
            || Path::new(trimmed).is_file()
        {
            return Some(trimmed.to_string());
        }
    }
    None
}

#[tauri::command]
fn read_opened_file(path: String) -> Result<String, String> {
    let clean = path.trim().trim_matches('"');
    let content = std::fs::read_to_string(clean).map_err(|e| e.to_string())?;
    Ok(content.trim_start_matches('\u{feff}').to_string())
}

#[tauri::command]
fn read_file_bytes(path: String) -> Result<Vec<u8>, String> {
    let clean = path.trim().trim_matches('"');
    std::fs::read(clean).map_err(|e| e.to_string())
}

#[tauri::command]
fn scan_asset_folder(root_path: String) -> Result<Vec<AssetEntry>, String> {
    let root = PathBuf::from(root_path.trim().trim_matches('"'));
    if !root.is_dir() {
        return Err("Folder does not exist".to_string());
    }
    let allowed = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "pdf", "obj", "glb"];
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.clone(), 0)];
    let mut out: Vec<AssetEntry> = Vec::new();

    while let Some((dir, depth)) = stack.pop() {
        if depth > 10 || out.len() >= 3000 {
            continue;
        }
        let entries = match std::fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            if out.len() >= 3000 {
                break;
            }
            let p = entry.path();
            if p.is_dir() {
                stack.push((p, depth + 1));
            } else if p.is_file() {
                let ext = p
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(|s| s.to_lowercase())
                    .unwrap_or_default();
                if allowed.contains(&ext.as_str()) {
                    let name = p
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_string();
                    let rel_path = p
                        .strip_prefix(&root)
                        .ok()
                        .and_then(|r| r.to_str())
                        .unwrap_or(&name)
                        .replace('\\', "/");
                    out.push(AssetEntry {
                        name,
                        path: p.to_string_lossy().to_string(),
                        rel_path,
                        ext,
                    });
                }
            }
        }
    }

    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            get_opened_file,
            read_opened_file,
            read_file_bytes,
            scan_asset_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
