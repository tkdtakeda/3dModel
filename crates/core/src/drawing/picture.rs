//! 3D 画面の画像と、使用資材の一覧を並べた 1 枚。図面を見慣れない人への説明に使う。
use super::sheet::{Drawing, Item};
use super::tables::{fitting, height, list_pages, material_table, material_title, note, paper_total, table, title_block, MARGIN};
use super::{paper, Options};
use crate::bom::Bom;
use crate::model::Project;

pub fn compose(project: &Project, opt: &Options, bom: Option<&Bom>) -> Vec<Drawing> {
    let (width, high, col) = paper(opt);
    let mut d = Drawing::new(width, high);
    let cx = width - MARGIN - col;
    d.rect("frame", MARGIN, MARGIN, width - MARGIN * 2., high - MARGIN * 2.);
    d.line("frame", cx, MARGIN, cx, high - MARGIN);
    // 画像の中身は画面側が入れる
    d.items.push(Item::Image { x: MARGIN + 1., y: MARGIN + 1., w: cx - MARGIN - 2., h: high - MARGIN * 2. - 2., step: None });
    let bottom = title_block(&mut d, project, opt, None, cx, high - MARGIN, col);
    let (x, w, mut y) = (cx + 3., col - 6., MARGIN + 3.);
    let mut more = vec![];
    if let Some(b) = bom.filter(|b| !b.lines.is_empty()) {
        let number = |i: usize| (i + 1).to_string();
        let (cols, rows) = material_table(b, w, number);
        let room = bottom - y - 14.;
        if height(&rows) <= room {
            y = table(&mut d, x, y, w, &material_title(b), &cols, &rows);
            if b.paper_area_m2 > 0. {
                d.text(x + w, y + 4., paper_total(b), 2.7, "end");
                y += 5.;
            }
        } else {
            let n = fitting(&rows, room - 6.);
            y = table(&mut d, x, y, w, &material_title(b), &cols, &rows[..n]);
            d.text(x, y + 4.5, format!("ほか {} 種類。すべての一覧は次のページ", rows.len() - n), 2.7, "start");
            y += 6.;
            more = list_pages(project, opt, b, number);
        }
    }
    note(&mut d, project, x, y, w);
    let mut out = vec![d];
    out.extend(more);
    out
}
