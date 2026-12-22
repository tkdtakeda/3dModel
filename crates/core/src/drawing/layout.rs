//! 図・寸法・表を紙の上に配置する。
use super::dims::{breaks, callouts, measured, Callout};
use super::hlr::{Lines, Scene, View};
use super::sheet::{ellipsis, text_width, Drawing, Item};
use super::{Body, Options};
use crate::mesh::{bounds_of, Mesh};
use crate::model::{fmt_mm, Project};
use crate::shapes;
use crate::wrap::WrapInfo;
use glam::DVec3;

const MARGIN: f64 = 10.;
const TEXT: f64 = 3.;
/// 寸法線の段の間隔
const LEVEL: f64 = 7.;
/// 正面図と右側面図の間（高さの寸法 2 段が入る）
const GAP_X: f64 = 34.;
const PAD_LEFT: f64 = 12.;
const PAD_RIGHT: f64 = 10.;
const PAD_BOTTOM: f64 = 26.;
const CAPTION: f64 = 5.;
const ISO_MIN: f64 = 42.;
const LINE_PITCH: f64 = 0.9;
const SCALES: [f64; 18] = [5., 2., 1., 0.5, 0.4, 1. / 3., 0.25, 0.2, 0.1, 1. / 15., 0.05, 0.04, 1. / 30., 0.025, 0.02, 0.01, 0.005, 0.002];

fn scale_text(s: f64) -> String {
    if s >= 1. { format!("{} : 1", fmt_mm(s)) } else { format!("1 : {}", fmt_mm(1. / s)) }
}

/// 1 つの図の置き場所。図の座標（上が正）を紙の座標（下が正）へ移す。
struct Placed {
    view: View,
    lo: DVec3,
    hi: DVec3,
    s: f64,
    x: f64,
    /// 図の下端
    y: f64,
}

impl Placed {
    fn px(&self, x: f64) -> f64 {
        self.x + (x - self.lo.x) * self.s
    }
    fn py(&self, y: f64) -> f64 {
        self.y - (y - self.lo.y) * self.s
    }
    fn right(&self) -> f64 {
        self.px(self.hi.x)
    }
    fn top(&self) -> f64 {
        self.py(self.hi.y)
    }
}

fn view_bounds(meshes: &[&Mesh], v: View) -> (DVec3, DVec3) {
    bounds_of(&meshes.iter().flat_map(|m| m.pos.iter().map(|p| v.apply(*p))).collect::<Vec<_>>())
}

fn draw_lines(d: &mut Drawing, p: &Placed, l: &Lines, hidden: bool) {
    if hidden {
        for s in &l.hidden {
            d.line("hidden", p.px(s[0]), p.py(s[1]), p.px(s[2]), p.py(s[3]));
        }
    }
    for s in &l.visible {
        d.line("visible", p.px(s[0]), p.py(s[1]), p.px(s[2]), p.py(s[3]));
    }
}

/// 横の寸法線。`marks` は図の座標での区切り。戻り値は（全部書けたか, 線の下にも字を書いたか）。
fn dim_h(d: &mut Drawing, p: &Placed, marks: &[f64], y: f64) -> (bool, bool) {
    let (mut all, mut last_below) = (true, f64::NEG_INFINITY);
    for m in marks {
        d.line("dim", p.px(*m), p.y + 1., p.px(*m), y + 1.5);
    }
    for (i, w) in marks.windows(2).enumerate() {
        let (a, b, t) = (p.px(w[0]), p.px(w[1]), fmt_mm(w[1] - w[0]));
        let tw = text_width(&t, TEXT);
        if b - a >= tw + 1. {
            d.text((a + b) / 2., y - 0.8, t, TEXT, "middle");
        } else if i == 0 {
            d.line("dim", a - tw - 1., y, a, y);
            d.text(a - 0.8, y - 0.8, t, TEXT, "end");
        } else if i == marks.len() - 2 {
            d.line("dim", b, y, b + tw + 1., y);
            d.text(b + 0.8, y - 0.8, t, TEXT, "start");
        } else {
            // 狭いところは線の下へ。隣の字と重なるなら省く
            let mid = (a + b) / 2.;
            if mid - tw / 2. > last_below + 0.8 {
                d.text(mid, y + TEXT + 0.4, t, TEXT, "middle");
                last_below = mid + tw / 2.;
            } else {
                all = false;
            }
        }
        line_with_arrows(d, a, y, b, y);
    }
    (all, last_below.is_finite())
}

