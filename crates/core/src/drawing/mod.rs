//! 図面：第三角法の 3 面＋立体図に、寸法と部品表を付けて 1 枚に並べる。
mod dims;
mod hlr;
mod layout;
mod picture;
mod sheet;
mod steps;
mod tables;

use crate::mesh::Mesh;
use crate::model::{Project, Res, UserError};
use crate::{bom, finish, guide, shapes, wrap};
use serde::{Deserialize, Serialize};
pub use sheet::Drawing;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    /// "A4" | "A3"
    pub paper: String,
    pub show_wrap: bool,
    pub hidden_lines: bool,
    /// "drawing"（寸法の図面）| "picture"（3D 画像と一覧）| "steps"（作業手順書）
    #[serde(default)]
    pub style: String,
    /// 使用資材の一覧を載せる
    #[serde(default)]
    pub materials: bool,
    /// 立体図で中身を見せる
    #[serde(default)]
    pub reveal: bool,
    pub date: String,
}

/// 図面に描く 1 つの立体
pub struct Body {
    pub name: String,
    pub size: String,
    pub material: bool,
    /// 同じものをまとめるための印
    pub key: String,
    pub mesh: Mesh,
    /// 立体図だけで使う、中身を見せた紙
    pub opened: Option<wrap::Paper>,
    /// 個数に数えるか（1 つの物として数える台は、最初の材だけを数える）
    pub counted: bool,
    /// 部品番号ごとの部品。包紙は None。
    pub part: Option<usize>,
}

/// 用紙の幅・高さと、右の列の幅
pub fn paper(opt: &Options) -> (f64, f64, f64) {
    if opt.paper == "A3" { (420., 297., 118.) } else { (297., 210., 88.) }
}

#[derive(Debug, Serialize)]
pub struct Document {
    pub pages: Vec<Drawing>,
    pub warnings: Vec<String>,
}

pub fn make(project: &Project, opt: &Options) -> Res<Document> {
    if !project.parts.iter().any(|p| !p.hidden) {
        return Err(UserError::new("図面にする部品がありません。先に部品を置いてください"));
    }
    let bom = if opt.materials { Some(bom::list(project)?) } else { None };
    let mut pages = if opt.style == "picture" {
        picture::compose(project, opt, bom.as_ref())
    } else if opt.style == "steps" {
        steps::compose(project, opt, &guide::list(project)?, bom.as_ref())
    } else {
        let bodies = bodies(project, opt)?;
        layout::compose(project, opt, &bodies, &layout::Numbers::new(&bodies), bom.as_ref())
    };
    tables::page_numbers(&mut pages);
    let mut warnings: Vec<String> = pages.iter_mut().flat_map(|p| std::mem::take(&mut p.warnings)).collect();
    if let Some(b) = &bom { warnings.extend(b.warnings.iter().cloned()) }
    let hidden = project.parts.iter().filter(|p| p.hidden).count() + project.wraps.iter().filter(|w| w.hidden).count();
    if opt.style != "steps" && opt.style != "picture" && project.finishes.iter().any(|f| !f.hidden && f.kind == "cover") {
        warnings.push("透明なビニールは、中が隠れるため寸法図には描いていません。3D 画像と手順書には写ります".into());
    }
    if opt.style == "steps" && hidden > 0 {
        warnings.push(format!("隠しているもの {hidden} 個は手順に入りません。「一覧」で見えるようにすると入ります"));
    }
    Ok(Document { pages, warnings })
}

