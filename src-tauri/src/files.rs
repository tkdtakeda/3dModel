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
const LIB_EXT: &str = "tsumiki-materials.json";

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
    /// "pdf" | "png" | "svg" | "xlsx"
    format: String,
    name: String,
    /// pdf はページごとの JPEG 画像、それ以外は中身そのもの（1 件）
    data: Vec<String>,
    px: (u32, u32),
    paper: (f64, f64),
}

#[tauri::command]
pub async fn export_drawing(app: AppHandle, file: Export) -> Res<Option<String>> {
    let mut raw = file.data.iter().map(|d| STANDARD.decode(d)).collect::<Result<Vec<_>, _>>().map_err(|e| UserError::new(format!("保存する中身を作れませんでした（{e}）")))?;
    if raw.is_empty() {
        return Err(UserError::new("保存する中身がありません"));
    }
    let bytes = match file.format.as_str() {
        "pdf" => pdf::from_jpegs(&raw, file.px, file.paper),
        "png" | "svg" | "xlsx" => raw.swap_remove(0),
        f => return Err(UserError::new(format!("保存できない形式です：{f}"))),
    };
    let Some(f) = app
        .dialog()
        .file()
        .set_title(if file.format == "xlsx" { "一覧を保存" } else { "図面を保存" })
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

fn data_file(app: &AppHandle, name: &str) -> Res<PathBuf> {
    let dir = app.path().app_data_dir().map_err(|e| UserError::new(e.to_string()))?;
    std::fs::create_dir_all(&dir).map_err(|e| fail("アプリの保存場所を作れませんでした", &dir, e))?;
    Ok(dir.join(name))
}

#[tauri::command]
pub async fn autosave_write(app: AppHandle, project: Value) -> Res<()> {
    write_safely(&data_file(&app, "autosave.json")?, project.to_string().as_bytes())
}

#[tauri::command]
pub async fn autosave_read(app: AppHandle) -> Res<Option<Value>> {
    let path = data_file(&app, "autosave.json")?;
    if !path.exists() {
        return Ok(None);
    }
    let text = std::fs::read_to_string(&path).map_err(|e| fail("前回の内容を読めませんでした", &path, e))?;
    parse(&text).map(Some)
}

/// 登録した資材。どのファイルを開いていても使えるよう、アプリの専用フォルダーに置く。
#[tauri::command]
pub async fn library_write(app: AppHandle, items: Vec<Value>) -> Res<()> {
    let text = serde_json::to_string_pretty(&items).map_err(|e| UserError::new(e.to_string()))?;
    write_safely(&data_file(&app, "materials.json")?, text.as_bytes())
}

#[tauri::command]
pub async fn library_read(app: AppHandle) -> Res<Vec<Value>> {
    read_library(&data_file(&app, "materials.json")?)
}

/// 登録した資材を、ほかの PC へ渡すファイルにする
#[tauri::command]
pub async fn library_export(app: AppHandle, items: Vec<Value>) -> Res<Option<String>> {
    let Some(f) = app.dialog().file().set_title("登録した資材を書き出す").set_file_name(file_name("登録した資材", LIB_EXT)).add_filter("つみき3D の資材", &["json"]).blocking_save_file() else {
        return Ok(None);
    };
    let path = f.into_path().map_err(|e| UserError::new(e.to_string()))?;
    let text = serde_json::to_string_pretty(&serde_json::json!({ "tsumikiMaterials": if items.iter().any(|i| i["set"].is_object()) { 2 } else { 1 }, "items": items })).map_err(|e| UserError::new(e.to_string()))?;
    write_safely(&path, text.as_bytes())?;
    Ok(Some(path.to_string_lossy().into()))
}

#[tauri::command]
pub async fn library_import(app: AppHandle) -> Res<Option<Value>> {
    let Some(f) = app.dialog().file().set_title("登録した資材を読み込む").add_filter("つみき3D の資材", &["json"]).blocking_pick_file() else {
        return Ok(None);
    };
    let path = f.into_path().map_err(|e| UserError::new(e.to_string()))?;
    let text = std::fs::read_to_string(&path).map_err(|e| fail("開けませんでした", &path, e))?;
    parse_library(&text).map(Some)
}

fn parse_library(text: &str) -> Res<Value> {
    let v: Value = serde_json::from_str(text).map_err(|_| UserError::new("資材のファイルではないか、壊れています"))?;
    match v["tsumikiMaterials"].as_u64() {
        // 2：手作りの台など、いくつかの部品のまとまりを含む
        Some(1 | 2) => api::dispatch("library_check", v["items"].clone()),
        Some(_) => Err(UserError::new("新しい版のつみき3Dで書き出されたファイルです。アプリを更新してください")),
        None => Err(UserError::new("登録した資材のファイルではありません。部品棚の「書き出す」で作ったファイルを選んでください")),
    }
}

fn read_library(path: &Path) -> Res<Vec<Value>> {
    if !path.exists() {
        return Ok(vec![]);
    }
    let text = std::fs::read_to_string(path).map_err(|e| fail("登録した資材を読めませんでした", path, e))?;
    serde_json::from_str(&text).or_else(|_| {
        // 次の登録で上書きして失わないよう、壊れたファイルは別名で残す
        let kept = path.with_extension("broken.json");
        std::fs::rename(path, &kept).map_err(|e| fail("壊れたファイルを移せませんでした", path, e))?;
        Err(UserError::new(format!("登録した資材のファイルが壊れていました。{} に残しています", kept.display())))
    })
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

    #[test]
    fn broken_library_is_kept_aside() {
        let dir = std::env::temp_dir().join(format!("tsumiki-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("materials.json");
        assert!(read_library(&path).unwrap().is_empty());
        std::fs::write(&path, "[{\"name\":\"松板\"}]").unwrap();
        assert_eq!(read_library(&path).unwrap()[0]["name"], "松板");
        std::fs::write(&path, "[{").unwrap();
        assert!(read_library(&path).is_err());
        assert_eq!(std::fs::read_to_string(dir.join("materials.broken.json")).unwrap(), "[{");
        assert!(read_library(&path).unwrap().is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn version_1_files_get_material_marks() {
        let mut p = api::dispatch("sample", Value::from("coil-side")).unwrap();
        p["version"] = 1.into();
        for q in p["parts"].as_array_mut().unwrap() { q.as_object_mut().unwrap().remove("material"); }
        let p = parse(&p.to_string()).unwrap();
        let marked: Vec<_> = p["parts"].as_array().unwrap().iter().filter(|q| !q["material"].is_null()).map(|q| q["name"].as_str().unwrap()).collect();
        assert_eq!(marked, ["パレット", "まくら木", "まくら木", "まくら木", "まくら木"]);
        assert_eq!((p["quantity"].as_u64(), p["version"].as_u64()), (Some(1), Some(6)));
    }

    #[test]
    fn shared_materials_are_checked_before_use() {
        let file = |shape: &str| format!(r#"{{"tsumikiMaterials":1,"items":[{{"name":"松板","shape":{shape}}}]}}"#);
        assert_eq!(parse_library(&file(r#"{"kind":"box","params":{"width":10,"depth":10,"height":10}}"#)).unwrap()[0]["name"], "松板");
        assert!(parse_library(&file("null")).is_ok());
        assert!(parse_library(&file(r#"{"kind":"なし"}"#)).is_err());
        assert!(parse_library(&api::dispatch("sample", Value::from("coil-pack")).unwrap().to_string()).unwrap_err().message.contains("ではありません"));
        assert!(parse_library(r#"{"tsumikiMaterials":3,"items":[]}"#).is_err());
    }
}
