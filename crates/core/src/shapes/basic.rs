//! 基本の形：円筒・円柱・直方体・角柱・円すい・球。
use super::{count, get, mm, ParamDef, Round, Shape};
use crate::mesh::{circle, cuboid, extrude, revolve, z_to_y, Mesh};
use crate::model::{fmt_mm, Contours, Params, Res, UserError};
use glam::DVec3;

pub struct Tube;
impl Shape for Tube {
    fn kind(&self) -> &'static str { "tube" }
    fn label(&self) -> &'static str { "円筒・コイル" }
    fn icon(&self) -> &'static str { "fa-ring" }
    fn params(&self) -> Vec<ParamDef> {
        vec![mm("outer", "外径", 1000.), mm("inner", "内径（穴）", 508.), mm("height", "幅（長さ）", 600.)]
    }
    fn check(&self, p: &Params, _: &Contours) -> Res<()> {
        if get(p, "inner") >= get(p, "outer") {
            return Err(UserError::at("inner", format!("内径は外径（{}）より小さくしてください", fmt_mm(get(p, "outer")))));
        }
        Ok(())
    }
    fn mesh(&self, p: &Params, _: &Contours) -> Mesh {
        let (o, i, h) = (get(p, "outer") / 2., get(p, "inner") / 2., get(p, "height") / 2.);
        revolve(&[(i, -h), (o, -h), (o, h), (i, h)])
    }
    fn size_text(&self, p: &Params) -> String {
        format!("外径{} 内径{} 幅{}", fmt_mm(get(p, "outer")), fmt_mm(get(p, "inner")), fmt_mm(get(p, "height")))
    }
    fn round(&self, p: &Params) -> Option<Round> {
        Some(Round { outer: get(p, "outer"), inner: get(p, "inner") })
    }
    fn rings(&self, p: &Params, _: &Contours) -> Vec<(f64, f64)> {
        let (r, h) = (get(p, "outer") / 2., get(p, "height") / 2.);
        vec![(r, -h), (r, h)]
    }
}

pub struct Cylinder;
impl Shape for Cylinder {
    fn kind(&self) -> &'static str { "cylinder" }
    fn label(&self) -> &'static str { "円柱" }
    fn icon(&self) -> &'static str { "fa-database" }
    fn params(&self) -> Vec<ParamDef> {
        vec![mm("outer", "直径", 300.), mm("height", "高さ（長さ）", 400.)]
    }
    fn mesh(&self, p: &Params, _: &Contours) -> Mesh {
        let (o, h) = (get(p, "outer") / 2., get(p, "height") / 2.);
        revolve(&[(0., -h), (o, -h), (o, h), (0., h)])
    }
    fn size_text(&self, p: &Params) -> String {
        format!("直径{} 高さ{}", fmt_mm(get(p, "outer")), fmt_mm(get(p, "height")))
    }
    fn round(&self, p: &Params) -> Option<Round> {
        Some(Round { outer: get(p, "outer"), inner: 0. })
    }
    fn rings(&self, p: &Params, _: &Contours) -> Vec<(f64, f64)> {
        let (r, h) = (get(p, "outer") / 2., get(p, "height") / 2.);
        vec![(r, -h), (r, h)]
    }
}

pub struct Cuboid;
impl Shape for Cuboid {
    fn kind(&self) -> &'static str { "box" }
    fn label(&self) -> &'static str { "直方体" }
    fn icon(&self) -> &'static str { "fa-cube" }
    fn params(&self) -> Vec<ParamDef> {
        vec![mm("width", "幅（左右）", 400.), mm("depth", "奥行（前後）", 300.), mm("height", "高さ", 300.)]
    }
    fn mesh(&self, p: &Params, _: &Contours) -> Mesh {
        cuboid(DVec3::ZERO, DVec3::new(get(p, "width"), get(p, "height"), get(p, "depth")))
    }
    fn size_text(&self, p: &Params) -> String {
        format!("{}×{}×{}", fmt_mm(get(p, "width")), fmt_mm(get(p, "depth")), fmt_mm(get(p, "height")))
    }
}