fn bodies(project: &Project, opt: &Options) -> Res<Vec<Body>> {
    let mut out = vec![];
    for (i, p) in project.parts.iter().enumerate().filter(|(_, p)| !p.hidden) {
        let deck = project.whole_deck(p);
        let size = deck.map_or_else(|| shapes::size_text(p), |d| Ok(d.size_text()))?;
        let material = deck.map_or_else(|| bom::part_key(p), |d| Ok(Some(bom::deck_key(d))))?;
        out.push(Body {
            material: material.is_some(),
            key: material.unwrap_or_else(|| format!("{}|{}|{}", p.kind, p.name, size)),
            counted: deck.is_none_or(|d| !out.iter().any(|b: &Body| b.key == bom::deck_key(d) && b.part.is_some_and(|j| project.parts[j].group == p.group))),
            name: deck.map_or(&p.name, |d| &d.name).clone(),
            size,
            mesh: shapes::part_mesh(p)?,
            opened: None,
            part: Some(i),
        });
    }
    if opt.show_wrap {
        let visible: Vec<_> = project.parts.iter().filter(|p| !p.hidden).cloned().collect();
        for w in project.wraps.iter().filter(|w| !w.hidden) {
            // 中身がすべて非表示の包紙は描かない
            if !wrap::has_contents(&visible, &project.wraps, w) {
                continue;
            }
            let r = wrap::wrap(&visible, &project.wraps, w)?;
            // 一覧の寸法は隠した部品も含めて計算するので、番号の印も同じ条件でそろえる
            let key = if visible.len() == project.parts.len() {
                bom::wrap_key(w, &r.info)
            } else {
                bom::wrap_key(w, &wrap::wrap(&project.parts, &project.wraps, w)?.info)
            };
            let opened = (opt.reveal && w.reveal.mode != "none" && !r.info.reveal_blocked).then_some(r.paper);
            let size = format!("紙の厚み {}", shapes::thin(w.thickness));
            out.push(Body { key, material: true, name: w.name.clone(), size, mesh: r.plain, opened, part: None, counted: true });
        }
    }
    // 透明なビニールは、線で描くと中が隠れるので図には描かず、一覧にだけ載せる
    let visible: Vec<_> = project.parts.iter().filter(|p| !p.hidden).cloned().collect();
    for f in project.finishes.iter().filter(|f| !f.hidden && f.kind != "cover") {
        if f.pick(&visible).is_empty() { continue }
        for p in finish::make(&visible, &project.wraps, f)?.pieces {
            out.push(Body { key: finish::key(f, &p), material: true, name: f.name.clone(), size: p.size, mesh: p.mesh, opened: None, part: None, counted: true });
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::samples;

    fn opt(show_wrap: bool, paper: &str) -> Options {
        Options { paper: paper.into(), show_wrap, style: String::new(), materials: true, reveal: true, hidden_lines: true, date: "2026-01-01".into() }
    }

    #[test]
    fn all_samples_fit_on_paper() {
        for s in samples::list() {
            for paper in ["A4", "A3"] {
                let doc = make(&samples::build(s.id).unwrap(), &opt(true, paper)).unwrap();
                let d = &doc.pages[0];
                assert_eq!(doc.pages.len(), 1, "{} {paper}：1 枚に収まる", s.id);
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
                let b = make(&samples::build(s.id).unwrap(), &opt(true, paper)).unwrap().pages[0].text_boxes();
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
        let t = d.pages[0].texts();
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

    #[test]
    fn long_lists_continue_on_more_pages_without_losing_lines() {
        let mut p = samples::build("coil-pack").unwrap();
        for i in 0..60 {
            p.extras.push(crate::model::Extra { id: i.to_string(), name: format!("資材{i:02}"), size: String::new(), count: i + 1, material: Default::default(), sample: false });
        }
        p.quantity = 3;
        for style in ["drawing", "picture"] {
            let doc = make(&p, &Options { style: style.into(), ..opt(true, "A4") }).unwrap();
            assert!(doc.pages.len() >= 3, "{style}: {}", doc.pages.len());
            for i in 0..60 {
                let name = format!("資材{i:02}");
                assert_eq!(doc.pages[1..].iter().flat_map(|d| d.texts()).filter(|t| *t == name).count(), 1, "{style} {name}");
            }
            for d in &doc.pages {
                assert!(d.points().iter().all(|(x, y)| *x >= 0. && *y >= 0. && *x <= d.width && *y <= d.height));
            }
        }
    }

    #[test]
    fn balloons_and_material_list_share_numbers() {
        let d = make(&samples::build("coil-side").unwrap(), &opt(true, "A3")).unwrap();
        let t = d.pages[0].texts();
        let no = |name: &str| t[t.iter().position(|x| x == name).unwrap_or_else(|| panic!("{name}: {t:?}")) - 1].clone();
        // 製品が先、資材が後
        assert_eq!((no("コイル（小）").as_str(), no("パレット").as_str(), no("まくら木").as_str()), ("1", "2", "3"));
        assert!(t.iter().any(|x| x.contains("外まわり")), "紙の種類が切れずに読める: {t:?}");
        assert!(t.iter().all(|x| !x.contains('…')), "{t:?}");
    }

    #[test]
    fn work_instructions_have_every_step_and_fit() {
        for info in samples::list() {
            for paper in ["A4", "A3"] {
                let p = samples::build(info.id).unwrap();
                let doc = make(&p, &Options { style: "steps".into(), ..opt(true, paper) }).unwrap();
                let pictures = doc.pages.iter().flat_map(|d| &d.items).filter(|i| matches!(i, sheet::Item::Image { h, step: Some(_), .. } if *h > 40.)).count();
                assert_eq!(pictures, guide::list(&p).unwrap().len(), "{} {paper}", info.id);
                for d in &doc.pages {
                    assert!(d.points().iter().all(|(x, y)| *x >= 10. && *y >= 10. && *x <= d.width - 9.9 && *y <= d.height - 5.), "{} {paper}", info.id);
                }
            }
        }
    }

    #[test]
    fn long_text_is_folded() {
        assert_eq!(sheet::wrap_text("あいうえお、かきく", 1., 5., 2), ["あいうえお、", "かきく"]);
        assert_eq!(sheet::wrap_text("あいうえおかきくけこさしすせそ", 1., 5., 2), ["あいうえお", "かきくけ…"]);
    }
}
