//! パレット。上の板・桁・下の板を組み合わせた 1 つの部品として扱う。
use super::{count, get, mm, ParamDef, Shape};
use crate::mesh::{cuboid, Mesh};
use crate::model::{fmt_mm, Contours, Params, Res, UserError};
use glam::DVec3;

pub struct Pallet;

const STRINGERS: usize = 3;
const BOTTOM_BOARDS: usize = 3;
/// 板と板のすき間（板幅に対する比）
const GAP_RATIO: f64 = 0.35;

/// 全長 `total` に `n` 個を両端そろえで並べたときの中心位置
fn spread(total: f64, size: f64, n: usize) -> impl Iterator<Item = f64> {
    let step = if n > 1 { (total - size) / (n - 1) as f64 } else { 0. };
    (0..n).map(move |i| if n > 1 { -(total - size) / 2. + step * i as f64 } else { 0. })
}

impl Shape for Pallet {
    fn kind(&self) -> &'static str { "pallet" }
    fn label(&self) -> &'static str { "パレット" }
    fn icon(&self) -> &'static str { "fa-pallet" }
    fn params(&self) -> Vec<ParamDef> {
        vec![
            ParamDef { min: 100., ..mm("width", "幅（左右）", 1100.) },
            ParamDef { min: 100., ..mm("depth", "奥行（前後）", 1100.) },
            ParamDef { min: 20., ..mm("height", "高さ", 144.) },
            count("boards", "上の板の枚数", "枚", 7., 1., 30.),
            mm("board", "板の厚み", 22.),
        ]
    }
    fn check(&self, p: &Params, _: &Contours) -> Res<()> {
        if get(p, "board") * 2. >= get(p, "height") {
            return Err(UserError::at("board", "板の厚みは高さの半分より薄くしてください"));
        }
        Ok(())
    }
    fn mesh(&self, p: &Params, _: &Contours) -> Mesh {
        let (w, d, h, t) = (get(p, "width"), get(p, "depth"), get(p, "height"), get(p, "board"));
        let n = get(p, "boards") as usize;
        let mut m = Mesh::default();
        let bw = d / (n as f64 + (n as f64 - 1.) * GAP_RATIO);
        for z in spread(d, bw, n) {
            m.append(cuboid(DVec3::new(0., (h - t) / 2., z), DVec3::new(w, t, bw)));
        }
        let sw = (w * 0.08).min(90.);
        for x in spread(w, sw, STRINGERS) {
            m.append(cuboid(DVec3::new(x, 0., 0.), DVec3::new(sw, h - t * 2., d)));
        }
        let lw = (d * 0.1).min(120.);
        for z in spread(d, lw, BOTTOM_BOARDS) {
            m.append(cuboid(DVec3::new(0., -(h - t) / 2., z), DVec3::new(w, t, lw)));
        }
        m
    }
    fn size_text(&self, p: &Params) -> String {
        format!("{}×{}×{}", fmt_mm(get(p, "width")), fmt_mm(get(p, "depth")), fmt_mm(get(p, "height")))
    }
}