pub struct Prism;
impl Shape for Prism {
    fn kind(&self) -> &'static str { "prism" }
    fn label(&self) -> &'static str { "角柱" }
    fn icon(&self) -> &'static str { "fa-gem" }
    fn params(&self) -> Vec<ParamDef> {
        vec![
            count("sides", "角の数", "角", 6., 3., 24.),
            ParamDef { hint: "向かい合う角から角まで", ..mm("outer", "太さ（角〜角）", 300.) },
            mm("height", "高さ（長さ）", 400.),
        ]
    }
    fn mesh(&self, p: &Params, _: &Contours) -> Mesh {
        let h = get(p, "height") / 2.;
        let n = get(p, "sides") as usize;
        let ring = circle(get(p, "outer") / 2., n);
        // 角が奇数だと外形の中心がずれるので、外形の中心を原点に合わせる
        let m = extrude(&[ring], -h, h).map(z_to_y);
        let (lo, hi) = m.bounds();
        m.map(|v| v - (lo + hi) / 2.)
    }
    fn size_text(&self, p: &Params) -> String {
        format!("{}角 太さ{} 高さ{}", get(p, "sides"), fmt_mm(get(p, "outer")), fmt_mm(get(p, "height")))
    }
}

pub struct Cone;
impl Shape for Cone {
    fn kind(&self) -> &'static str { "cone" }
    fn label(&self) -> &'static str { "円すい・円すい台" }
    fn icon(&self) -> &'static str { "fa-filter" }
    fn params(&self) -> Vec<ParamDef> {
        vec![
            mm("bottom", "下の直径", 300.),
            ParamDef { min: 0., hint: "0 にすると先がとがる", ..mm("top", "上の直径", 150.) },
            mm("height", "高さ", 300.),
        ]
    }
    fn mesh(&self, p: &Params, _: &Contours) -> Mesh {
        let (b, t, h) = (get(p, "bottom") / 2., get(p, "top") / 2., get(p, "height") / 2.);
        let mut prof = vec![(0., -h), (b, -h), (t, h)];
        if t > 1e-9 {
            prof.push((0., h));
        }
        revolve(&prof)
    }
    fn size_text(&self, p: &Params) -> String {
        format!("下径{} 上径{} 高さ{}", fmt_mm(get(p, "bottom")), fmt_mm(get(p, "top")), fmt_mm(get(p, "height")))
    }
    fn round(&self, p: &Params) -> Option<Round> {
        let (b, t) = (get(p, "bottom"), get(p, "top"));
        Some(Round { outer: b.max(t), inner: 0. })
    }
    fn rings(&self, p: &Params, _: &Contours) -> Vec<(f64, f64)> {
        let h = get(p, "height") / 2.;
        vec![(get(p, "bottom") / 2., -h), (get(p, "top") / 2., h)]
    }
}

pub struct Sphere;
impl Sphere {
    fn profile(p: &Params) -> Vec<(f64, f64)> {
        let (r, n) = (get(p, "outer") / 2., 32);
        (0..=n)
            .map(|i| {
                let a = std::f64::consts::PI * (i as f64 / n as f64 - 0.5);
                (if i == 0 || i == n { 0. } else { r * a.cos() }, r * a.sin())
            })
            .collect()
    }
}
impl Shape for Sphere {
    fn kind(&self) -> &'static str { "sphere" }
    fn label(&self) -> &'static str { "球" }
    fn icon(&self) -> &'static str { "fa-globe" }
    fn params(&self) -> Vec<ParamDef> {
        vec![mm("outer", "直径", 300.)]
    }
    fn mesh(&self, p: &Params, _: &Contours) -> Mesh {
        revolve(&Self::profile(p))
    }
    fn size_text(&self, p: &Params) -> String {
        format!("直径{}", fmt_mm(get(p, "outer")))
    }
    fn round(&self, p: &Params) -> Option<Round> {
        Some(Round { outer: get(p, "outer"), inner: 0. })
    }
    fn rings(&self, p: &Params, _: &Contours) -> Vec<(f64, f64)> {
        Self::profile(p)
    }
}
