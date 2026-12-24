//! 包む：選んだ部品に沿って紙を付け、必要な紙の寸法を出す。
//!
//! 考え方：巻き軸の方向から見た部品の外形にピンと張ったひも（凸包）が紙の通り道。
//! - 長さ = 周長 × 巻き数 + 紙の厚みで太る分 + 重ね代
//! - 幅   = 軸方向の長さ + 折り込み × 2
mod paper;

use crate::mesh::{bounds_of, z_to_y, Mesh};
use crate::model::{Reveal, fmt_mm, Part, Res, UserError, Wrap};
use crate::shapes;
pub use paper::Paper;
use paper::Form;
use glam::{DVec2, DVec3};
use serde::Serialize;
use std::f64::consts::PI;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Axis {
    X,
    Y,
    Z,
}

impl Axis {
    /// 紙の座標（xy = 断面, z = 軸方向）から世界座標へ
    pub(crate) fn to_world(self, p: DVec3) -> DVec3 {
        match self {
            Axis::X => DVec3::new(p.z, p.x, p.y),
            Axis::Y => z_to_y(p),
            Axis::Z => p,
        }
    }
    pub(crate) fn to_local(self, p: DVec3) -> DVec3 {
        match self {
            Axis::X => DVec3::new(p.y, p.z, p.x),
            Axis::Y => DVec3::new(p.x, -p.z, p.y),
            Axis::Z => p,
        }
    }
    pub fn dir(self) -> DVec3 {
        self.to_world(DVec3::Z)
    }
    fn key(self) -> &'static str {
        match self {
            Axis::X => "x",
            Axis::Y => "y",
            Axis::Z => "z",
        }
    }
    fn end_labels(self) -> [&'static str; 2] {
        match self {
            Axis::X => ["左側", "右側"],
            Axis::Y => ["底", "上"],
            Axis::Z => ["奥側", "手前側"],
        }
    }
    /// 向きが世界の軸とそろっていれば返す
    pub fn of(v: DVec3) -> Option<Axis> {
        [Axis::X, Axis::Y, Axis::Z].into_iter().find(|a| a.dir().dot(v).abs() > 1. - 1e-6)
    }
}

