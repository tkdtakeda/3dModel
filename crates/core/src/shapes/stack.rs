//! 板の束。同じ板を重ねたものを 1 つの部品として扱い、枚数を持つ。
use super::{count, get, mm, ParamDef, Shape};
use crate::mesh::{cuboid, Mesh};
use crate::model::{fmt_mm, Contours, Params};
use glam::DVec3;

/// 板の境目の線はここまで。多いときは等間隔に間引く。
const MAX_SLABS: usize = 30;

pub struct Stack;

impl Shape for Stack {
    fn kind(&self) -> &'static str { "stack" }
    fn label(&self) -> &'static str { "板の束" }
    fn icon(&self) -> &'static str { "fa-layer-group" }
    fn params(&self) -> Vec<ParamDef> {
        vec![
            mm("width", "幅（左右）", 1000.),
            mm("depth", "奥行（前後）", 800.),
            ParamDef { min: 0.01, ..mm("thickness", "1 枚の厚み", 1.6) },
            count("count", "枚数", "枚", 60., 1., 5000.),
        ]
    }
    fn mesh(&self, p: &Params, c: &Contours) -> Mesh {
        self.mesh_at(p, c, 0.)
    }
    fn mesh_at(&self, p: &Params, _: &Contours, pitch: f64) -> Mesh {
        let (w, d, n) = (get(p, "width"), get(p, "depth"), get(p, "count"));
        let h = get(p, "thickness") * n;
        let fit = if pitch > 0. { (h / pitch) as usize } else { MAX_SLABS };
        let slabs = (n as usize).min(MAX_SLABS).min(fit).max(1);
        let one = h / slabs as f64;
        let mut m = Mesh::default();
        for i in 0..slabs {
            m.append(cuboid(DVec3::new(0., -h / 2. + one * (i as f64 + 0.5), 0.), DVec3::new(w, one, d)));
        }
        m
    }
    fn pieces(&self, p: &Params) -> (u32, String) {
        (get(p, "count") as u32, format!("{}×{}×{}", fmt_mm(get(p, "width")), fmt_mm(get(p, "depth")), super::thin(get(p, "thickness"))))
    }
    fn size_text(&self, p: &Params) -> String {
        format!("{}×{}×{} が {}枚", fmt_mm(get(p, "width")), fmt_mm(get(p, "depth")), super::thin(get(p, "thickness")), get(p, "count"))
    }
}
