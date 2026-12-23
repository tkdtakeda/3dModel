//! 確認用ブリッジ。1 行 1 命令の JSON を標準入力で受け、結果を標準出力に返す。
//! ブラウザの自動確認（tests/e2e.mjs）が、本物の計算部を使うためのもの。
use std::io::{stdin, stdout, BufRead, Write};

fn main() {
    let mut out = stdout().lock();
    for line in stdin().lock().lines().map_while(Result::ok) {
        let mut v: serde_json::Value = serde_json::from_str(&line).expect("1 行 1 JSON");
        let payload = v["payload"].take();
        let r = tsumiki_core::api::dispatch(v["cmd"].as_str().unwrap_or(""), payload);
        let reply = match r {
            Ok(x) => serde_json::json!({ "ok": x }),
            Err(e) => serde_json::json!({ "err": e }),
        };
        writeln!(out, "{reply}").and_then(|_| out.flush()).expect("書き出し");
    }
}
