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
    /// 1 本ずつ決めた幅（奥から、または左から）。本数と合わなければ、すべて `width`。
    #[serde(default)]
    pub widths: Vec<f64>,
    /// バンドを通す、長さ方向の溝の幅（0 は溝なし）と深さ。
    /// 台はいちばん下の段の下の面、蓋はいちばん上の段の上の面に付ける。
    #[serde(default)]
    pub groove: f64,
    #[serde(default)]
    pub groove_depth: f64,
    /// 溝を切る材（奥から、または左から）。本数と合わなければ、すべてに切る。
    #[serde(default)]
    pub groove_at: Vec<bool>,
    /// バンドが通る材だけに切る。`groove_at` は画面側がバンドの位置から決める。
    #[serde(default = "yes")]
    pub groove_auto: bool,
}
fn yes() -> bool {
    true
}
impl Layer {
    fn sizes(&self) -> Vec<f64> {
        if self.widths.len() == self.count as usize { self.widths.clone() } else { vec![self.width; self.count as usize] }
    }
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
            let sizes = l.sizes();
            for (i, w) in sizes.iter().enumerate() { range(key(&format!("w{i}")), "材の幅", *w, 1., 10_000.)? }
            if l.span != 0. { range(key("span"), "並べる範囲", l.span, 1., across)? }
            let room = if l.span > 0. { l.span } else { across };
            let total: f64 = sizes.iter().sum();
            if total > room + 1e-6 && !l.widths.is_empty() && l.widths.len() == sizes.len() {
                return Err(UserError::new(format!("「{}」の幅の合計（{}）が、並べる範囲（{}）を超えています", l.name, fmt_mm(total), fmt_mm(room))));
            }
            if total > room + 1e-6 {
                return Err(UserError::at(&key("count"), format!("「{}」は {} 本までしか入りません", l.name, (room / l.width + 1e-9).floor())));
            }
            if l.section == "wedge" { range(key("top"), "上の幅", l.top, 0., sizes.iter().copied().fold(f64::INFINITY, f64::min))? }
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
        for (level, l) in self.layers.iter().rev().enumerate() {
            let across = if l.span > 0. { l.span } else if l.dir == "x" { self.depth } else { self.width };
            let sizes = l.sizes();
            // すき間がどこも同じになるように並べる
            let gap = if l.count > 1 { (across - sizes.iter().sum::<f64>()) / (l.count - 1) as f64 } else { 0. };
            let mut from = -across / 2.;
            let mut here = vec![];
            for (i, &w) in sizes.iter().enumerate() {
                let t = if l.count > 1 { from + w / 2. } else { 0. };
                from += w + gap;
                let (plus, minus) = (self.reach(l, t + w / 2.), self.reach(l, t - w / 2.));
                let wedge = l.section == "wedge";
                // 斜めの面は中央を向ける。前後に走らせるとき形の右は右、左右に走らせるときは奥になる。
                let inward = if t.abs() < 1e-6 { 2. } else if (t < 0.) == (l.dir == "z") { 0. } else { 1. };
                let (kind, vals): (&str, Vec<(&str, f64)>) = if wedge {
                    ("wedge", vec![("side", inward), ("bottom", w), ("top", l.top), ("height", l.height), ("length", plus.min(minus) * 2.)])
                } else {
                    let bias = self.ends == "bias";
                    let full = if bias { self.reach(l, (t.abs() - w / 2.).max(0.)) } else { plus.min(minus) };
                    let cut = |r: f64| if bias { (full - r).max(0.) } else { 0. };
                    let top = self.place == "top";
                    let groove = if level == if top { self.layers.len() - 1 } else { 0 } { l.groove } else { 0. };
                    let cut_here = l.groove_at.len() != sizes.len() || l.groove_at[i];
                    // 自動のときは、切らない材にも幅を残し、バンドが後から使えるようにする
                    let (groove, deep) = if cut_here { (groove, l.groove_depth.max(0.1)) } else if l.groove_auto { (groove, 0.) } else { (0., 0.) };
                    ("board", vec![("length", full * 2.), ("width", w), ("height", l.height), ("cutFront", cut(plus)), ("cutBack", cut(minus)), ("groove", groove), ("grooveDepth", deep), ("grooveSide", top as u8 as f64)])
                };
                let given = vals.into_iter().map(|(k, v)| (k.to_string(), (v * 1000.).round() / 1000.)).collect();
                let (_, params) = shapes::resolve(kind, &given, &vec![]).map_err(|_| UserError::at(&format!("{}:width", l.id), format!("「{}」の端の材が短くなりすぎます。落とす角を小さくしてください", l.name)))?;
                let turned = (l.dir == "z") != wedge;
                let y = floor + l.height / 2.;
                let mut p = Part {
                    id: format!("{}-{}-{i}", self.id, l.id), name: l.name.clone(), kind: kind.into(), params, contours: vec![],
                    pos: if l.dir == "x" { [0., y, t] } else { [t, y, 0.] },
                    rot: if turned { DQuat::from_rotation_y(std::f64::consts::FRAC_PI_2) } else { DQuat::IDENTITY }.to_array(),
                    color: if l.height > w * 0.45 { "#c99d63" } else { "#e0c08a" }.into(),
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
    Layer { id: id.into(), name: name.into(), dir: dir.into(), count, width, height, section: "box".into(), top: 40., span: 0., widths: vec![], groove: 0., groove_depth: 10., groove_at: vec![], groove_auto: true }
}

pub fn presets() -> Vec<DeckPreset> {
    let deck = |id: &str, name: &str, form: &str, place: &str, layers| Deck {
        id: id.into(), name: name.into(), form: form.into(), width: 1100., depth: 1100., corner: 320., ends: "bias".into(), layers,
        place: place.into(), as_one: false, material: Material::unit("枚"), sample: false,
    };
    let boards = || layer("board", "板", "x", 9, 100., 20.);
    // 脚の下の面には、バンドを通す溝がある
    let legs = |n| Layer { groove: 30., ..layer("beam", "枕木", "z", n, 90., 90.) };
    vec![
        DeckPreset { id: "octagon", icon: "fa-pallet", summary: "板と枕木の 2 段", deck: deck("deck", "八角パレット", "octagon", "under", vec![boards(), legs(4)]) },
        DeckPreset { id: "square", icon: "fa-table-cells", summary: "板と枕木の 2 段", deck: deck("deck", "手作りパレット", "rect", "under", vec![boards(), legs(3)]) },
        DeckPreset { id: "cradle", icon: "fa-grip-lines", summary: "台形の枕木で両側から受ける", deck: deck("deck", "横向きコイルの受け台", "rect", "under", vec![
            Layer { section: "wedge".into(), top: 40., span: 700., ..layer("wedge", "台形の枕木", "z", 2, 160., 110.) }, boards(), legs(3)]) },
        DeckPreset { id: "octagon-lid", icon: "fa-layer-group", summary: "荷の上に当てる", deck: deck("deck", "八角の木の蓋", "octagon", "top", vec![layer("bar", "桟", "z", 4, 90., 30.), boards()]) },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn octagon_boards_follow_the_outline() {
        let d = presets().remove(0).deck;
        let parts = d.build().unwrap();
        assert_eq!(parts.len(), 13);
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
    fn each_board_can_have_its_own_width() {
        let mut d = presets().remove(0).deck;
        d.layers[0].count = 5;
        d.layers[0].widths = vec![200., 100., 300., 100., 200.];
        let parts = d.build().unwrap();
        let boards: Vec<&Part> = parts.iter().filter(|p| p.name == "板").collect();
        assert_eq!(boards.iter().map(|p| p.params["width"]).collect::<Vec<_>>(), d.layers[0].widths);
        // すき間は (1100 − 900) ÷ 4 = 50 でそろい、両端は外形ちょうど
        for w in boards.windows(2) {
            let gap = (w[1].pos[2] - w[1].params["width"] / 2.) - (w[0].pos[2] + w[0].params["width"] / 2.);
            assert!((gap - 50.).abs() < 1e-6);
        }
        assert!((boards[0].pos[2] - 100. + 550.).abs() < 1e-6);
        for p in &boards {
            for v in shapes::part_mesh(p).unwrap().pos { assert!(v.x.abs() + v.z.abs() <= 780.01) }
        }
        d.layers[0].widths[2] = 900.;
        assert!(d.build().unwrap_err().message.contains("幅の合計"));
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