/// 縦の寸法線。数字は首を傾けずに読めるよう、横書きで線の右に置く。
fn dim_v(d: &mut Drawing, p: &Placed, marks: &[f64], x: f64) -> bool {
    let mut all = true;
    for m in marks {
        d.line("dim", p.right() + 1., p.py(*m), x + 1.5, p.py(*m));
    }
    let mut last = f64::INFINITY;
    for w in marks.windows(2) {
        let (a, b) = (p.py(w[0]), p.py(w[1]));
        let y = (a + b) / 2. + TEXT * 0.36;
        if last - y >= TEXT {
            d.text(x + 1., y, fmt_mm(w[1] - w[0]), TEXT, "start");
            last = y;
        } else {
            all = false;
        }
        line_with_arrows(d, x, a, x, b);
    }
    all
}

fn line_with_arrows(d: &mut Drawing, x1: f64, y1: f64, x2: f64, y2: f64) {
    d.line("dim", x1, y1, x2, y2);
    let (dx, dy) = (x2 - x1, y2 - y1);
    // 狭いところは矢じりが重なるので、外側から向ける
    let k = if dx.hypot(dy) > 5.5 { 1. } else { -1. };
    d.arrow(x2, y2, dx * k, dy * k);
    d.arrow(x1, y1, -dx * k, -dy * k);
}

fn callout_height(n: usize) -> f64 {
    if n == 0 { 0. } else { n as f64 * (TEXT + 1.4) + 3. }
}

fn draw_callouts(d: &mut Drawing, p: &Placed, list: &[Callout]) {
    let h = callout_height(list.len());
    for (i, c) in list.iter().enumerate() {
        let y = p.top() - h + TEXT + i as f64 * (TEXT + 1.4);
        let (cx, cy, r) = (p.px(c.center.0), p.py(c.center.1), c.radius * p.s);
        // 引き出し線どうしが重ならないよう、角度を順に変える
        let a = (62. - 14. * i as f64).to_radians();
        let (tx, ty) = (cx + r * a.cos(), cy - r * a.sin());
        let w = text_width(&c.text, TEXT);
        let x = p.x;
        d.text(x, y, c.text.clone(), TEXT, "start");
        d.line("dim", x, y + 0.7, x + w + 1., y + 0.7);
        d.line("dim", x + w + 1., y + 0.7, tx, ty);
        d.arrow(tx, ty, tx - (x + w + 1.), ty - (y + 0.7));
        let k = r + 2.;
        if i == 0 || list[i - 1].center != c.center {
            d.line("center", cx - k, cy, cx + k, cy);
            d.line("center", cx, cy - k, cx, cy + k);
        }
    }
}

fn draw_measures(d: &mut Drawing, p: &Placed, list: &[(usize, [f64; 4], String)], done: &mut Vec<usize>) {
    for (i, s, text) in list {
        if done.contains(i) {
            continue;
        }
        done.push(*i);
        let (x1, y1, x2, y2) = (p.px(s[0]), p.py(s[1]), p.px(s[2]), p.py(s[3]));
        line_with_arrows(d, x1, y1, x2, y2);
        let mut deg = (y2 - y1).atan2(x2 - x1).to_degrees();
        if deg > 90. { deg -= 180. }
        if deg <= -90. { deg += 180. }
        let n = deg.to_radians();
        d.turned_text((x1 + x2) / 2. + n.sin(), (y1 + y2) / 2. - n.cos(), text.clone(), TEXT, deg);
    }
}

struct Row {
    no: String,
    name: String,
    size: String,
    qty: String,
}

