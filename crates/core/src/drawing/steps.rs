//! 作業手順書。手順ごとに、その時点の 3D 画像・作業の文・使う資材を並べる。
use super::sheet::{ellipsis, wrap_text, Drawing, Item};
use super::tables::{list_pages, note, title_block, MARGIN};
use super::{paper, Options};
use crate::bom::Bom;
use crate::guide::StepView;
use crate::model::Project;

const PAD: f64 = 2.5;
const TITLE: f64 = 3.4;
const SMALL: f64 = 2.5;

/// 絵の下に書くこと：注意点（太字）と使う資材
fn foot(s: &StepView, w: f64) -> Vec<(String, bool)> {
    let mut out = vec![];
    if !s.note.trim().is_empty() {
        let lines = wrap_text(&s.note, SMALL, w - PAD * 2. - 4., 2);
        out.extend(lines.into_iter().enumerate().map(|(i, l)| (format!("{} {l}", if i == 0 { "※" } else { "　" }), true)));
    }
    let room = if s.uses.len() > 4 { 3 } else { 4 };
    out.extend(s.uses.iter().take(room).map(|u| (format!("・{u}"), false)));
    if s.uses.len() > room {
        out.push((format!("・ほか {} 種類", s.uses.len() - room), false));
    }
    out
}

fn cell(d: &mut Drawing, no: usize, s: &StepView, foot_lines: usize, [x, y, w, h]: [f64; 4]) {
    d.rect("thin", x, y, w, h);
    d.items.push(Item::Circle { x: x + PAD + 3.2, y: y + PAD + 3.2, r: 3.2, c: "frame" });
    d.bold(x + PAD + 3.2, y + PAD + 4.5, no.to_string(), 3.8, "middle");
    let left = x + PAD + 8.5;
    for (i, l) in wrap_text(s.title(), TITLE, x + w - PAD - left, 2).into_iter().enumerate() {
        d.bold(left, y + PAD + 3.2 + i as f64 * 4.4, l, TITLE, "start");
    }
    let foot = foot(s, w);
    let top = y + h - PAD - foot_lines as f64 * 3.6;
    for (i, (t, strong)) in foot.into_iter().enumerate() {
        let (ty, t) = (top + 2.6 + i as f64 * 3.6, ellipsis(&t, SMALL, w - PAD * 2.));
        if strong { d.bold(x + PAD, ty, t, SMALL, "start") } else { d.text(x + PAD, ty, t, SMALL, "start") }
    }
    let from = y + PAD + 10.;
    d.items.push(Item::Image { x: x + 0.5, y: from, w: w - 1., h: top - from - 1., step: Some(s.id.clone()) });
}

pub fn compose(project: &Project, opt: &Options, steps: &[StepView], bom: Option<&Bom>) -> Vec<Drawing> {
    let (width, high, title_w) = paper(opt);
    let (cols, rows) = if opt.paper == "A3" { (4, 3) } else { (3, 2) };
    let (w, bottom) = (width - MARGIN * 2., high - MARGIN);
    // 表題欄の上端（尺度の欄がない形）
    let floor = bottom - 23.;
    let (cw, ch) = (w / cols as f64, (floor - MARGIN) / rows as f64);
    // 絵の大きさをどの手順でもそろえ、違いだけが目に入るようにする
    let foot_lines = steps.iter().map(|s| foot(s, cw).len()).max().unwrap_or(0);
    let mut out = vec![];
    for (page, chunk) in steps.chunks(cols * rows).enumerate() {
        let mut d = Drawing::new(width, high);
        d.rect("frame", MARGIN, MARGIN, w, high - MARGIN * 2.);
        d.line("frame", MARGIN, floor, width - MARGIN, floor);
        for (i, s) in chunk.iter().enumerate() {
            cell(&mut d, page * cols * rows + i + 1, s, foot_lines, [MARGIN + (i % cols) as f64 * cw, MARGIN + (i / cols) as f64 * ch, cw, ch]);
        }
        title_block(&mut d, project, opt, None, width - MARGIN - title_w, bottom, title_w);
        d.bold(MARGIN + 3., floor + 6., "作業手順書", 4., "start");
        d.text(MARGIN + 30., floor + 6., "色の付いたものが、その手順で加えるものです。資材の数は 1 梱包分です。", SMALL, "start");
        note(&mut d, project, MARGIN + 3., floor + 7., w - title_w - 6.);
        out.push(d);
    }
    if let Some(b) = bom.filter(|b| !b.lines.is_empty()) {
        out.extend(list_pages(project, opt, b, |i| (i + 1).to_string()));
    }
    out
}
