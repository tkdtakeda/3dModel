//! 図・寸法・表を紙の上に配置する。
use super::dims::{breaks, callouts, measured, Callout};
use super::hlr::{Lines, Scene, View};
use super::sheet::{text_width, Drawing, Item};
use super::tables::{self, col as col_of, fitting, list_pages, material_table, material_title, note, paper_total, table, title_block, Row, MARGIN};
use crate::bom::{Bom, Line};
use super::{Body, Options};
use crate::mesh::{bounds_of, Mesh};
use crate::model::{fmt_mm, Project};
use crate::shapes;
use glam::DVec3;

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

/// 部品番号。製品 → 資材 → 包紙の順に振り、同じものは 1 つの番号にまとめる。
pub struct Numbers {
    /// 立体ごとの番号（0 から）
    of: Vec<usize>,
    kinds: Vec<Kind>,
}
struct Kind {
    key: String,
    first: usize,
    count: usize,
}

impl Numbers {
    pub fn new(bodies: &[Body]) -> Self {
        let mut kinds: Vec<Kind> = vec![];
        for (i, b) in bodies.iter().enumerate() {
            match kinds.iter_mut().find(|k| k.key == b.key) {
                Some(k) => k.count += b.counted as usize,
                None => kinds.push(Kind { key: b.key.clone(), first: i, count: 1 }),
            }
        }
        kinds.sort_by_key(|k| (bodies[k.first].part.is_none(), bodies[k.first].material));
        let of = bodies.iter().map(|b| kinds.iter().position(|k| k.key == b.key).unwrap_or(0)).collect();
        Self { of, kinds }
    }
    /// 一覧の行の番号。図に出ていないものは「－」。
    pub fn line(&self, l: &Line) -> String {
        let hit = self.kinds.iter().position(|k| k.key == l.key || l.key.strip_prefix(k.key.as_str()).is_some_and(|r| !l.wraps.is_empty() && r.starts_with('|')));
        hit.map_or("－".into(), |i| (i + 1).to_string())
    }
    fn products(&self, bodies: &[Body], all: bool) -> Vec<Row> {
        self.kinds
            .iter()
            .enumerate()
            .filter(|(_, k)| all || !bodies[k.first].material)
            .map(|(i, k)| {
                let b = &bodies[k.first];
                Row { cells: vec![(i + 1).to_string(), b.name.clone(), b.size.clone(), k.count.to_string()], sub: String::new() }
            })
            .collect()
    }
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

pub fn compose(project: &Project, opt: &Options, bodies: &[Body], numbers: &Numbers, bom: Option<&Bom>) -> Vec<Drawing> {
    let (width, height, col) = super::paper(opt);
    let mut d = Drawing::new(width, height);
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
    balloons(&mut d, &pi, &scene, &numbers.of, (iy0, iy1));

    // ── 右の列：部品表・使用資材・表題欄 ──
    let cx = width - MARGIN - col;
    d.line("frame", cx, MARGIN, cx, height - MARGIN);
    let (tx, tw) = (cx + 3., col - 6.);
    let title_top = title_block(&mut d, project, opt, Some(&scale_text(s)), cx, height - MARGIN, col);
    let mut y = MARGIN + 3.;
    let room = title_top - y - 5. - if project.meta.note.is_empty() { 0. } else { 8. };
    let mut pages = vec![];
    // 資材の一覧を載せないときは、資材も部品表に入れて番号の意味が分かるようにする
    let products = numbers.products(bodies, bom.is_none());
    let bom = bom.filter(|b| !b.lines.is_empty());
    let listed = bom.map(|b| material_table(b, tw, |i| numbers.line(&b.lines[i])));
    let list_h = listed.as_ref().map_or(0., |l| tables::height(&l.1) + 10.);
    let both = tables::height(&products) + list_h <= room;
    if !products.is_empty() {
        let cols = [col_of("番", 0.09, true), col_of("品名", 0.33, false), col_of("寸法 (mm)", 0.47, false), col_of("数", 0.11, true)];
        let left = room - if listed.is_some() { 8. } else { 0. };
        let n = if both { products.len() } else { fitting(&products, left) };
        y = table(&mut d, tx, y, tw, "部品表", &cols, &products[..n]);
        if n < products.len() {
            let more = products.len() - n;
            d.warnings.push(format!("部品表に入りきらない部品が {more} 種類あります。A3 にすると多く入ります"));
        }
    }
    if let (Some(b), Some((cols, rows))) = (bom, listed) {
        if !products.is_empty() {
            y += 5.;
        }
        if both {
            y = table(&mut d, tx, y, tw, &material_title(b), &cols, &rows);
            if b.paper_area_m2 > 0. {
                d.text(tx + tw, y + 4., paper_total(b), 2.7, "end");
                y += 5.;
            }
        } else {
            d.bold(tx, y + 3.4, "使用資材は 2 枚目の一覧にあります", 3., "start");
            y += 4.;
            pages = list_pages(project, opt, b, |i| numbers.line(&b.lines[i]));
        }
    }
    note(&mut d, project, tx, y, tw);
    pages.insert(0, d);
    pages
}
