//! 形の登録簿。
//!
//! 新しい形は [`Shape`] を実装して [`all`] に 1 行足すだけで、部品棚・入力欄・
//! 3D・包装・図面のすべてに反映される。
mod basic;
mod lumber;
mod pallet;
mod stack;
mod trace;

use crate::mesh::{circle, Mesh};
use crate::model::{Contours, Material, Params, Part, Res, UserError, fmt_mm};
use glam::DVec3;
use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParamDef {
    pub key: &'static str,
    pub label: &'static str,
    pub unit: &'static str,
    pub default: f64,
    pub min: f64,
    pub max: f64,
    pub integer: bool,
    pub hint: &'static str,
    /// 選んで決めるもの。値は並びの番号。
    pub choices: &'static [&'static str],
}

const MAX_MM: f64 = 100_000.0;

/// 長さ（mm）の入力欄
pub fn mm(key: &'static str, label: &'static str, default: f64) -> ParamDef {
    ParamDef { key, label, unit: "mm", default, min: 0.1, max: MAX_MM, integer: false, hint: "", choices: &[] }
}
/// 個数の入力欄
pub fn count(key: &'static str, label: &'static str, unit: &'static str, default: f64, min: f64, max: f64) -> ParamDef {
    ParamDef { key, label, unit, default, min, max, integer: true, hint: "", choices: &[] }
}
/// いくつかの中から選ぶ欄
pub fn choice(key: &'static str, label: &'static str, choices: &'static [&'static str], default: usize) -> ParamDef {
    ParamDef { key, label, unit: "", default: default as f64, min: 0., max: (choices.len() - 1) as f64, integer: true, hint: "", choices }
}

/// 丸い形の寸法（軸は形の Y 方向）
#[derive(Clone, Copy, Debug)]
pub struct Round {
    pub outer: f64,
    pub inner: f64,
}

pub trait Shape: Sync {
    fn kind(&self) -> &'static str;
    fn label(&self) -> &'static str;
    fn icon(&self) -> &'static str;
    fn params(&self) -> Vec<ParamDef>;
    fn mesh(&self, p: &Params, c: &Contours) -> Mesh;
    /// 図面用。`pitch` mm より細かい線を間引いた形（間引くものがなければ同じ形）
    fn mesh_at(&self, p: &Params, c: &Contours, _pitch: f64) -> Mesh {
        self.mesh(p, c)
    }
    fn size_text(&self, p: &Params) -> String;
    /// 資材として数えるときの個数と、1 個の寸法
    fn pieces(&self, p: &Params) -> (u32, String) {
        (1, self.size_text(p))
    }
    /// 入力どうしの矛盾の確認（範囲の確認は共通処理が行う）
    fn check(&self, _p: &Params, _c: &Contours) -> Res<()> {
        Ok(())
    }
    fn round(&self, _p: &Params) -> Option<Round> {
        None
    }
    /// 外形を決める円（半径, 高さ）。包装の長さを正確に出すために使う。
    fn rings(&self, _p: &Params, _c: &Contours) -> Vec<(f64, f64)> {
        vec![]
    }
}

pub fn all() -> &'static [&'static dyn Shape] {
    &[
        &basic::Tube,
        &basic::Cylinder,
        &basic::Cuboid,
        &basic::Prism,
        &lumber::Wedge,
        &lumber::Board,
        &lumber::Angle,
        &lumber::Lid,
        &basic::Cone,
        &basic::Sphere,
        &pallet::Pallet,
        &stack::Stack,
        &trace::Plate,
        &trace::Turned,
    ]
}

pub fn find(kind: &str) -> Res<&'static dyn Shape> {
    all()
        .iter()
        .copied()
        .find(|s| s.kind() == kind)
        .ok_or_else(|| UserError::new(format!("この版では扱えない形です：{kind}")))
}

pub fn get(p: &Params, key: &str) -> f64 {
    p.get(key).copied().unwrap_or(0.0)
}

/// 足りない値を初期値で補い、範囲と矛盾を確認する。
pub fn resolve(kind: &str, params: &Params, contours: &Contours) -> Res<(&'static dyn Shape, Params)> {
    let shape = find(kind)?;
    let mut p = Params::new();
    for d in shape.params() {
        let v = params.get(d.key).copied().unwrap_or(d.default);
        if !v.is_finite() || v < d.min || v > d.max {
            return Err(UserError::at(d.key, format!("{}は {}〜{} {} で入れてください", d.label, d.min, d.max, d.unit)));
        }
        p.insert(d.key.into(), if d.integer { v.round() } else { v });
    }
    shape.check(&p, contours)?;
    Ok((shape, p))
}

