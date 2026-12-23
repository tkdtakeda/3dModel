//! 写真・図面をなぞって作る形。輪郭は `contours` に入る。
use super::{get, mm, ParamDef, Shape};
use crate::mesh::{contours_to_rings, extrude, revolve, Mesh};
use crate::model::{fmt_mm, Contours, Params, Res, UserError};
use crate::outline;

fn centered(m: Mesh) -> Mesh {
    let (lo, hi) = m.bounds();
    m.map(|v| v - (lo + hi) / 2.)
}

/// 輪郭に厚みを付けた形（板・型材など）
pub struct Plate;
impl Shape for Plate {
    fn kind(&self) -> &'static str { "plate" }
    fn label(&self) -> &'static str { "なぞった形（厚み）" }
    fn icon(&self) -> &'static str { "fa-draw-polygon" }
    fn params(&self) -> Vec<ParamDef> {
        vec![mm("thickness", "厚み（奥行）", 50.)]
    }
    fn check(&self, _: &Params, c: &Contours) -> Res<()> {
        outline::check(c)
    }
    fn mesh(&self, p: &Params, c: &Contours) -> Mesh {
        let h = get(p, "thickness") / 2.;
        centered(extrude(&contours_to_rings(c), -h, h))
    }
    fn size_text(&self, p: &Params) -> String {
        format!("厚み{}", fmt_mm(get(p, "thickness")))
    }
}

/// 左右対称の輪郭を中心線まわりに回した形（びん・つぼ・ローラーなど）
pub struct Turned;
impl Shape for Turned {
    fn kind(&self) -> &'static str { "turned" }
    fn label(&self) -> &'static str { "なぞった形（丸もの）" }
    fn icon(&self) -> &'static str { "fa-wine-bottle" }
    fn params(&self) -> Vec<ParamDef> {
        vec![]
    }
    fn check(&self, _: &Params, c: &Contours) -> Res<()> {
        outline::check(c)?;
        if outline::right_half(&c[0]).len() < 3 {
            return Err(UserError::new("左右に広がりのある輪郭をなぞってください"));
        }
        Ok(())
    }
    fn mesh(&self, _: &Params, c: &Contours) -> Mesh {
        centered(revolve(&outline::right_half(&c[0])))
    }
    fn size_text(&self, _: &Params) -> String {
        "丸もの".into()
    }
}