/// 紙 1 種類分の必要寸法
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sheet {
    pub name: String,
    /// 巻き出す方向の長さ
    pub length: f64,
    /// 1 枚の幅（紙幅に入らないときは継いだ 1 枚分）
    pub width: f64,
    pub count: usize,
    /// 継ぎ枚数（1 なら継ぎなし）
    pub strips: usize,
    pub basis: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WrapInfo {
    pub axis: &'static str,
    pub end_labels: [&'static str; 2],
    pub bore_reason: Option<String>,
    pub sheets: Vec<Sheet>,
    pub area_m2: f64,
    pub roll_length_m: f64,
    pub mass_kg: f64,
    pub warnings: Vec<String>,
    /// 「面ごと」で選べる面の名前
    pub faces: Vec<&'static str>,
    /// 外側の紙が閉じているため、中身を見せられない
    pub reveal_blocked: bool,
}

pub struct Wrapped {
    pub info: WrapInfo,
    /// ふつうに包んだ姿（寸法を読む図に使う）
    pub plain: Mesh,
    /// 中身の見せ方を反映した姿
    pub paper: Paper,
}

fn face_names(f: &Form) -> Vec<&'static str> {
    let round_way: [&str; 4] = match f.axis {
        Axis::X => ["top", "front", "bottom", "back"],
        Axis::Y => ["front", "right", "back", "left"],
        Axis::Z => ["top", "right", "bottom", "left"],
    };
    let ends = match f.axis {
        Axis::X => ["left", "right"],
        Axis::Y => ["bottom", "top"],
        Axis::Z => ["back", "front"],
    };
    let mut out: Vec<&'static str> = round_way.to_vec();
    out.extend((0..2).filter(|i| f.cover[*i]).map(|i| ends[i]));
    out.extend(f.bore.map(|_| "bore"));
    out
}

pub fn hull(mut pts: Vec<DVec2>) -> Vec<DVec2> {
    pts.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
    let mut out: Vec<DVec2> = vec![];
    for pass in 0..2 {
        let start = out.len();
        let it: Box<dyn Iterator<Item = &DVec2>> = if pass == 0 { Box::new(pts.iter()) } else { Box::new(pts.iter().rev()) };
        for p in it {
            while out.len() >= start + 2 {
                let (a, b) = (out[out.len() - 2], out[out.len() - 1]);
                if (b - a).perp_dot(*p - b) > 1e-7 { break }
                out.pop();
            }
            out.push(*p);
        }
        out.pop();
    }
    out
}

pub(crate) fn perimeter(h: &[DVec2]) -> f64 {
    (0..h.len()).map(|i| h[i].distance(h[(i + 1) % h.len()])).sum()
}

/// 反時計回りの凸多角形を外へ d だけ広げる
pub(crate) fn grow(h: &[DVec2], d: f64) -> Vec<DVec2> {
    let n = h.len();
    (0..n)
        .map(|i| {
            let e0 = (h[i] - h[(i + n - 1) % n]).normalize_or_zero();
            let e1 = (h[(i + 1) % n] - h[i]).normalize_or_zero();
            let (n0, n1) = (DVec2::new(e0.y, -e0.x), DVec2::new(e1.y, -e1.x));
            h[i] + (n0 + n1) * (d / (1. + n0.dot(n1)).max(0.2))
        })
        .collect()
}

struct Bore {
    center: DVec2,
    radius: f64,
}

pub(crate) fn round_axis(p: &Part) -> Option<Axis> {
    let (s, params) = shapes::resolve(&p.kind, &p.params, &p.contours).ok()?;
    s.round(&params)?;
    Axis::of(p.quat() * DVec3::Y)
}

fn pick_axis(wrap: &Wrap, parts: &[&Part]) -> Axis {
    match wrap.axis.as_str() {
        "x" => Axis::X,
        "y" => Axis::Y,
        "z" => Axis::Z,
        // おまかせ：丸い部品だけで向きがそろっていればその軸、それ以外は上下軸
        _ => {
            let axes: Vec<_> = parts.iter().map(|p| round_axis(p)).collect();
            match axes.first() {
                Some(Some(a)) if axes.iter().all(|b| *b == Some(*a)) => *a,
                _ => Axis::Y,
            }
        }
    }
}

fn find_bore(parts: &[&Part], axis: Axis) -> Result<Bore, String> {
    let [p] = parts else {
        return Err("穴のある部品を 1 つだけ包むときに使えます".into());
    };
    let (s, params) = shapes::resolve(&p.kind, &p.params, &p.contours).map_err(|e| e.message)?;
    match s.round(&params) {
        Some(r) if r.inner > 0. => {
            if round_axis(p) != Some(axis) {
                return Err("紙を巻く向きと穴の向きが違うため使えません".into());
            }
            let c = axis.to_local(DVec3::from_array(p.pos));
            Ok(Bore { center: c.truncate(), radius: r.inner / 2. })
        }
        _ => Err("この部品には穴がありません".into()),
    }
}

fn check(w: &Wrap) -> Res<()> {
    let rules: [(&str, f64, f64, f64, &str); 6] = [
        ("thickness", w.thickness, 0.01, 50., "紙の厚みは 0.01〜50 mm"),
        ("gsm", w.gsm, 1., 5000., "紙の重さは 1〜5000 g/m²"),
        ("overlap", w.overlap, 0., 10000., "重ね代は 0〜10000 mm"),
        ("turns", w.turns, 1., 200., "巻き数は 1〜200 周"),
        ("fold", w.fold, 0., 10000., "折り込みは 0〜10000 mm"),
        ("rollWidth", w.roll_width, 10., 100000., "紙の幅は 10〜100000 mm"),
    ];
    for (key, v, lo, hi, msg) in rules {
        if !(lo..=hi).contains(&v) {
            return Err(UserError::at(key, format!("{msg}で入れてください")));
        }
    }
    if w.overlap >= w.roll_width {
        return Err(UserError::at("overlap", "重ね代は紙の幅より小さくしてください"));
    }
    Ok(())
}

/// 紙幅に入らない分を継ぐ。返り値は（継ぎ枚数, 1 枚の幅）。
fn split(width: f64, w: &Wrap) -> (usize, f64) {
    if width <= w.roll_width + 1e-9 {
        return (1, width);
    }
    let n = ((width - w.overlap) / (w.roll_width - w.overlap) - 1e-9).ceil().max(2.);
    (n as usize, (width + (n - 1.) * w.overlap) / n)
}

/// 包む相手をたどる。包紙が互いを包み合うような壊れたデータでも止まるよう、通った道を覚える。
struct Tree<'a> {
    parts: &'a [Part],
    wraps: &'a [Wrap],
}

