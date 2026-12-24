//! 木取りの形：断面を長さ方向に押し出した枕木、端を斜めに切った板、蓋。
use super::{choice, get, mm, ParamDef, Round, Shape};
use crate::mesh::{circle, extrude, z_to_y, Mesh};
use crate::model::{fmt_mm, Contours, Params, Res, UserError};
use glam::DVec2;

fn list(vals: &[f64]) -> String {
    vals.iter().map(|v| fmt_mm(*v)).collect::<Vec<_>>().join("×")
}
fn values(p: &Params, keys: &[&str]) -> Vec<f64> {
    keys.iter().map(|k| get(p, k)).collect()
}
fn may_be_zero(d: ParamDef) -> ParamDef {
    ParamDef { min: 0., ..d }
}
/// 同じ位置に重なった角を 1 つにする
fn tidy(ring: Vec<DVec2>) -> Vec<DVec2> {
    let mut out: Vec<DVec2> = vec![];
    for p in ring {
        if out.last().is_none_or(|q| q.distance(p) > 1e-6) { out.push(p) }
    }
    while out.len() > 1 && out[0].distance(out[out.len() - 1]) <= 1e-6 { out.pop(); }
    out
}

/// 台形・三角の枕木。長さは前後方向。
pub struct Wedge;
impl Shape for Wedge {
    fn kind(&self) -> &'static str { "wedge" }
    fn label(&self) -> &'static str { "台形の枕木" }
    fn icon(&self) -> &'static str { "fa-play" }
    fn params(&self) -> Vec<ParamDef> {
        vec![
            choice("side", "斜めの面", &["右だけ", "左だけ", "両側"], 0),
            mm("bottom", "下の幅", 150.),
            ParamDef { hint: "0 にすると三角", ..may_be_zero(mm("top", "上の幅", 50.)) },
            mm("height", "高さ", 120.),
            mm("length", "長さ（前後）", 600.),
        ]
    }
    fn check(&self, p: &Params, _: &Contours) -> Res<()> {
        if get(p, "top") > get(p, "bottom") {
            return Err(UserError::at("top", format!("上の幅は下の幅（{}）以下にしてください", fmt_mm(get(p, "bottom")))));
        }
        Ok(())
    }
    fn mesh(&self, p: &Params, _: &Contours) -> Mesh {
        let [b, t, h, l] = [get(p, "bottom"), get(p, "top"), get(p, "height") / 2., get(p, "length") / 2.];
        let from = match get(p, "side") as u8 { 0 => -b / 2., 1 => b / 2. - t, _ => -t / 2. };
        let ring = vec![DVec2::new(-b / 2., -h), DVec2::new(b / 2., -h), DVec2::new(from + t, h), DVec2::new(from, h)];
        extrude(&[tidy(ring)], -l, l)
    }
    fn size_text(&self, p: &Params) -> String {
        format!("下{} 上{} 高さ{} 長さ{}", fmt_mm(get(p, "bottom")), fmt_mm(get(p, "top")), fmt_mm(get(p, "height")), fmt_mm(get(p, "length")))
    }
}

/// L 形の材。長さは前後方向。
pub struct Angle;
impl Shape for Angle {
    fn kind(&self) -> &'static str { "angle" }
    fn label(&self) -> &'static str { "L 形の材" }
    fn icon(&self) -> &'static str { "fa-ruler-combined" }
    fn params(&self) -> Vec<ParamDef> {
        vec![mm("width", "幅（左右）", 90.), mm("height", "高さ", 90.), mm("thickness", "厚み", 20.), mm("length", "長さ（前後）", 600.)]
    }
    fn check(&self, p: &Params, _: &Contours) -> Res<()> {
        if get(p, "thickness") >= get(p, "width").min(get(p, "height")) {
            return Err(UserError::at("thickness", "厚みは幅と高さより小さくしてください"));
        }
        Ok(())
    }
    fn mesh(&self, p: &Params, _: &Contours) -> Mesh {
        let [w, h, t, l] = [get(p, "width") / 2., get(p, "height") / 2., get(p, "thickness"), get(p, "length") / 2.];
        let ring = [(-w, -h), (w, -h), (w, -h + t), (-w + t, -h + t), (-w + t, h), (-w, h)];
        extrude(&[ring.map(|(x, y)| DVec2::new(x, y)).to_vec()], -l, l)
    }
    fn size_text(&self, p: &Params) -> String {
        format!("L{} 厚み{} 長さ{}", list(&values(p, &["width", "height"])), fmt_mm(get(p, "thickness")), fmt_mm(get(p, "length")))
    }
}

