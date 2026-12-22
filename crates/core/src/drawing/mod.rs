//! 図面：第三角法の 3 面＋立体図に、寸法と部品表を付けて 1 枚に並べる。
mod dims;
mod hlr;
mod layout;
mod sheet;

use crate::mesh::Mesh;
use crate::model::{Project, Res, UserError};
use crate::{shapes, wrap};
use serde::Deserialize;
pub use sheet::Drawing;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    /// "A4" | "A3"
    pub paper: String,
    pub show_wrap: bool,
    pub hidden_lines: bool,
    /// 立体図で中身を見せる
    #[serde(default)]
    pub reveal: bool,
    pub date: String,
}

/// 図面に描く 1 つの立体
pub struct Body {
    pub name: String,
    pub size: String,
    /// 同じものをまとめるための印
    pub key: String,
    pub mesh: Mesh,
    /// 立体図だけで使う、中身を見せた紙
    pub opened: Option<wrap::Paper>,
    /// 部品番号ごとの部品。包紙は None。
    pub part: Option<usize>,
}

fn contour_size(m: &Mesh) -> String {
    let (lo, hi) = m.bounds();
    let s = hi - lo;
    use crate::model::fmt_mm as f;
    format!("{}×{}×{}", f(s.x), f(s.z), f(s.y))
}

pub fn make(project: &Project, opt: &Options) -> Res<Drawing> {
    let mut bodies = vec![];
    for (i, p) in project.parts.iter().enumerate().filter(|(_, p)| !p.hidden) {
        let (s, params) = shapes::resolve(&p.kind, &p.params, &p.contours)?;
        let size = if p.contours.is_empty() { s.size_text(&params) } else { contour_size(&s.mesh(&params, &p.contours)) };
        bodies.push(Body {
            key: format!("{}|{}|{}", p.kind, p.name, size),
            name: p.name.clone(),
            size,
            mesh: shapes::part_mesh(p)?,
            opened: None,
            part: Some(i),
        });
    }
    if bodies.is_empty() {
        return Err(UserError::new("図面にする部品がありません。先に部品を置いてください"));
    }
    let mut papers = vec![];
    if opt.show_wrap {
        let visible: Vec<_> = project.parts.iter().filter(|p| !p.hidden).cloned().collect();
        for w in project.wraps.iter().filter(|w| !w.hidden) {
            // 中身がすべて非表示の包紙は描かない
            if !wrap::has_contents(&visible, &project.wraps, w) {
                continue;
            }
            let r = wrap::wrap(&visible, &project.wraps, w)?;
            // 小分けの包紙は、同じ寸法のものを 1 行にまとめる
            let sizes: Vec<String> = r.info.sheets.iter().map(|s| format!("{:.1}x{:.1}", s.length, s.width)).collect();
            let key = format!("{}|{}", w.set.as_ref().unwrap_or(&w.id), sizes.join(","));
            let opened = (opt.reveal && w.reveal.mode != "none" && !r.info.reveal_blocked).then_some(r.paper);
            bodies.push(Body { key: key.clone(), name: w.name.clone(), size: String::new(), mesh: r.plain, opened, part: None });
            papers.push((key, r.info));
        }
    }
    Ok(layout::compose(project, opt, &bodies, &papers))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::samples;

    fn opt(show_wrap: bool, paper: &str) -> Options {
        Options { paper: paper.into(), show_wrap, reveal: true, hidden_lines: true, date: "2026-01-01".into() }
    }

    #[test]
    fn all_samples_fit_on_paper() {
        for s in samples::list() {
            for paper in ["A4", "A3"] {
                let d = make(&samples::build(s.id).unwrap(), &opt(true, paper)).unwrap();
                for (x, y) in d.points() {
                    assert!(x >= 0. && y >= 0. && x <= d.width && y <= d.height, "{} {paper}: ({x},{y})", s.id);
                }
            }
        }
    }

    #[test]
    fn texts_do_not_overlap() {
        for s in samples::list() {
            for paper in ["A4", "A3"] {
                let b = make(&samples::build(s.id).unwrap(), &opt(true, paper)).unwrap().text_boxes();
                for (i, p) in b.iter().enumerate() {
                    for q in &b[i + 1..] {
                        let hit = p.1[0] < q.1[2] - 0.2 && q.1[0] < p.1[2] - 0.2 && p.1[1] < q.1[3] - 0.2 && q.1[1] < p.1[3] - 0.2;
                        assert!(!hit, "{} {paper}: 「{}」と「{}」が重なる", s.id, p.0, q.0);
                    }
                }
            }
        }
    }

    #[test]
    fn coil_drawing_has_key_dimensions() {
        let d = make(&samples::build("coil-pack").unwrap(), &opt(false, "A3")).unwrap();
        let t = d.texts();
        for want in ["744", "600", "144", "1100", "外径 φ1000", "内径 φ508"] {
            assert!(t.iter().any(|x| x == want), "{want} がない: {t:?}");
        }
    }

    #[test]
    fn empty_project_explains_itself() {
        let mut p = samples::build("shapes").unwrap();
        p.parts.clear();
        assert!(make(&p, &opt(true, "A4")).is_err());
    }
}
