//! 手作りの台・蓋。段ごとの材の断面・本数・向きから、1 本ずつの部品に組み立てる。
use crate::mesh::bounds_of;
use crate::model::{fmt_mm, Material, Part, Res, UserError};
use crate::shapes;
use glam::{DQuat, DVec3};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Layer {
    pub id: String,
    pub name: String,
    /// 材の走る向き："x"（左右）| "z"（前後）
    pub dir: String,
    pub count: u32,
    pub width: f64,
    pub height: f64,
    /// "box"（四角）| "wedge"（片側が直角の台形。斜めの面を内側へ向ける）
    pub section: String,
    /// 台形の上の幅
    pub top: f64,
    /// 並べる範囲（両外側の間）。0 なら外形いっぱい。
    pub span: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Deck {
    /// 部品の `group` と同じ値
    pub id: String,
    pub name: String,
    /// "rect" | "octagon"
    pub form: String,
    pub width: f64,
    pub depth: f64,
    /// 八角で落とす角の長さ
    pub corner: f64,
    /// "bias"（外形に沿って斜めに切る）| "square"（まっすぐ切る）
    pub ends: String,
    /// 上の段から順
    pub layers: Vec<Layer>,
    /// 置き方："under"（荷の下に敷く）| "top"（荷の上に当てる）
    pub place: String,
    /// 使用資材の一覧に、材ごとではなく 1 つの物として載せる
    pub as_one: bool,
    pub material: Material,
    #[serde(default)]
    pub sample: bool,
}

const MAX_LAYERS: usize = 6;
const MAX_COUNT: u32 = 60;

fn range(key: String, label: &str, v: f64, lo: f64, hi: f64) -> Res<()> {
    if v.is_finite() && (lo..=hi).contains(&v) { return Ok(()) }
    Err(UserError { key: Some(key), message: format!("{label}は {}〜{} mm で入れてください", fmt_mm(lo), fmt_mm(hi)) })
}

impl Deck {
    pub fn size_text(&self) -> String {
        let h: f64 = self.layers.iter().map(|l| l.height).sum();
        format!("{}×{}×{}", fmt_mm(self.width), fmt_mm(self.depth), fmt_mm(h))
    }
    fn cut(&self) -> f64 {
        if self.form == "octagon" { self.corner } else { 0. }
    }
    fn check(&self) -> Res<()> {
        range("width".into(), "幅", self.width, 50., 100_000.)?;
        range("depth".into(), "奥行", self.depth, 50., 100_000.)?;
        if self.form == "octagon" {
            range("corner".into(), "落とす角", self.corner, 1., (self.width.min(self.depth) / 2. - 1.).floor())?;
        }
        if self.layers.is_empty() || self.layers.len() > MAX_LAYERS {
            return Err(UserError::new(format!("段は 1〜{MAX_LAYERS} 段にしてください")));
        }
        for l in &self.layers {
            let key = |k: &str| format!("{}:{k}", l.id);
            range(key("width"), "材の幅", l.width, 1., 10_000.)?;
            range(key("height"), "材の高さ", l.height, 1., 10_000.)?;
            if l.count == 0 || l.count > MAX_COUNT {
                return Err(UserError::at(&key("count"), format!("本数は 1〜{MAX_COUNT} にしてください")));
            }
            let across = if l.dir == "x" { self.depth } else { self.width };
            if l.span != 0. { range(key("span"), "並べる範囲", l.span, l.width, across)? }
            let room = if l.span > 0. { l.span } else { across };
            if l.width * l.count as f64 > room + 1e-6 {
                return Err(UserError::at(&key("count"), format!("「{}」は {} 本までしか入りません", l.name, (room / l.width + 1e-9).floor())));
            }
            if l.section == "wedge" { range(key("top"), "上の幅", l.top, 0., l.width)? }
        }
        Ok(())
    }

    /// 並び方向の位置 `t` での、材の長さの半分
    fn reach(&self, l: &Layer, t: f64) -> f64 {
        let (along, across) = if l.dir == "x" { (self.width, self.depth) } else { (self.depth, self.width) };
        along / 2. - (t.abs() - (across / 2. - self.cut())).max(0.)
    }

    /// 底を床、中心を原点に置いた部品。番号は、本数を変えても同じ材を指し続ける。
    pub fn build(&self) -> Res<Vec<Part>> {
        self.check()?;
        let mut out: Vec<Part> = vec![];
        let mut below: Vec<(String, DVec3, DVec3)> = vec![];
        let mut floor = 0.;
        for l in self.layers.iter().rev() {
            let across = if l.span > 0. { l.span } else if l.dir == "x" { self.depth } else { self.width };
            let step = if l.count > 1 { (across - l.width) / (l.count - 1) as f64 } else { 0. };
            let mut here = vec![];
            for i in 0..l.count {
                let t = if l.count > 1 { -(across - l.width) / 2. + step * i as f64 } else { 0. };
                let (plus, minus) = (self.reach(l, t + l.width / 2.), self.reach(l, t - l.width / 2.));
                let wedge = l.section == "wedge";
                // 斜めの面は中央を向ける。前後に走らせるとき形の右は右、左右に走らせるときは奥になる。
                let inward = if t.abs() < 1e-6 { 2. } else if (t < 0.) == (l.dir == "z") { 0. } else { 1. };
                let (kind, vals): (&str, Vec<(&str, f64)>) = if wedge {
                    ("wedge", vec![("side", inward), ("bottom", l.width), ("top", l.top), ("height", l.height), ("length", plus.min(minus) * 2.)])
                } else {
                    let bias = self.ends == "bias";
                    let full = if bias { self.reach(l, (t.abs() - l.width / 2.).max(0.)) } else { plus.min(minus) };
                    let cut = |r: f64| if bias { (full - r).max(0.) } else { 0. };
                    ("board", vec![("length", full * 2.), ("width", l.width), ("height", l.height), ("cutFront", cut(plus)), ("cutBack", cut(minus))])
                };
                let given = vals.into_iter().map(|(k, v)| (k.to_string(), (v * 1000.).round() / 1000.)).collect();
                let (_, params) = shapes::resolve(kind, &given, &vec![]).map_err(|_| UserError::at(&format!("{}:width", l.id), format!("「{}」の端の材が短くなりすぎます。落とす角を小さくしてください", l.name)))?;
                let turned = (l.dir == "z") != wedge;
                let y = floor + l.height / 2.;
                let mut p = Part {
                    id: format!("{}-{}-{i}", self.id, l.id), name: l.name.clone(), kind: kind.into(), params, contours: vec![],
                    pos: if l.dir == "x" { [0., y, t] } else { [t, y, 0.] },
                    rot: if turned { DQuat::from_rotation_y(std::f64::consts::FRAC_PI_2) } else { DQuat::IDENTITY }.to_array(),
                    color: if l.height > l.width * 0.45 { "#c99d63" } else { "#e0c08a" }.into(),
                    rests_on: None, group: Some(self.id.clone()), hidden: false, sample: self.sample, material: Some(Material::unit("本")),
                };
                let (lo, hi) = bounds_of(&shapes::part_mesh(&p)?.pos);
                if !below.is_empty() {
                    let under = below.iter().find(|(_, a, b)| a.x < hi.x - 0.1 && b.x > lo.x + 0.1 && a.z < hi.z - 0.1 && b.z > lo.z + 0.1);
                    let Some(u) = under else {
                        return Err(UserError::at(&format!("{}:count", l.id), format!("「{}」に、下の段に載らない材があります。上下の段の向きを変えるか、本数を増やしてください", l.name)));
                    };
                    p.rests_on = Some(u.0.clone());
                }
                here.push((p.id.clone(), lo, hi));
                out.push(p);
            }
            below = here;
            floor += l.height;
        }
        Ok(out)
    }
}

/// 部品棚に並べる見本
#[derive(Serialize)]
pub struct DeckPreset {
    pub id: &'static str,
    pub icon: &'static str,
    pub summary: &'static str,
    pub deck: Deck,
}

fn layer(id: &str, name: &str, dir: &str, count: u32, width: f64, height: f64) -> Layer {
    Layer { id: id.into(), name: name.into(), dir: dir.into(), count, width, height, section: "box".into(), top: 40., span: 0. }
}

pub fn presets() -> Vec<DeckPreset> {
    let deck = |id: &str, name: &str, form: &str, place: &str, layers| Deck {
        id: id.into(), name: name.into(), form: form.into(), width: 1100., depth: 1100., corner: 320., ends: "bias".into(), layers,
        place: place.into(), as_one: false, material: Material::unit("枚"), sample: false,
    };
    let boards = || layer("board", "板", "x", 9, 100., 20.);
    vec![
        DeckPreset { id: "octagon", icon: "fa-pallet", summary: "板と枕木の 2 段", deck: deck("deck", "八角パレット", "octagon", "under", vec![boards(), layer("beam", "枕木", "z", 3, 90., 90.)]) },
        DeckPreset { id: "square", icon: "fa-table-cells", summary: "板・枕木・板の 3 段", deck: deck("deck", "手作りパレット", "rect", "under", vec![boards(), layer("beam", "枕木", "z", 3, 90., 90.), layer("foot", "下の板", "x", 3, 100., 20.)]) },
        DeckPreset { id: "cradle", icon: "fa-grip-lines", summary: "台形の枕木で両側から受ける", deck: deck("deck", "横向きコイルの受け台", "rect", "under", vec![
            Layer { section: "wedge".into(), top: 40., span: 700., ..layer("wedge", "台形の枕木", "z", 2, 160., 110.) }, boards(), layer("beam", "枕木", "z", 3, 90., 90.)]) },
        DeckPreset { id: "octagon-lid", icon: "fa-layer-group", summary: "荷の上に当てる", deck: deck("deck", "八角の木の蓋", "octagon", "top", vec![layer("bar", "桟", "z", 3, 90., 30.), boards()]) },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn octagon_boards_follow_the_outline() {
        let d = presets().remove(0).deck;
        let parts = d.build().unwrap();
        assert_eq!(parts.len(), 12);
        for p in &parts {
            for v in shapes::part_mesh(p).unwrap().pos {
                assert!(v.x.abs() + v.z.abs() <= 1100. - 320. + 0.01, "{} が八角からはみ出す: {v}", p.id);
            }
        }
        // 端の板は、手前の辺が 1100 − 320×2 = 460
        let edge = parts.iter().find(|p| p.id == "deck-board-8").unwrap();
        assert!((edge.params["length"] - edge.params["cutFront"] * 2. - 460.).abs() < 0.01);
        assert!((edge.params["cutFront"] - 100.).abs() < 0.01 && edge.params["cutBack"] == 0.);
        assert!(parts.iter().filter(|p| p.name == "板").all(|p| p.rests_on.is_some()));
        // まっすぐ切ると、角を落とさず内側に収まる
        let square = Deck { ends: "square".into(), ..d }.build().unwrap();
        assert!((square.iter().find(|p| p.id == "deck-board-8").unwrap().params["length"] - 460.).abs() < 0.01);
    }

    #[test]
    fn wedges_face_each_other() {
        for dir in ["x", "z"] {
            let mut d = presets().remove(2).deck;
            d.layers.truncate(1);
            d.layers[0].dir = dir.into();
            for p in d.build().unwrap() {
                let k = if dir == "x" { 2 } else { 0 };
                let m = shapes::part_mesh(&p).unwrap();
                let top: Vec<f64> = m.pos.iter().filter(|v| v.y > 109.).map(|v| v[k]).collect();
                let mid = top.iter().sum::<f64>() / top.len() as f64;
                assert!(mid.abs() > p.pos[k].abs() + 10., "{dir}: 上の面は外側に寄る");
            }
        }
    }

    #[test]
    fn unsupported_or_crowded_layers_are_explained() {
        let mut d = presets().remove(0).deck;
        d.layers[0].count = 40;
        assert_eq!(d.build().unwrap_err().key.as_deref(), Some("board:count"));
        d.layers[0].count = 9;
        d.layers[0].dir = "z".into();
        assert!(d.build().unwrap_err().message.contains("載らない"));
        for p in presets() { p.deck.build().unwrap(); }
    }
}
