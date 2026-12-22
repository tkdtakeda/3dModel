//! ファイルの読み書き。場所は必ず利用者がダイアログで選ぶ（自動保存だけはアプリの専用フォルダー）。
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use tsumiki_core::model::UserError;
use tsumiki_core::{api, pdf};

const EXT: &str = "tsumiki.json";

type Res<T> = Result<T, UserError>;

#[derive(Serialize)]
pub struct Opened {
    path: String,
    project: Value,
}

fn fail(what: &str, path: &Path, e: std::io::Error) -> UserError {
    UserError::new(format!("{what}：{}（{e}）", path.display()))
}

/// 途中で止まっても元のファイルを壊さないよう、別名で書いてから置き換える
fn write_safely(path: &Path, bytes: &[u8]) -> Res<()> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    std::fs::write(&tmp, bytes)
        .and_then(|_| std::fs::rename(&tmp, path))
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            fail("保存できませんでした", path, e)
        })
}

fn parse(text: &str) -> Res<Value> {
    let v = serde_json::from_str(text).map_err(|_| UserError::new("つみき3D のファイルではないか、壊れています"))?;
    api::dispatch("validate", v)
}

/// ファイル名に使えない文字を置き換える
fn file_name(name: &str, ext: &str) -> String {
    let s: String = name.trim().chars().map(|c| if r#"\/:*?"<>|"#.contains(c) || c.is_control() { '_' } else { c }).collect();
    format!("{}.{ext}", if s.is_empty() { "無題".into() } else { s })
}

#[tauri::command]
pub async fn open_project(app: AppHandle) -> Res<Option<Opened>> {
    let Some(f) = app.dialog().file().set_title("ファイルを開く").add_filter("つみき3D", &["json"]).blocking_pick_file() else {
        return Ok(None);
    };
    let path = f.into_path().map_err(|e| UserError::new(e.to_string()))?;
    let text = std::fs::read_to_string(&path).map_err(|e| fail("開けませんでした", &path, e))?;
    Ok(Some(Opened { path: path.to_string_lossy().into(), project: parse(&text)? }))
}

#[tauri::command]
pub async fn save_project(app: AppHandle, project: Value, path: Option<String>) -> Res<Option<String>> {
    let target = match path {
        Some(p) => PathBuf::from(p),
        None => {
            let name = file_name(project["name"].as_str().unwrap_or(""), EXT);
            match app.dialog().file().set_title("名前を付けて保存").set_file_name(name).add_filter("つみき3D", &["json"]).blocking_save_file() {
                Some(f) => f.into_path().map_err(|e| UserError::new(e.to_string()))?,
                None => return Ok(None),
            }
        }
    };
    let text = serde_json::to_string_pretty(&project).map_err(|e| UserError::new(e.to_string()))?;
    write_safely(&target, text.as_bytes())?;
    Ok(Some(target.to_string_lossy().into()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Export {
    /// "pdf" | "png" | "svg"
    format: String,
    name: String,
    /// pdf は JPEG 画像、それ以外は中身そのもの
    data: String,
    px: (u32, u32),
    paper: (f64, f64),
}

#[tauri::command]
pub async fn export_drawing(app: AppHandle, file: Export) -> Res<Option<String>> {
    let raw = STANDARD.decode(&file.data).map_err(|e| UserError::new(format!("図面の画像を作れませんでした（{e}）")))?;
    let bytes = match file.format.as_str() {
        "pdf" => pdf::from_jpeg(&raw, file.px, file.paper),
        "png" | "svg" => raw,
        f => return Err(UserError::new(format!("保存できない形式です：{f}"))),
    };
    let Some(f) = app
        .dialog()
        .file()
        .set_title("図面を保存")
        .set_file_name(file_name(&file.name, &file.format))
        .add_filter(file.format.to_uppercase(), &[file.format.as_str()])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = f.into_path().map_err(|e| UserError::new(e.to_string()))?;
    write_safely(&path, &bytes)?;
    Ok(Some(path.to_string_lossy().into()))
}

fn autosave_path(app: &AppHandle) -> Res<PathBuf> {
    let dir = app.path().app_data_dir().map_err(|e| UserError::new(e.to_string()))?;
    std::fs::create_dir_all(&dir).map_err(|e| fail("自動保存の場所を作れませんでした", &dir, e))?;
    Ok(dir.join("autosave.json"))
}

#[tauri::command]
pub async fn autosave_write(app: AppHandle, project: Value) -> Res<()> {
    write_safely(&autosave_path(&app)?, project.to_string().as_bytes())
}

#[tauri::command]
pub async fn autosave_read(app: AppHandle) -> Res<Option<Value>> {
    let path = autosave_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    let text = std::fs::read_to_string(&path).map_err(|e| fail("前回の内容を読めませんでした", &path, e))?;
    parse(&text).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_names_are_safe_on_windows() {
        assert_eq!(file_name("A/B:C", "pdf"), "A_B_C.pdf");
        assert_eq!(file_name("  ", "pdf"), "無題.pdf");
    }

    #[test]
    fn saved_text_round_trips_and_garbage_is_refused() {
        let p = api::dispatch("sample", Value::from("coil-pack")).unwrap();
        assert_eq!(parse(&p.to_string()).unwrap()["parts"].as_array().unwrap().len(), 2);
        assert!(parse("{}").is_err());
        assert!(parse("abc").is_err());
    }
}