/// 同じ部品をまとめて番号を振る。戻り値は（表の行, 立体ごとの行番号）。
fn numbering(bodies: &[Body]) -> (Vec<Row>, Vec<usize>) {
    let mut keys: Vec<&str> = vec![];
    let mut qty: Vec<usize> = vec![];
    let of: Vec<usize> = bodies
        .iter()
        .map(|b| {
            let i = keys.iter().position(|k| *k == b.key).unwrap_or_else(|| {
                keys.push(&b.key);
                qty.push(0);
                keys.len() - 1
            });
            qty[i] += 1;
            i
        })
        .collect();
    let rows = (0..keys.len())
        .map(|i| {
            let b = &bodies[of.iter().position(|o| *o == i).unwrap_or(0)];
            let size = if b.part.is_some() { b.size.clone() } else { "下の「包紙」の表".into() };
            Row { no: (i + 1).to_string(), name: b.name.clone(), size, qty: qty[i].to_string() }
        })
        .collect();
    (rows, of)
}

fn table(d: &mut Drawing, x: f64, y: f64, w: f64, title: &str, heads: [&str; 4], rows: &[Row], max: usize) -> f64 {
    let (row, size) = (5.6, 2.7);
    let cols = [w * 0.09, w * 0.33, w * 0.47, w * 0.11];
    d.bold(x, y + 3.4, title, 3.2, "start");
    let mut cy = y + 5.;
    let shown = if rows.len() > max { max - 1 } else { rows.len() };
    let mut line = |d: &mut Drawing, cells: [&str; 4], bold: bool| {
        d.rect("thin", x, cy, w, row);
        let mut cx = x;
        for (i, c) in cells.iter().enumerate() {
            if i > 0 {
                d.line("thin", cx, cy, cx, cy + row);
            }
            let s = ellipsis(c, size, cols[i] - 1.6);
            let (tx, anchor) = if i == 0 || i == 3 { (cx + cols[i] / 2., "middle") } else { (cx + 1., "start") };
            if bold { d.bold(tx, cy + 3.9, s, size, anchor) } else { d.text(tx, cy + 3.9, s, size, anchor) }
            cx += cols[i];
        }
        cy += row;
    };
    line(d, heads, true);
    for r in &rows[..shown] {
        line(d, [&r.no, &r.name, &r.size, &r.qty], false);
    }
    if shown < rows.len() {
        let more = format!("ほか {} 種類", rows.len() - shown);
        line(d, ["", &more, "", ""], false);
        d.warnings.push(format!("{title}に入りきらない行があります（{more}）。A3 にすると多く入ります"));
    }
    cy
}

fn projection_mark(d: &mut Drawing, x: f64, y: f64) {
    // 第三角法の記号：左に円、右に円すい台
    d.items.push(Item::Circle { x: x + 2.2, y, r: 2., c: "thin" });
    d.items.push(Item::Circle { x: x + 2.2, y, r: 1., c: "thin" });
    let l = x + 6.;
    d.line("thin", l, y - 1., l, y + 1.);
    d.line("thin", l + 4.5, y - 2., l + 4.5, y + 2.);
    d.line("thin", l, y - 1., l + 4.5, y - 2.);
    d.line("thin", l, y + 1., l + 4.5, y + 2.);
}

fn title_block(d: &mut Drawing, project: &Project, opt: &Options, x: f64, bottom: f64, w: f64) -> f64 {
    let (row, label) = (7., 2.2);
    let y = bottom - row * 4. - 2.;
    let half = w / 2.;
    d.rect("frame", x, y, w, bottom - y);
    let cell = |d: &mut Drawing, cx: f64, cy: f64, cw: f64, head: &str, value: &str, size: f64| {
        d.text(cx + 1., cy + 2.6, head, label, "start");
        let v = ellipsis(value, size, cw - 12.);
        d.bold(cx + 11., cy + 4.9, v, size, "start");
    };
    cell(d, x, y + 0.5, w, "品名", &project.name, 4.);
    let mut cy = y + row + 2.;
    let m = &project.meta;
    let scale = d.scale_text.clone();
    for (a, b) in [(("図番", m.drawing_no.as_str()), ("尺度", scale.as_str())), (("作成", m.author.as_str()), ("日付", opt.date.as_str()))] {
        d.line("thin", x, cy, x + w, cy);
        d.line("thin", x + half, cy, x + half, cy + row);
        cell(d, x, cy, half, a.0, a.1, 3.);
        cell(d, x + half, cy, half, b.0, b.1, 3.);
        cy += row;
    }
    d.line("thin", x, cy, x + w, cy);
    d.line("thin", x + half, cy, x + half, cy + row);
    cell(d, x, cy, half, "単位", "mm", 3.);
    d.text(x + half + 1., cy + 2.6, "投影法", label, "start");
    projection_mark(d, x + half + 11., cy + 3.5);
    d.text(x + half + 23., cy + 4.5, "第三角法", 2.4, "start");
    y
}

