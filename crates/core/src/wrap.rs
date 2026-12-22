//! 包む：選んだ部品に沿って紙を付け、必要な紙の寸法を出す。
//!
//! 考え方：巻き軸の方向から見た部品の外形にピンと張ったひも（凸包）が紙の通り道。
//! - 長さ = 周長 × 巻き数 + 紙の厚みで太る分 + 重ね代
//! - 幅   = 軸方向の長さ + 折り込み × 2
use crate::mesh::{bounds_of, circle, extrude, z_to_y, Mesh};
use crate::model::{fmt_mm, Part, Res, UserError, Wrap};
use crate::shapes;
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
    fn to_world(self, p: DVec3) -> DVec3 {
        match self {
            Axis::X => DVec3::new(p.z, p.x, p.y),
            Axis::Y => z_to_y(p),
            Axis::Z => p,
        }
    }
    fn to_local(self, p: DVec3) -> DVec3 {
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
}

pub struct Wrapped {
    pub info: WrapInfo,
    pub mesh: Mesh,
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

fn perimeter(h: &[DVec2]) -> f64 {
    (0..h.len()).map(|i| h[i].distance(h[(i + 1) % h.len()])).sum()
}

/// 反時計回りの凸多角形を外へ d だけ広げる
fn grow(h: &[DVec2], d: f64) -> Vec<DVec2> {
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

fn round_axis(p: &Part) -> Option<Axis> {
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

pub fn wrap(all: &[Part], w: &Wrap) -> Res<Wrapped> {
    check(w)?;
    let parts: Vec<&Part> = all.iter().filter(|p| w.targets.contains(&p.id)).collect();
    if parts.is_empty() {
        return Err(UserError::new("包む部品がありません"));
    }
    let axis = pick_axis(w, &parts);
    let mut coarse = vec![];
    let mut fine = vec![];
    for p in &parts {
        coarse.extend(shapes::part_mesh(p)?.pos.into_iter().map(|v| axis.to_local(v)));
        fine.extend(shapes::fine_points(p)?.into_iter().map(|v| axis.to_local(v)));
    }
    let (lo, hi) = bounds_of(&coarse);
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
    let gap = (w.thickness * w.turns).max(size.max_element() * 0.002);
    // 底は床や土台に接しているので、下へは浮かせない（めり込みを防ぐ）
    let down = if axis == Axis::Y { 0. } else { gap };
    let shape = hull(coarse.iter().map(|v| v.truncate()).collect());
    let (inner, outer) = (grow(&shape, gap * 0.5), grow(&shape, gap));
    let mut mesh = extrude(&[outer.clone(), inner], lo.z - down * 0.5, hi.z + gap * 0.5);
    let hole = |r: f64, b: &Bore| circle(r, crate::mesh::SEGS).into_iter().map(|p| p + b.center).collect::<Vec<_>>();
    let mut cap = |z0: f64, z1: f64| {
        let mut rings = vec![outer.clone()];
        // 穴をふさがない（棒やフォークを通す）包み方のときは、当て紙にも穴を開ける
        if let Some(b) = use_bore {
            rings.push(hole((b.radius - gap).max(b.radius * 0.5), b));
        }
        mesh.append(extrude(&rings, z0, z1));
    };
    if w.cover_start {
        cap(lo.z - down, lo.z - down + gap * 0.5);
    }
    if w.cover_end {
        cap(hi.z + gap * 0.5, hi.z + gap);
    }
    if let Some(b) = use_bore {
        let r = b.radius;
        mesh.append(extrude(&[hole((r - gap * 0.5).max(r * 0.75), b), hole((r - gap).max(r * 0.5), b)], lo.z - down * 0.5, hi.z + gap * 0.5));
    }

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
        },
        mesh: mesh.map(|v| axis.to_world(v)),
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
        let r = wrap(&[coil()], &w).unwrap();
        let body = &r.info.sheets[0];
        assert!((body.length - (PI * 1000.2 + 100.)).abs() < 0.05, "{}", body.length);
        assert!((body.width - 900.).abs() < 1e-6);
        assert!((r.info.sheets[1].length - (PI * 500. + 100.)).abs() < 1e-6);
        assert_eq!(r.info.sheets[2].count, 2);
        assert_eq!((r.info.sheets[2].length, r.info.sheets[2].strips), (1300., 2));
        assert!(r.info.bore_reason.is_none());
        assert!(r.mesh.volume() > 0.);
    }

    #[test]
    fn wide_body_is_split_with_overlap() {
        let mut w = paper("w", &["c"]);
        (w.overlap, w.fold, w.roll_width) = (100., 0., 400.);
        let s = &wrap(&[coil()], &w).unwrap().info.sheets[0];
        // 600 = 2 枚 × 350 − 重ね 100
        assert_eq!((s.strips, s.width), (2, 350.));
    }

    #[test]
    fn lying_coil_is_wrapped_around_its_own_axis() {
        let mut c = coil();
        c.rot = glam::DQuat::from_rotation_x(PI / 2.).to_array();
        let r = wrap(&[c], &paper("w", &["c"])).unwrap();
        assert_eq!(r.info.axis, "z");
        let (lo, hi) = r.mesh.bounds();
        assert!((hi.x - lo.x) > 1000. && (hi.x - lo.x) < 1010. && (hi.z - lo.z) < 610.);
    }

    #[test]
    fn box_uses_outer_perimeter_and_refuses_bore() {
        let b = part("b", "箱", "box", &[("width", 400.), ("depth", 300.), ("height", 200.)], [0., 100., 0.]);
        let mut w = paper("w", &["b"]);
        (w.overlap, w.bore) = (0., true);
        let r = wrap(&[b], &w).unwrap();
        assert!((r.info.sheets[0].length - (1400. + PI * w.thickness)).abs() < 1e-6);
        assert!(r.info.bore_reason.is_some());
        assert!(r.info.warnings.iter().any(|m| m.contains("穴")));
    }
}