impl<'a> Tree<'a> {
    fn nested(&self, w: &Wrap) -> Vec<&'a Wrap> {
        self.wraps.iter().filter(|n| n.id != w.id && w.targets.contains(&n.id)).collect()
    }
    /// 中に入っている部品すべて（小分けの中身も含む）
    fn leaves(&self, w: &Wrap, path: &mut Vec<String>) -> Vec<&'a Part> {
        if path.contains(&w.id) {
            return vec![];
        }
        path.push(w.id.clone());
        let mut out: Vec<&Part> = self.parts.iter().filter(|p| w.targets.contains(&p.id)).collect();
        for n in self.nested(w) {
            for p in self.leaves(n, path) {
                if !out.iter().any(|q| q.id == p.id) {
                    out.push(p);
                }
            }
        }
        path.pop();
        out
    }
    /// 直接包む部品の表面と、小分けの紙の外側（紙の厚みで太った分を含む）
    fn surface(&self, w: &Wrap, path: &mut Vec<String>) -> Res<Vec<DVec3>> {
        if path.contains(&w.id) {
            return Ok(vec![]);
        }
        path.push(w.id.clone());
        let mut out = vec![];
        for p in self.parts.iter().filter(|p| w.targets.contains(&p.id)) {
            out.extend(shapes::fine_points(p)?);
        }
        for n in self.nested(w) {
            check(n)?;
            let inner = self.surface(n, path)?;
            if inner.is_empty() {
                continue;
            }
            let axis = pick_axis(n, &self.leaves(n, &mut vec![]));
            let local: Vec<DVec3> = inner.into_iter().map(|v| axis.to_local(v)).collect();
            let (lo, hi) = bounds_of(&local);
            let skin = grow(&hull(local.iter().map(|v| v.truncate()).collect()), n.thickness * n.turns);
            let z = [lo.z - if n.cover_start { n.thickness } else { 0. }, hi.z + if n.cover_end { n.thickness } else { 0. }];
            out.extend(z.iter().flat_map(|z| skin.iter().map(|p| axis.to_world(p.extend(*z)))));
        }
        path.pop();
        Ok(out)
    }
    /// この包紙を包んでいる、表示中の包紙がすべて中身を見せているか
    fn open_outside(&self, w: &Wrap, path: &mut Vec<String>) -> bool {
        if path.contains(&w.id) {
            return true;
        }
        path.push(w.id.clone());
        self.wraps.iter().filter(|o| o.id != w.id && o.targets.contains(&w.id)).all(|o| (o.hidden || o.reveal.mode != "none") && self.open_outside(o, path))
    }
    fn shown(&self, w: &'a Wrap) -> Option<&'a Reveal> {
        // 外側が閉じているのに中だけ開くと、紙が突き抜けて見えるので、開かない
        (w.reveal.mode != "none" && self.open_outside(w, &mut vec![])).then_some(&w.reveal)
    }
    /// すぐ外の紙に開いた口の、いちばん小さい割合
    fn window(&self, w: &Wrap) -> Option<f64> {
        self.wraps
            .iter()
            .filter(|o| !o.hidden && o.id != w.id && o.targets.contains(&w.id) && o.reveal.mode == "corner")
            .map(|o| o.reveal.amount.clamp(0.05, 0.95))
            .min_by(f64::total_cmp)
    }
    /// 見た目のすき間。外側の紙が、内側の紙より必ず外に来るようにする。
    fn gap(&self, w: &Wrap, path: &mut Vec<String>) -> f64 {
        if path.contains(&w.id) {
            return 0.;
        }
        let pts: Vec<DVec3> = self.leaves(w, &mut vec![]).iter().filter_map(|p| shapes::part_mesh(p).ok()).flat_map(|m| m.pos).collect();
        if pts.is_empty() {
            return 0.;
        }
        path.push(w.id.clone());
        let (lo, hi) = bounds_of(&pts);
        let size = hi - lo;
        let own = (size.max_element() * 0.002).min(size.min_element() * 0.1).max(w.thickness * w.turns);
        let inner = self.nested(w).into_iter().map(|n| self.gap(n, path)).fold(0., f64::max);
        path.pop();
        own.max(inner * 2.2)
    }
    /// 「離す」で持ち上げる高さ。内側も離すときは、その上に重ねる。
    fn lift(&self, w: &'a Wrap, height: f64, path: &mut Vec<String>) -> f64 {
        if path.contains(&w.id) {
            return 0.;
        }
        path.push(w.id.clone());
        let inner = self.nested(w).into_iter().map(|n| self.lift(n, self.height(n), path)).fold(0., f64::max);
        path.pop();
        match self.shown(w) {
            Some(r) if r.mode == "lift" => inner + height * (1.05 + r.amount) + if inner > 0. { 0. } else { height * 0.05 },
            _ => 0.,
        }
    }
    fn height(&self, w: &Wrap) -> f64 {
        let y: Vec<DVec3> = self.leaves(w, &mut vec![]).iter().filter_map(|p| shapes::part_mesh(p).ok()).flat_map(|m| m.pos).collect();
        if y.is_empty() { 0. } else { let (lo, hi) = bounds_of(&y); hi.y - lo.y }
    }
}