/// 立体図に部品番号の丸を付ける
fn balloons(d: &mut Drawing, p: &Placed, scene: &Scene, of: &[usize], area: (f64, f64)) {
    let r = 2.6;
    let mut seen: Vec<usize> = vec![];
    let mut spots = vec![];
    for (body, no) in of.iter().enumerate() {
        if seen.contains(no) {
            continue;
        }
        if let Some((x, y)) = scene.visible_spot(body) {
            seen.push(*no);
            spots.push((p.px(x), p.py(y), *no));
        }
    }
    let mid = (p.x + p.right()) / 2.;
    spots.sort_by(|a, b| a.0.total_cmp(&b.0));
    let left_n = spots.iter().filter(|s| s.0 < mid).count().clamp(spots.len() / 2, spots.len().div_ceil(2));
    let right = spots.split_off(left_n);
    for (mut side, bx) in [(spots, p.x - 5.), (right, p.right() + 5.)] {
        side.sort_by(|a, b| a.1.total_cmp(&b.1));
        let n = side.len() as f64;
        let mut at = f64::NEG_INFINITY;
        for (i, (x, y, no)) in side.into_iter().enumerate() {
            // 後ろに残る丸の分を空けて、上から順に重ならない位置へ
            let room = area.1 - r - (n - 1. - i as f64) * 6.5;
            let by = y.max(at + 6.5).min(room).max(area.0 + r);
            at = by;
            let (dx, dy) = (x - bx, y - by);
            let l = dx.hypot(dy).max(1e-6);
            d.line("dim", bx + dx / l * r, by + dy / l * r, x, y);
            d.items.push(Item::Circle { x, y, r: 0.45, c: "dot" });
            d.items.push(Item::Circle { x: bx, y: by, r, c: "thin" });
            d.text(bx, by + 1.05, (no + 1).to_string(), TEXT, "middle");
        }
    }
}

