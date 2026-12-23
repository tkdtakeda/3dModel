// リリース版では黒いコンソール画面を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;

use serde_json::Value;
use tsumiki_core::model::UserError;

/// 計算の命令はすべてここを通る。async にして、画面を止めない。
#[tauri::command]
async fn core_call(cmd: String, payload: Value) -> Result<Value, UserError> {
    tsumiki_core::api::dispatch(&cmd, payload)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            core_call,
            files::open_project,
            files::save_project,
            files::export_drawing,
            files::autosave_write,
            files::autosave_read,
            files::library_read,
            files::library_write,
            files::library_export,
            files::library_import,
        ])
        .run(tauri::generate_context!())
        .expect("つみき3D を起動できませんでした");
}