pub fn has_contents(parts: &[Part], wraps: &[Wrap], w: &Wrap) -> bool {
    !Tree { parts, wraps }.leaves(w, &mut vec![]).is_empty()
}

/// 部品の外に描くものが、包紙より外に見えるためのすき間
pub fn skin(parts: &[Part], wraps: &[Wrap], on: &[&Part]) -> f64 {
    let tree = Tree { parts, wraps };
    let covers = |w: &&Wrap| !w.hidden && tree.leaves(w, &mut vec![]).iter().any(|p| on.iter().any(|q| q.id == p.id));
    wraps.iter().filter(covers).map(|w| tree.gap(w, &mut vec![]) * 1.3 + w.thickness * w.turns).fold(0.5, f64::max)
}

/// `wraps` には、入れ子をたどるための包紙すべてを渡す。
pub fn wrap(all: &[Part], wraps: &[Wrap], w: &Wrap) -> Res<Wrapped> {
    check(w)?;
    let tree = Tree { parts: all, wraps };
    let parts = tree.leaves(w, &mut vec![]);
    if parts.is_empty() {
        return Err(UserError::new("包む部品がありません"));
    }
    let axis = pick_axis(w, &parts);
    let fine: Vec<DVec3> = tree.surface(w, &mut vec![])?.into_iter().map(|v| axis.to_local(v)).collect();
    let mut coarse = vec![];
    for p in &parts {
        coarse.extend(shapes::part_mesh(p)?.pos.into_iter().map(|v| axis.to_local(v)));
    }
    let (lo, hi) = bounds_of(&fine);
    let size = hi - lo;
    let outline = hull(fine.iter().map(|v| v.truncate()).collect());
    let bore = find_bore(&parts, axis);
    let use_bore = if w.bore { bore.as_ref().ok() } else { None };

    // ── 必要寸法 ──
    let round = parts.len() == 1 && round_axis(parts[0]) == Some(axis);
    let around = perimeter(&outline);
    let swell = PI * w.thickness * w.turns * w.turns;
    let mut sheets = vec![];
    let mut push = |name: String, length: f64, width: f64, count: usize, basis: String| {
        // 平らな紙は、継ぎが少ない向きに取る
        let flat = name.ends_with("当て紙");
        let (length, width) = if flat && split(length, w).0 < split(width, w).0 { (width, length) } else { (length, width) };
        let (strips, strip_width) = split(width, w);
        sheets.push(Sheet { name, length, width: strip_width, count, strips, basis });
    };
    push(
        "外まわり".into(),
        around * w.turns + swell + w.overlap,
        size.z + w.fold * 2.,
        1,
        format!(
            "長さ＝{} {}×{}周＋厚み分 {}＋重ね代 {}／幅＝{}＋折り込み {}×2",
            if round { "外周" } else { "外まわりの周長" },
            fmt_mm(around), w.turns, fmt_mm(swell), fmt_mm(w.overlap), fmt_mm(size.z), fmt_mm(w.fold)
        ),
    );
    if let Some(b) = use_bore {
        let len = 2. * PI * b.radius;
        push(
            "穴の内側".into(),
            len + w.overlap,
            size.z + w.fold * 2.,
            1,
            format!("長さ＝内周 {}＋重ね代 {}／幅＝{}＋折り込み {}×2", fmt_mm(len), fmt_mm(w.overlap), fmt_mm(size.z), fmt_mm(w.fold)),
        );
    }
    let labels = axis.end_labels();
    let ends: Vec<&str> = [(w.cover_start, labels[0]), (w.cover_end, labels[1])].iter().filter(|e| e.0).map(|e| e.1).collect();
    if !ends.is_empty() {
        push(
            format!("{}の当て紙", ends.join("・")),
            size.x.max(size.y) + w.fold * 2.,
            size.x.min(size.y) + w.fold * 2.,
            ends.len(),
            format!("{}×{} に折り込み {}×2 を足した四角", fmt_mm(size.x.max(size.y)), fmt_mm(size.x.min(size.y)), fmt_mm(w.fold)),
        );
    }
    let roll_length: f64 = sheets.iter().map(|s| s.length * (s.strips * s.count) as f64).sum();
    let area = sheets.iter().map(|s| s.length * s.width * (s.strips * s.count) as f64).sum::<f64>() / 1e6;

    let mut warnings = vec![];
    if w.fold > size.x.min(size.y) / 2. && w.fold > 0. {
        warnings.push(format!("折り込み {} mm が端面の半分を超え、中央で紙が重なります", fmt_mm(w.fold)));
    }
    if sheets.iter().any(|s| s.strips > 1) {
        warnings.push(format!("紙の幅 {} mm に入らないため、継ぎが必要です", fmt_mm(w.roll_width)));
    }
    if w.bore {
        if let Err(r) = &bore {
            warnings.push(format!("穴の内側は包んでいません：{r}"));
        }
    }

    // ── 見た目 ──（重なってちらつかないよう、実際の紙より少し浮かせる）
    let gap = tree.gap(w, &mut vec![]);
    let (vlo, vhi) = bounds_of(&coarse);
    let own = wraps.iter().find(|x| x.id == w.id).unwrap_or(w);
    let form = Form {
        axis,
        shape: hull(coarse.iter().map(|v| v.truncate()).collect()),
        z: (vlo.z, vhi.z),
        gap,
        // 底は床や土台に接しているので、下へは浮かせない（めり込みを防ぐ）
        down: if axis == Axis::Y { 0. } else { gap },
        bore: use_bore.map(|b| (b.center, b.radius)),
        cover: [w.cover_start, w.cover_end],
        window: tree.window(own),
    };
    let plain = form.paper(None, 0.).solid;
    let shown = tree.shown(own);
    let paper = match shown {
        Some(r) => form.paper(Some(r), tree.lift(own, tree.height(own), &mut vec![])),
        None => Paper { solid: plain.clone(), ..Default::default() },
    };
    let faces = face_names(&form);

    Ok(Wrapped {
        info: WrapInfo {
            axis: axis.key(),
            end_labels: labels,
            bore_reason: bore.as_ref().err().cloned(),
            mass_kg: area * w.gsm / 1000.,
            area_m2: area,
            roll_length_m: roll_length / 1000.,
            sheets,
            warnings,
            faces,
            reveal_blocked: own.reveal.mode != "none" && shown.is_none(),
        },
        plain,
        paper,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::samples::{part, paper};

    fn coil() -> Part {
        part("c", "コイル", "tube", &[("outer", 1000.), ("inner", 500.), ("height", 600.)], [0., 300., 0.])
    }

    #[test]
    fn coil_paper_matches_hand_calculation() {
        let mut w = paper("w", &["c"]);
        (w.turns, w.overlap, w.fold, w.thickness, w.roll_width, w.bore) = (1., 100., 150., 0.2, 1200., true);
        let r = wrap(&[coil()], &[], &w).unwrap();
        let body = &r.info.sheets[0];
        assert!((body.length - (PI * 1000.2 + 100.)).abs() < 0.05, "{}", body.length);
        assert!((body.width - 900.).abs() < 1e-6);
        assert!((r.info.sheets[1].length - (PI * 500. + 100.)).abs() < 1e-6);
        assert_eq!(r.info.sheets[2].count, 2);
        assert_eq!((r.info.sheets[2].length, r.info.sheets[2].strips), (1300., 2));
        assert!(r.info.bore_reason.is_none());
        assert!(r.plain.volume() > 0.);
    }

    #[test]
    fn wide_body_is_split_with_overlap() {
        let mut w = paper("w", &["c"]);
        (w.overlap, w.fold, w.roll_width) = (100., 0., 400.);
        let s = &wrap(&[coil()], &[], &w).unwrap().info.sheets[0];
        // 600 = 2 枚 × 350 − 重ね 100
        assert_eq!((s.strips, s.width), (2, 350.));
    }

    #[test]
    fn lying_coil_is_wrapped_around_its_own_axis() {
        let mut c = coil();
        c.rot = glam::DQuat::from_rotation_x(PI / 2.).to_array();
        let r = wrap(&[c], &[], &paper("w", &["c"])).unwrap();
        assert_eq!(r.info.axis, "z");
        let (lo, hi) = r.plain.bounds();
        assert!((hi.x - lo.x) > 1000. && (hi.x - lo.x) < 1010. && (hi.z - lo.z) < 610.);
    }

    #[test]
    fn box_uses_outer_perimeter_and_refuses_bore() {
        let b = part("b", "箱", "box", &[("width", 400.), ("depth", 300.), ("height", 200.)], [0., 100., 0.]);
        let mut w = paper("w", &["b"]);
        (w.overlap, w.bore) = (0., true);
        let r = wrap(&[b], &[], &w).unwrap();
        assert!((r.info.sheets[0].length - (1400. + PI * w.thickness)).abs() < 1e-6);
        assert!(r.info.bore_reason.is_some());
        assert!(r.info.warnings.iter().any(|m| m.contains("穴")));
    }

    /// 板 10 枚（厚み 16）を 2 包み積み、全体も包む
    fn packs() -> (Vec<Part>, Vec<Wrap>) {
        let v = [("width", 1000.), ("depth", 500.), ("thickness", 1.6), ("count", 10.)];
        let parts = vec![part("p0", "板", "stack", &v, [0., 8., 0.]), part("p1", "板", "stack", &v, [0., 24.4, 0.])];
        (parts, vec![paper("a", &["p0"]), paper("b", &["p1"]), paper("o", &["a", "b"])])
    }

    #[test]
    fn outer_paper_includes_the_inner_paper() {
        let (parts, wraps) = packs();
        let r = wrap(&parts, &wraps, &wraps[2]).unwrap();
        let (one, turns) = (0.2, 1.);
        let around = 2. * (1000.4 + 500.4);
        assert!((r.info.sheets[0].length - (around + PI * one * turns + 100.)).abs() < 1e-6, "{}", r.info.sheets[0].length);
        // 16 × 2 ＋ 小分けの紙 4 枚分 0.8 ＋ 折り込み 100 × 2
        assert!((r.info.sheets[0].width - 232.8).abs() < 1e-6, "{}", r.info.sheets[0].width);
        let inner = wrap(&parts, &wraps, &wraps[0]).unwrap().plain.bounds();
        let outer = r.plain.bounds();
        assert!(outer.0.x < inner.0.x && outer.1.x > inner.1.x, "外の紙が外側にある");
    }

    #[test]
    fn papers_wrapping_each_other_do_not_hang() {
        let (parts, mut wraps) = packs();
        wraps[0].targets.push("o".into());
        assert!(wrap(&parts, &wraps, &wraps[2]).is_ok());
    }

    #[test]
    fn inner_paper_opens_only_when_outer_is_open() {
        let (parts, mut wraps) = packs();
        wraps[1].reveal.mode = "peel".into();
        assert!(wrap(&parts, &wraps, &wraps[1]).unwrap().info.reveal_blocked);
        wraps[2].reveal.mode = "corner".into();
        assert!(!wrap(&parts, &wraps, &wraps[1]).unwrap().info.reveal_blocked);
    }

    #[test]
    fn peeled_strip_stays_inside_the_outer_opening() {
        let (parts, mut wraps) = packs();
        wraps[2].reveal = Reveal { mode: "corner".into(), amount: 0.5, ..Reveal::default() };
        wraps[1].reveal = Reveal { mode: "peel".into(), amount: 0.95, ..Reveal::default() };
        let m = wrap(&parts, &wraps, &wraps[1]).unwrap().paper.solid;
        // 帯が外側の紙（手前の面 z ≒ 254）を横切るのは、切り口（x > 0）の中だけ
        assert!(m.pos.iter().any(|p| p.z > 260.));
        assert!(m.pos.iter().filter(|p| p.z > 252.5 && p.z < 260.).all(|p| p.x > 0.));
    }

    #[test]
    fn every_reveal_is_closed_and_keeps_the_paper_size() {
        let mut lying = coil();
        lying.rot = glam::DQuat::from_rotation_x(PI / 2.).to_array();
        let mut side = coil();
        side.rot = glam::DQuat::from_rotation_z(PI / 2.).to_array();
        let b = part("c", "箱", "box", &[("width", 400.), ("depth", 300.), ("height", 200.)], [50., 100., 20.]);
        for p in [coil(), lying, side, b] {
            let mut w = paper("w", &["c"]);
            w.bore = true;
            let base = wrap(std::slice::from_ref(&p), &[], &w).unwrap();
            for mode in ["corner", "faces", "peel", "lift"] {
                for corner in ["front-right", "front-left", "back-right", "back-left"] {
                    for amount in [0., 0.3, 0.5, 0.7, 1.] {
                        w.reveal = crate::model::Reveal { mode: mode.into(), amount, corner: corner.into(), faces: [("top".to_string(), "clear".to_string()), ("front".to_string(), "off".to_string())].into() };
                        let r = wrap(std::slice::from_ref(&p), &[], &w).unwrap();
                        let what = format!("{} {} {mode} {corner} {amount}", p.kind, r.info.axis);
                        assert_eq!(r.info.area_m2, base.info.area_m2, "{what}");
                        for m in [&r.paper.solid, &r.paper.clear] {
                            assert!(m.pos.iter().all(|v| v.is_finite()), "{what}");
                            assert!(m.edges().iter().all(|e| e.normals.len() % 2 == 0), "{what}：閉じていない");
                        }
                        let (full, now) = (r.plain.volume(), r.paper.solid.volume());
                        assert!(now > 0., "{what}");
                        match mode {
                            "lift" => assert!(r.paper.solid.bounds().0.y > 0. && (now / full - 1.).abs() < 1e-6, "{what}"),
                            "peel" => {}
                            _ => assert!(now < full, "{what}：減っていない"),
                        }
                    }
                }
            }
        }
    }
}