pub fn build(kind: &str, params: &Params, contours: &Contours) -> Res<Mesh> {
    let (s, p) = resolve(kind, params, contours)?;
    Ok(s.mesh(&p, contours))
}

/// 薄い板の厚み。0.35 のような値を丸めずに書く。
pub fn thin(v: f64) -> String {
    format!("{}", (v * 1000.).round() / 1000.)
}

/// 使用資材としての個数と、1 個の寸法
pub fn pieces(part: &Part) -> Res<(u32, String)> {
    let (s, p) = resolve(&part.kind, &part.params, &part.contours)?;
    Ok(if part.contours.is_empty() { s.pieces(&p) } else { (1, size_text(part)?) })
}

/// 寸法の書き方。なぞった形は、外形の幅×奥行×高さ。
pub fn size_text(part: &Part) -> Res<String> {
    let (s, p) = resolve(&part.kind, &part.params, &part.contours)?;
    if part.contours.is_empty() {
        return Ok(s.size_text(&p));
    }
    let (lo, hi) = s.mesh(&p, &part.contours).bounds();
    let d = hi - lo;
    Ok(format!("{}×{}×{}", fmt_mm(d.x), fmt_mm(d.z), fmt_mm(d.y)))
}

pub fn part_mesh_at(part: &Part, pitch: f64) -> Res<Mesh> {
    let (s, p) = resolve(&part.kind, &part.params, &part.contours)?;
    Ok(s.mesh_at(&p, &part.contours, pitch).map(|v| part.to_world(v)))
}

pub fn part_mesh(part: &Part) -> Res<Mesh> {
    build(&part.kind, &part.params, &part.contours)
        .map(|m| m.map(|v| part.to_world(v)))
        .map_err(|e| UserError { key: e.key, message: format!("{}：{}", part.name, e.message) })
}

/// 外形上の細かい点。円は 720 分割し、紙の長さの誤差を 0.001% 以下に抑える。
pub fn fine_points(part: &Part) -> Res<Vec<DVec3>> {
    let (s, p) = resolve(&part.kind, &part.params, &part.contours)?;
    let rings = s.rings(&p, &part.contours);
    if rings.is_empty() {
        return Ok(part_mesh(part)?.pos);
    }
    Ok(rings
        .iter()
        .flat_map(|&(r, y)| circle(r, 720).into_iter().map(move |c| DVec3::new(c.x, y, c.y)))
        .map(|v| part.to_world(v))
        .collect())
}

/// 部品棚に並べる「すぐ置ける部品」
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    pub id: &'static str,
    pub label: &'static str,
    pub icon: &'static str,
    pub shelf: &'static str,
    pub kind: &'static str,
    pub params: Params,
    pub color: &'static str,
    /// 横倒し（穴や軸が横を向く）で置く
    pub lay: bool,
    /// 部品を選んでいるときは、その下に敷く
    pub under: bool,
    /// 部品を選んでいるときは、その上に当てる
    pub over: bool,
    /// 使用資材として数えるもの
    pub material: Option<Material>,
    pub summary: String,
}