pub fn compose(project: &Project, opt: &Options, bodies: &[Body], papers: &[(String, WrapInfo)]) -> Drawing {
    let (width, height, col) = if opt.paper == "A3" { (420., 297., 118.) } else { (297., 210., 88.) };
    let mut d = Drawing { width, height, scale_text: String::new(), items: vec![], warnings: vec![] };
    let meshes: Vec<&Mesh> = bodies.iter().map(|b| &b.mesh).collect();

    // ── 尺度を決める ──
    let (front, top, side) = (View::front(), View::top(), View::right_side());
    let (fb, tb, sb) = (view_bounds(&meshes, front), view_bounds(&meshes, top), view_bounds(&meshes, side));
    let (w, h, depth) = (fb.1.x - fb.0.x, fb.1.y - fb.0.y, sb.1.x - sb.0.x);
    let calls = [front, top, side].map(|v| callouts(project, bodies, v));
    let above = |i: usize| callout_height(calls[i].len()) + CAPTION + 1.;
    let gap_y = above(0).max(above(2)) + 4.;
    let (area_w, area_h) = (width - MARGIN * 2. - col - 3., height - MARGIN * 2.);
    let need = |s: f64| {
        (PAD_LEFT + w * s + GAP_X + (depth * s).max(ISO_MIN) + PAD_RIGHT, above(1) + 3. + (depth * s).max(ISO_MIN) + gap_y + h * s + PAD_BOTTOM)
    };
    let s = SCALES.into_iter().find(|s| { let n = need(*s); n.0 <= area_w && n.1 <= area_h }).unwrap_or_else(|| {
        // 用意した尺度に収まらない巨大なものは、入る大きさまで縮める
        let mut s = SCALES[SCALES.len() - 1];
        while s > 1e-9 && (need(s).0 > area_w || need(s).1 > area_h) { s *= 0.5 }
        s
    });
    d.scale_text = scale_text(s);

    // ── 図の位置 ──（正面図の上に平面図、右に右側面図）
    let spare_x = (area_w - need(s).0) * 0.35;
    let spare_y = (area_h - need(s).1) * 0.5;
    let x0 = MARGIN + PAD_LEFT + spare_x;
    let y_front = height - MARGIN - PAD_BOTTOM - spare_y;
    let place = |view, b: (DVec3, DVec3), x, y| Placed { view, lo: b.0, hi: b.1, s, x, y };
    let pf = place(front, fb, x0, y_front);
    let ps = place(side, sb, pf.right() + GAP_X, y_front);
    let pt = place(top, tb, x0, pf.top() - gap_y);

    d.rect("frame", MARGIN, MARGIN, width - MARGIN * 2., height - MARGIN * 2.);
    // 重ねた板の線は、紙の上で読める間隔まで間引く
    let detail = |scale: f64, opened: bool| -> Vec<Mesh> {
        bodies
            .iter()
            .map(|b| match (b.part, &b.opened) {
                (Some(i), _) => shapes::part_mesh_at(&project.parts[i], LINE_PITCH / scale).unwrap_or_else(|_| b.mesh.clone()),
                (None, Some(p)) if opened => p.solid.clone(),
                _ => b.mesh.clone(),
            })
            .collect()
    };
    let flat = detail(s, false);
    let flat: Vec<&Mesh> = flat.iter().collect();
    let mut done = vec![];
    for (i, (p, name)) in [(&pf, "正面図"), (&pt, "平面図（上から）"), (&ps, "右側面図")].into_iter().enumerate() {
        let lines = Scene::new(&flat, p.view).lines();
        draw_lines(&mut d, p, &lines, opt.hidden_lines);
        draw_callouts(&mut d, p, &calls[i]);
        draw_measures(&mut d, p, &measured(project, p.view), &mut done);
        d.text(p.x, p.top() - above(i) + CAPTION - 1., name, 2.8, "start");
    }

    // ── 寸法 ──（同じ寸法を 2 か所に書かない：幅と高さは正面図、奥行は右側面図）
    let mut crowded = false;
    let mut chain = |d: &mut Drawing, p: &Placed, coord: fn(DVec3) -> f64| {
        let (mut m, many) = breaks(project, bodies, coord);
        crowded |= many;
        if std::ptr::eq(p, &ps) {
            m = m.iter().rev().map(|z| -z).collect();
        }
        let mut y = p.y + LEVEL;
        if m.len() > 2 {
            let (all, below) = dim_h(d, p, &m, y);
            crowded |= !all;
            y += if below { LEVEL + TEXT + 0.8 } else { LEVEL };
        }
        dim_h(d, p, &[m[0], m[m.len() - 1]], y);
    };
    chain(&mut d, &pf, |v| v.x);
    chain(&mut d, &ps, |v| v.z);
    let (m, many) = breaks(project, bodies, |v| v.y);
    crowded |= many;
    let (near, far) = (pf.right() + 5., pf.right() + 18.);
    if m.len() > 2 {
        crowded |= !dim_v(&mut d, &pf, &m, near);
    }
    dim_v(&mut d, &pf, &[m[0], m[m.len() - 1]], if m.len() > 2 { far } else { near });
    if crowded {
        d.warnings.push("部品が多いため、一部の細かい寸法を省きました。各部品の寸法は部品表にあります".into());
    }
    let missed = project.measures.len() - done.len();
    if missed > 0 {
        d.warnings.push(format!("ななめに測った寸法 {missed} 件は、どの図でも実際の長さに見えないため省きました"));
    }

    // ── 立体図 ──
    let iso = View::iso();
    let revealed = bodies.iter().any(|b| b.opened.is_some());
    let solid: Vec<&Mesh> = bodies.iter().map(|b| b.opened.as_ref().map_or(&b.mesh, |p| &p.solid)).collect();
    let clear: Vec<&Mesh> = bodies.iter().filter_map(|b| b.opened.as_ref()).map(|p| &p.clear).filter(|m| !m.pos.is_empty()).collect();
    let everything: Vec<&Mesh> = solid.iter().chain(&clear).copied().filter(|m| !m.pos.is_empty()).collect();
    let ib = view_bounds(&everything, iso);
    let (ix0, ix1) = (pt.right() + 14., MARGIN + area_w - 9.);
    let (iy0, iy1) = (MARGIN + CAPTION + 4., pf.top() - above(2) - 4.);
    let is = ((ix1 - ix0) / (ib.1.x - ib.0.x)).min((iy1 - iy0) / (ib.1.y - ib.0.y));
    let pi = Placed {
        view: iso, lo: ib.0, hi: ib.1, s: is,
        x: ix0 + ((ix1 - ix0) - (ib.1.x - ib.0.x) * is) / 2.,
        y: iy1 - ((iy1 - iy0) - (ib.1.y - ib.0.y) * is) / 2.,
    };
    let opened = detail(is, true);
    let scene = Scene::new(&opened.iter().collect::<Vec<_>>(), iso);
    draw_lines(&mut d, &pi, &scene.lines(), false);
    // 透かした紙は、中身を隠さない細い点線で示す
    for l in scene.overlay(&clear) {
        d.line("hidden", pi.px(l[0]), pi.py(l[1]), pi.px(l[2]), pi.py(l[3]));
    }
    d.text(ix0, MARGIN + CAPTION, if revealed { "立体図（尺度なし・中身を見せた姿）" } else { "立体図（尺度なし）" }, 2.8, "start");
    let (rows, of) = numbering(bodies);
    balloons(&mut d, &pi, &scene, &of, (iy0, iy1));

    // ── 右の列：部品表・包紙・表題欄 ──
    let cx = width - MARGIN - col;
    d.line("frame", cx, MARGIN, cx, height - MARGIN);
    let (tx, tw) = (cx + 3., col - 6.);
    let title_top = title_block(&mut d, project, opt, cx, height - MARGIN, col);
    let mut paper_rows = vec![];
    let mut listed: Vec<&str> = vec![];
    for (key, info) in papers {
        if listed.contains(&key.as_str()) {
            continue;
        }
        listed.push(key);
        let same = papers.iter().filter(|p| p.0 == *key).count();
        let no = bodies.iter().position(|b| b.key == *key).map(|i| (of[i] + 1).to_string()).unwrap_or_default();
        for sh in &info.sheets {
            paper_rows.push(Row {
                no: no.clone(),
                name: sh.name.clone(),
                size: format!("{}×{}", fmt_mm((sh.length - 1e-6).ceil()), fmt_mm((sh.width - 1e-6).ceil())),
                qty: (sh.count * sh.strips * same).to_string(),
            });
        }
    }
    let note_h = if project.meta.note.is_empty() { 0. } else { 12. };
    let free = title_top - MARGIN - 24. - note_h - if papers.is_empty() { 0. } else { 20. };
    let total_rows = ((free / 5.6) as usize).max(4);
    let paper_max = paper_rows.len().min((total_rows / 2).max(total_rows.saturating_sub(rows.len()))).max(2);
    let part_max = total_rows.saturating_sub(if papers.is_empty() { 0 } else { paper_max }).max(2);
    let mut y = table(&mut d, tx, MARGIN + 3., tw, "部品表", ["番", "品名", "寸法 (mm)", "数"], &rows, part_max);
    if !papers.is_empty() {
        y = table(&mut d, tx, y + 5., tw, "包紙", ["番", "使う場所", "長さ×幅 (mm)", "枚"], &paper_rows, paper_max);
        let area: f64 = papers.iter().map(|p| p.1.area_m2).sum();
        let mass: f64 = papers.iter().map(|p| p.1.mass_kg).sum();
        d.text(tx + tw, y + 4., format!("合計 {area:.2} m²　約 {mass:.2} kg"), 2.7, "end");
        y += 5.;
    }
    if note_h > 0. {
        d.bold(tx, y + 5., "備考", 2.7, "start");
        d.text(tx + 8., y + 5., ellipsis(&project.meta.note.replace('\n', " "), 2.7, tw - 9.), 2.7, "start");
    }
    d
}
