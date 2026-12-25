//! 画面からの唯一の入口。命令の名前と JSON を受け取り、JSON を返す。
use crate::model::{Contours, Params, Part, Project, Res, UserError, Wrap};
use crate::deck::Deck;
use crate::finish::{self, Finish};
use crate::mesh::Mesh;
use crate::{bom, deck, drawing, excel, guide, outline, samples, shapes, wrap};
use base64::Engine;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

fn arg<T: DeserializeOwned>(v: Value) -> Res<T> {
    serde_json::from_value(v).map_err(|e| UserError::new(format!("データの形が正しくありません（{e}）")))
}
fn ret(v: impl Serialize) -> Res<Value> {
    serde_json::to_value(v).map_err(|e| UserError::new(e.to_string()))
}

#[derive(Deserialize)]
struct MeshArg {
    kind: String,
    #[serde(default)]
    params: Params,
    #[serde(default)]
    contours: Contours,
}
#[derive(Deserialize)]
struct WrapArg {
    parts: Vec<Part>,
    /// 入れ子をたどるための、包紙すべて
    #[serde(default)]
    wraps: Vec<Wrap>,
    wrap: Wrap,
}
/// ほかの PC で書き出した「登録した資材」1 件。形は計算できることまで確かめる。
#[derive(Deserialize)]
struct LibraryArg {
    name: String,
    #[serde(default)]
    shape: Option<MeshArg>,
    /// いくつかの部品のまとまり
    #[serde(default)]
    set: Option<SetArg>,
}
#[derive(Deserialize)]
struct FinishArg {
    parts: Vec<Part>,
    #[serde(default)]
    wraps: Vec<Wrap>,
    finish: Finish,
}
#[derive(Deserialize)]
struct SetArg {
    parts: Vec<Part>,
    #[serde(default)]
    deck: Option<Deck>,
}
#[derive(Deserialize)]
struct ExcelArg {
    project: Project,
    date: String,
}
#[derive(Deserialize)]
struct DrawingArg {
    project: Project,
    options: drawing::Options,
}

fn catalog() -> Res<Value> {
    let kinds: Vec<Value> = shapes::all()
        .iter()
        .map(|s| json!({ "kind": s.kind(), "label": s.label(), "icon": s.icon(), "params": s.params() }))
        .collect();
    Ok(json!({ "kinds": kinds, "presets": shapes::presets(), "samples": samples::list(), "decks": deck::presets(), "finishes": [finish::plain("", "バンド", "band"), finish::plain("", "透明ビニール", "cover"), finish::plain("", "ラベル", "label")] }))
}

/// 前の版のファイルを今の形にそろえる。版 1 では、敷くもの（パレット・角材）に資材の印がなかった。
fn upgrade(p: &mut Project) {
    if p.version < 2 {
        let known = shapes::presets();
        for q in &mut p.parts {
            q.material = known.iter().find(|s| s.kind == q.kind && (s.kind == "pallet" || s.color == q.color)).and_then(|s| s.material.clone());
        }
    }
    p.version = crate::model::FILE_VERSION;
}

pub fn dispatch(cmd: &str, payload: Value) -> Res<Value> {
    match cmd {
        "catalog" => catalog(),
        "mesh" => {
            let a: MeshArg = arg(payload)?;
            let (s, p) = shapes::resolve(&a.kind, &a.params, &a.contours)?;
            Ok(json!({ "mesh": ret(s.mesh(&p, &a.contours).to_out())?, "sizeText": s.size_text(&p) }))
        }
        "wrap" => {
            let a: WrapArg = arg(payload)?;
            let r = wrap::wrap(&a.parts, &a.wraps, &a.wrap)?;
            Ok(json!({ "info": r.info, "mesh": ret(r.paper.solid.to_out())?, "clear": if r.paper.clear.pos.is_empty() { Value::Null } else { ret(r.paper.clear.to_out())? },
                // 中身を見せているときの、閉じた姿（作業手順で使う）
                "closed": if a.wrap.reveal.mode == "none" { Value::Null } else { ret(r.plain.to_out())? } }))
        }
        "deck" => ret(arg::<Deck>(payload)?.build()?),
        "finish" => {
            let a: FinishArg = arg(payload)?;
            let r = finish::make(&a.parts, &a.wraps, &a.finish)?;
            let pieces: Vec<Value> = r.pieces.iter().map(|p| json!({ "size": p.size, "count": p.count })).collect();
            let mut mesh = Mesh::default();
            for p in r.pieces { mesh.append(p.mesh) }
            Ok(json!({ "mesh": ret(mesh.to_out())?, "pieces": pieces, "notes": r.notes, "warnings": r.warnings, "room": r.room, "places": r.places, "grooves": r.grooves, "fix": r.fix, "used": r.used, "decals": r.decals }))
        }
        "drawing" => {
            let a: DrawingArg = arg(payload)?;
            ret(drawing::make(&a.project, &a.options)?)
        }
        "materials" => ret(bom::list(&arg(payload)?)?),
        "steps" => ret(guide::list(&arg(payload)?)?),
        "library_check" => {
            let items: Vec<Value> = arg(payload)?;
            for v in &items {
                let i: LibraryArg = arg(v.clone())?;
                if i.name.trim().is_empty() {
                    return Err(UserError::new("名前のない資材が入っています"));
                }
                if let Some(s) = i.shape {
                    shapes::resolve(&s.kind, &s.params, &s.contours).map_err(|e| UserError::new(format!("「{}」の形が正しくありません：{}", i.name, e.message)))?;
                }
                if let Some(s) = i.set {
                    let bad = |e: UserError| UserError::new(format!("「{}」の形が正しくありません：{}", i.name, e.message));
                    if s.parts.is_empty() { return Err(bad(UserError::new("部品が入っていません"))) }
                    for p in &s.parts { shapes::part_mesh(p).map_err(bad)?; }
                    if let Some(d) = s.deck { d.build().map_err(bad)?; }
                }
            }
            ret(items)
        }
        "materials_xlsx" => {
            let a: ExcelArg = arg(payload)?;
            let book = excel::materials(&a.project, &bom::list(&a.project)?, &a.date)?;
            ret(base64::engine::general_purpose::STANDARD.encode(book))
        }
        "check_outline" => {
            outline::check(&arg(payload)?)?;
            Ok(Value::Null)
        }
        "sample" => {
            let id: String = arg(payload)?;
            ret(samples::build(&id).ok_or_else(|| UserError::new("そのサンプルはありません"))?)
        }
        "validate" => {
            let mut p: Project = arg(payload)?;
            if p.version > crate::model::FILE_VERSION {
                return Err(UserError::new("新しい版のつみき3Dで保存されたファイルです。アプリを更新してください"));
            }
            for part in &p.parts {
                shapes::part_mesh(part)?;
            }
            upgrade(&mut p);
            ret(p)
        }
        _ => Err(UserError::new(format!("知らない命令です：{cmd}"))),
    }
}