pub fn presets() -> Vec<Preset> {
    let p = |id, label, icon, shelf, kind: &'static str, vals: &[(&str, f64)], color, lay, under| {
        let given: Params = vals.iter().map(|(k, v)| (k.to_string(), *v)).collect();
        let (s, params) = resolve(kind, &given, &vec![]).expect("部品棚の初期値は正しいこと");
        let summary = s.size_text(&params);
        Preset { id, label, icon, shelf, kind, params, color, lay, under, over: false, material: None, summary }
    };
    let used = |unit, s: Preset| Preset { material: Some(Material::unit(unit)), ..s };
    let over = |s: Preset| Preset { over: true, ..s };
    let (work, wood, solid) = ("よく使う部品", "枕木・蓋", "基本の形");
    vec![
        p("coil-up", "コイル（穴が上）", "fa-compact-disc", work, "tube", &[("outer", 1000.), ("inner", 508.), ("height", 600.)], "#9db4c8", false, false),
        p("coil-side", "コイル（穴が横）", "fa-ring", work, "tube", &[("outer", 1000.), ("inner", 508.), ("height", 600.)], "#9db4c8", true, false),
        used("枚", p("pallet", "パレット", "fa-pallet", work, "pallet", &[], "#d9b27c", false, true)),
        p("stack", "板の束", "fa-layer-group", work, "stack", &[], "#b4c3d0", false, false),
        p("carton", "段ボール箱", "fa-box", work, "box", &[("width", 400.), ("depth", 300.), ("height", 300.)], "#cfa977", false, false),
        used("本", p("beam", "角材（まくら木）", "fa-grip-lines", work, "box", &[("width", 1000.), ("depth", 90.), ("height", 90.)], "#c99d63", false, true)),
        used("枚", p("plank", "松板", "fa-minus", work, "box", &[("width", 1000.), ("depth", 100.), ("height", 15.)], "#e0c08a", false, true)),
        used("本", p("wedge", "台形の枕木", "fa-play", wood, "wedge", &[], "#c99d63", false, true)),
        used("本", p("triangle", "三角の枕木", "fa-caret-up", wood, "wedge", &[("side", 2.), ("top", 0.), ("bottom", 120.), ("height", 80.)], "#c99d63", false, true)),
        used("本", p("angle", "L 形の材", "fa-ruler-combined", wood, "angle", &[], "#c99d63", false, true)),
        used("枚", over(p("lid", "平らな蓋", "fa-window-minimize", wood, "lid", &[], "#d8c3a0", false, false))),
        used("枚", over(p("lid-rim", "ふち付きの上蓋", "fa-box-archive", wood, "lid", &[("rim", 60.), ("thickness", 5.)], "#d8c3a0", false, false))),
        used("枚", p("tray", "ふち付きの下蓋", "fa-inbox", wood, "lid", &[("rim", 60.), ("thickness", 5.), ("facing", 1.)], "#d8c3a0", false, true)),
        used("袋", p("desiccant", "乾燥剤", "fa-droplet-slash", work, "box", &[("width", 150.), ("depth", 100.), ("height", 25.)], "#e8f1f6", false, false)),
        // 向きは「上」にしておき、登録し直しても上蓋とまちがえないようにする
        used("枚", p("sheet", "敷き紙", "fa-note-sticky", work, "lid", &[("thickness", 0.2), ("facing", 1.)], "#e3cfa6", false, true)),
        p("tube", "円筒（パイプ）", "fa-circle-notch", solid, "tube", &[("outer", 200.), ("inner", 160.), ("height", 500.)], "#8fb3d1", false, false),
        p("cylinder", "円柱", "fa-database", solid, "cylinder", &[], "#8fb3d1", false, false),
        p("box", "直方体", "fa-cube", solid, "box", &[], "#a9bfd3", false, false),
        p("prism", "角柱", "fa-gem", solid, "prism", &[], "#93bcc0", false, false),
        p("cone", "円すい・円すい台", "fa-filter", solid, "cone", &[], "#a7aed6", false, false),
        p("sphere", "球", "fa-globe", solid, "sphere", &[], "#a9c5b4", false, false),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_registered_shape_builds_closed_mesh() {
        let c = vec![vec![[0., 0.], [100., 0.], [100., 50.], [0., 50.]]];
        for s in all() {
            let m = build(s.kind(), &Params::new(), &c).unwrap_or_else(|e| panic!("{}: {}", s.kind(), e.message));
            assert!(m.volume() > 0.0, "{}", s.kind());
            assert!(m.edges().iter().all(|e| e.normals.len() == 2), "{} が閉じていない", s.kind());
            let (lo, hi) = m.bounds();
            assert!((lo + hi).length() < 1e-6, "{} の中心が原点にない", s.kind());
        }
        assert!(presets().len() > 5);
    }

    #[test]
    fn contradictions_point_at_the_field() {
        let p: Params = [("outer".to_string(), 100.0), ("inner".to_string(), 100.0)].into();
        assert_eq!(build("tube", &p, &vec![]).unwrap_err().key.as_deref(), Some("inner"));
        let p: Params = [("outer".to_string(), -5.0)].into();
        assert_eq!(build("tube", &p, &vec![]).unwrap_err().key.as_deref(), Some("outer"));
        assert!(build("unknown", &Params::new(), &vec![]).is_err());
    }
}