/// 両端の角を 45° に落とせる板・角材。長さは左右方向。
pub struct Board;
impl Shape for Board {
    fn kind(&self) -> &'static str { "board" }
    fn label(&self) -> &'static str { "板・角材" }
    fn icon(&self) -> &'static str { "fa-minus" }
    fn params(&self) -> Vec<ParamDef> {
        vec![
            mm("length", "長さ", 1000.), mm("width", "幅", 100.), mm("height", "厚み（高さ）", 20.),
            ParamDef { hint: "45° に切る長さ", ..may_be_zero(mm("cutFront", "手前の角を落とす", 0.)) },
            ParamDef { hint: "45° に切る長さ", ..may_be_zero(mm("cutBack", "奥の角を落とす", 0.)) },
        ]
    }
    fn check(&self, p: &Params, _: &Contours) -> Res<()> {
        let (f, b) = (get(p, "cutFront"), get(p, "cutBack"));
        if f + b > get(p, "width") + 1e-6 {
            return Err(UserError::at(if f > 0. { "cutFront" } else { "cutBack" }, "落とす角の合計は、幅以下にしてください"));
        }
        if f.max(b) * 2. >= get(p, "length") {
            return Err(UserError::at("length", "長さは、落とす角の 2 倍より長くしてください"));
        }
        Ok(())
    }
    fn mesh(&self, p: &Params, _: &Contours) -> Mesh {
        let [l, w, h] = [get(p, "length") / 2., get(p, "width") / 2., get(p, "height") / 2.];
        let (f, b) = (get(p, "cutFront"), get(p, "cutBack"));
        // 平面図の下側（y が負）が手前
        let right = [(l - f, -w), (l, -w + f), (l, w - b), (l - b, w)];
        let ring = right.iter().map(|&(x, y)| DVec2::new(x, y)).chain(right.iter().rev().map(|&(x, y)| DVec2::new(-x, y))).collect();
        extrude(&[tidy(ring)], -h, h).map(z_to_y)
    }
    fn size_text(&self, p: &Params) -> String {
        let cut = get(p, "cutFront").max(get(p, "cutBack"));
        list(&values(p, &["length", "width", "height"])) + &if cut > 0. { format!(" 端{}斜め", fmt_mm(cut)) } else { String::new() }
    }
}

/// 荷の上下に当てる蓋。ふちと、中央の穴を付けられる。
pub struct Lid;
impl Lid {
    fn ring(form: f64, w: f64, d: f64, corner: f64) -> Vec<DVec2> {
        let (x, y) = (w / 2., d / 2.);
        match form as u8 {
            0 => tidy([(x, -y), (x, y), (-x, y), (-x, -y)].map(|(a, b)| DVec2::new(a, b)).to_vec()),
            1 => tidy([(x - corner, -y), (x, corner - y), (x, y - corner), (x - corner, y), (corner - x, y), (-x, y - corner), (-x, corner - y), (corner - x, -y)].map(|(a, b)| DVec2::new(a, b)).to_vec()),
            _ => circle(0.5, crate::mesh::SEGS).into_iter().map(|p| DVec2::new(p.x * w, p.y * d)).collect(),
        }
    }
}
impl Shape for Lid {
    fn kind(&self) -> &'static str { "lid" }
    fn label(&self) -> &'static str { "蓋" }
    fn icon(&self) -> &'static str { "fa-box-archive" }
    fn params(&self) -> Vec<ParamDef> {
        vec![
            choice("form", "形", &["四角", "八角", "丸"], 0),
            mm("width", "幅（左右）", 1000.), mm("depth", "奥行（前後）", 1000.), mm("thickness", "厚み", 12.),
            ParamDef { hint: "八角のときだけ使う", ..may_be_zero(mm("corner", "落とす角", 290.)) },
            ParamDef { hint: "0 は穴なし", ..may_be_zero(mm("hole", "中央の穴の直径", 0.)) },
            ParamDef { hint: "0 はふちなし", ..may_be_zero(mm("rim", "ふちの高さ", 0.)) },
            choice("facing", "ふちの向き", &["下（上蓋）", "上（下蓋）"], 0),
        ]
    }
    fn check(&self, p: &Params, _: &Contours) -> Res<()> {
        let small = get(p, "width").min(get(p, "depth"));
        if get(p, "form") == 1. && get(p, "corner") * 2. >= small {
            return Err(UserError::at("corner", format!("落とす角は {} より小さくしてください", fmt_mm(small / 2.))));
        }
        if get(p, "hole") > small * 0.9 {
            return Err(UserError::at("hole", format!("穴は {} 以下にしてください", fmt_mm((small * 0.9).floor()))));
        }
        if get(p, "rim") > 0. && get(p, "thickness") * 4. > small {
            return Err(UserError::at("thickness", "ふちを付けるには厚すぎます"));
        }
        Ok(())
    }
    fn mesh(&self, p: &Params, _: &Contours) -> Mesh {
        let [w, d, t, rim, hole] = [get(p, "width"), get(p, "depth"), get(p, "thickness"), get(p, "rim"), get(p, "hole")];
        let (form, corner) = (get(p, "form"), get(p, "corner"));
        let h = (t + rim) / 2.;
        let outer = Self::ring(form, w, d, corner);
        let mut rings = vec![outer.clone()];
        if hole > 0. { rings.push(circle(hole / 2., crate::mesh::SEGS)) }
        let mut m = extrude(&rings, h - t, h);
        if rim > 0. {
            // 斜めの辺も同じ厚みになるよう、落とす角を縮める
            let inner = Self::ring(form, w - t * 2., d - t * 2., (corner - t * (2. - 2f64.sqrt())).max(0.));
            m.append(extrude(&[outer, inner], -h, h - t));
        }
        // 上下を返すときは、面の向きが裏返らないよう半回転させる
        let up = get(p, "facing") == 1.;
        m.map(z_to_y).map(|v| if up { glam::DVec3::new(v.x, -v.y, -v.z) } else { v })
    }
    fn size_text(&self, p: &Params) -> String {
        let form = ["", "八角 ", "丸 "][get(p, "form") as usize];
        let rim = get(p, "rim");
        format!("{form}{}{}", list(&values(p, &["width", "depth", "thickness"])), if rim > 0. { format!(" ふち{}", fmt_mm(rim)) } else { String::new() })
    }
    fn round(&self, _: &Params) -> Option<Round> { None }
}
