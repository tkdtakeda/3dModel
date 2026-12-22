//! 包紙の見た目。必要寸法には関わらず、中身の見せ方（切る・透かす・めくる・離す）だけを受け持つ。
//!
//! 紙は薄い立体として作り、必ず閉じた形にする（図面の陰線処理が正しく働くため）。
use super::{grow, Axis};
use crate::mesh::{circle, extrude, signed_area, Mesh, SEGS};
use crate::model::Reveal;
use glam::{DVec2, DVec3};
use i_overlay::core::{fill_rule::FillRule, overlay_rule::OverlayRule};
use i_overlay::float::single::SingleFloatOverlay;
use std::f64::consts::{PI, SQRT_2};

/// 包む前の中身の外形（紙の座標）
pub struct Form {
    pub axis: Axis,
    /// 反時計回りの凸な断面
    pub shape: Vec<DVec2>,
    pub z: (f64, f64),
    /// 中身から紙の外側までの見た目のすき間
    pub gap: f64,
    /// 始まり側（上下軸なら底）のすき間
    pub down: f64,
    pub bore: Option<(DVec2, f64)>,
    pub cover: [bool; 2],
    /// 外側の紙の切り口の割合。めくった帯が、外側の紙を突き抜けないようにする。
    pub window: Option<f64>,
}

#[derive(Default)]
pub struct Paper {
    pub solid: Mesh,
    pub clear: Mesh,
}

/// 見せる角の向き（紙の座標での符号）
struct Corner {
    dir: DVec2,
    /// 見せる端：true なら終わり側（上・右・手前）
    end: bool,
}

impl Corner {
    fn new(axis: Axis, r: &Reveal) -> Self {
        let sx = if r.corner.contains("left") { -1. } else { 1. };
        let sz = if r.corner.contains("back") { -1. } else { 1. };
        let l = axis.to_local(DVec3::new(sx, 1., sz));
        Self { dir: l.truncate(), end: l.z > 0. }
    }
}

/// 向かっている世界の方向の名前（面ごとの設定に使う）
fn side_name(d: DVec3) -> &'static str {
    let a = d.abs();
    if a.y >= a.x && a.y >= a.z {
        if d.y > 0. { "top" } else { "bottom" }
    } else if a.x >= a.z {
        if d.x > 0. { "right" } else { "left" }
    } else if d.z > 0. { "front" } else { "back" }
}

/// 外形の辺に、cut が 0 になる点を足す（切り口をそこに合わせるため）
fn add_points(p: &[DVec2], cut: impl Fn(DVec2) -> f64) -> Vec<DVec2> {
    let mut out = vec![];
    for i in 0..p.len() {
        let (a, b) = (p[i], p[(i + 1) % p.len()]);
        out.push(a);
        let (x, y) = (cut(a), cut(b));
        if x * y < 0. {
            let t = x / (x - y);
            if t > 1e-6 && t < 1. - 1e-6 {
                out.push(a.lerp(b, t));
            }
        }
    }
    out
}

/// 外まわりの壁。辺 × 高さの段ごとに「あり・なし」を選べる。
fn walls(shape: &[DVec2], gap: f64, levels: &[f64], has: impl Fn(usize, usize) -> bool) -> Mesh {
    let (inner, outer) = (grow(shape, gap * 0.5), grow(shape, gap));
    let (n, rows) = (shape.len(), levels.len() - 1);
    let mut m = Mesh::default();
    let mut index = std::collections::HashMap::new();
    let mut quad = |v: [(bool, usize, usize); 4]| {
        let id = v.map(|(out, i, l)| {
            *index.entry((out, i % n, l)).or_insert_with(|| {
                m.pos.push(if out { outer[i % n] } else { inner[i % n] }.extend(levels[l]));
                m.pos.len() as u32 - 1
            })
        });
        m.tri.push([id[0], id[1], id[2]]);
        m.tri.push([id[0], id[2], id[3]]);
    };
    for i in 0..n {
        for l in 0..rows {
            if !has(i, l) {
                continue;
            }
            let (a, b, t) = (i, i + 1, l + 1);
            quad([(true, a, l), (true, b, l), (true, b, t), (true, a, t)]);
            quad([(false, b, l), (false, a, l), (false, a, t), (false, b, t)]);
            if t == rows || !has(i, t) {
                quad([(true, a, t), (true, b, t), (false, b, t), (false, a, t)]);
            }
            if l == 0 || !has(i, l - 1) {
                quad([(true, b, l), (true, a, l), (false, a, l), (false, b, l)]);
            }
            if !has((i + n - 1) % n, l) {
                quad([(true, a, l), (true, a, t), (false, a, t), (false, a, l)]);
            }
            if !has((i + 1) % n, l) {
                quad([(true, b, t), (true, b, l), (false, b, l), (false, b, t)]);
            }
        }
    }
    m
}

/// 当て紙（穴あき）から、切り取る範囲を引く
fn cap(rings: &[Vec<DVec2>], minus: Option<[DVec2; 4]>, z0: f64, z1: f64) -> Mesh {
    let Some(cut) = minus else { return extrude(rings, z0, z1) };
    let subject: Vec<Vec<[f64; 2]>> = rings.iter().map(|r| r.iter().map(|p| p.to_array()).collect()).collect();
    let clip: Vec<[f64; 2]> = cut.iter().map(|p| p.to_array()).collect();
    let mut m = Mesh::default();
    for s in subject.overlay(&clip, OverlayRule::Difference, FillRule::EvenOdd) {
        let rings: Vec<Vec<DVec2>> = s.iter().map(|r| r.iter().map(|p| DVec2::from_array(*p)).collect()).collect();
        if rings.first().is_some_and(|r| r.len() > 2 && signed_area(r).abs() > 1e-6) {
            m.append(extrude(&rings, z0, z1));
        }
    }
    m
}

impl Form {
    fn hole(&self, k: f64) -> Option<Vec<DVec2>> {
        self.bore.map(|(c, r)| circle((r - self.gap * k).max(r * (1. - 0.5 * k)), SEGS).into_iter().map(|p| p + c).collect())
    }
    fn wall_z(&self) -> (f64, f64) {
        (self.z.0 - self.down * 0.5, self.z.1 + self.gap * 0.5)
    }
    fn cap_z(&self, end: bool) -> (f64, f64) {
        if end { (self.z.1 + self.gap * 0.5, self.z.1 + self.gap) } else { (self.z.0 - self.down, self.z.0 - self.down + self.gap * 0.5) }
    }
    fn cap_rings(&self) -> Vec<Vec<DVec2>> {
        // 穴の内側も包むときは、穴をふさがない
        std::iter::once(grow(&self.shape, self.gap)).chain(self.hole(1.)).collect()
    }
    fn bore_tube(&self) -> Option<Mesh> {
        let (z0, z1) = self.wall_z();
        Some(extrude(&[self.hole(0.5)?, self.hole(1.)?], z0, z1))
    }
    fn caps(&self, minus: impl Fn(bool) -> Option<[DVec2; 4]>) -> Mesh {
        let mut m = Mesh::default();
        for end in [false, true] {
            if self.cover[end as usize] {
                let (z0, z1) = self.cap_z(end);
                m.append(cap(&self.cap_rings(), minus(end), z0, z1));
            }
        }
        m
    }

    fn whole(&self) -> Mesh {
        let (z0, z1) = self.wall_z();
        let mut m = walls(&self.shape, self.gap, &[z0, z1], |_, _| true);
        m.append(self.caps(|_| None));
        m.append(self.bore_tube().unwrap_or_default());
        m
    }

    /// 手前の角を四角く切り取る
    fn corner(&self, r: &Reveal) -> Mesh {
        let c = Corner::new(self.axis, r);
        let (lo, hi) = self.extent();
        let a = r.amount.clamp(0.05, 0.95);
        // 角から a の割合だけ内側に入った点
        let near = DVec2::new(if c.dir.x > 0. { hi.x } else { lo.x }, if c.dir.y > 0. { hi.y } else { lo.y });
        let p = near - c.dir * (hi - lo) * a;
        let gone = |q: DVec2| (q.x - p.x) * c.dir.x > 0. && (q.y - p.y) * c.dir.y > 0.;
        let (z0, z1) = self.wall_z();
        let depth = (z1 - z0) * (a * 1.5).min(1.);
        let (levels, cut_row) = if depth >= (z1 - z0) * 0.999 {
            (vec![z0, z1], 0)
        } else if c.end {
            (vec![z0, z1 - depth, z1], 1)
        } else {
            (vec![z0, z0 + depth, z1], 0)
        };
        let shape = add_points(&add_points(&self.shape, |q| q.x - p.x), |q| q.y - p.y);
        let mid = |i: usize| (shape[i] + shape[(i + 1) % shape.len()]) / 2.;
        let mut m = walls(&shape, self.gap, &levels, |i, l| l != cut_row || !gone(mid(i)));
        let far = p + c.dir * (hi - lo) * 4.;
        m.append(self.caps(|end| (end == c.end).then_some([p, DVec2::new(far.x, p.y), far, DVec2::new(p.x, far.y)])));
        m.append(self.bore_tube().unwrap_or_default());
        m
    }

    /// 面ごとに、見せる・透かす・外す
    fn faces(&self, r: &Reveal) -> Paper {
        let state = |k: &str| r.faces.get(k).map_or("show", |s| s.as_str());
        let n = self.shape.len();
        let name = |i: usize| {
            let e = self.shape[(i + 1) % n] - self.shape[i];
            side_name(self.axis.to_world(DVec3::new(e.y, -e.x, 0.)))
        };
        let (z0, z1) = self.wall_z();
        let make = |want: &str| {
            let mut m = walls(&self.shape, self.gap, &[z0, z1], |i, _| state(name(i)) == want);
            for end in [false, true] {
                let dir = self.axis.dir() * if end { 1. } else { -1. };
                if self.cover[end as usize] && state(side_name(dir)) == want {
                    let (z0, z1) = self.cap_z(end);
                    m.append(extrude(&self.cap_rings(), z0, z1));
                }
            }
            if state("bore") == want {
                m.append(self.bore_tube().unwrap_or_default());
            }
            m
        };
        Paper { solid: make("show"), clear: make("clear") }
    }

    /// 巻き終わりと当て紙の角がめくれた姿
    fn peel(&self, r: &Reveal) -> Mesh {
        let c = Corner::new(self.axis, r);
        let a = r.amount.clamp(0.05, 0.95);
        let n = self.shape.len();
        // ── 外まわり：手前の角（巻き終わり）から、隣の角へ向かってはがす ──
        let start = (0..n).max_by(|i, j| self.shape[*i].dot(c.dir).total_cmp(&self.shape[*j].dot(c.dir))).unwrap_or(0);
        let toward = if self.axis == Axis::X { DVec2::new(c.dir.x, -c.dir.y) } else { DVec2::new(-c.dir.x, c.dir.y) };
        let ccw = c.dir.perp_dot(toward) > 0.;
        // はがす向きにそろえて並べ直す（先頭が巻き終わりの角）
        let mut path: Vec<DVec2> = (0..n).map(|k| self.shape[if ccw { (start + k) % n } else { (start + n - k) % n }]).collect();
        let total: f64 = (0..n).map(|i| path[i].distance(path[(i + 1) % n])).sum();
        let (lo, hi) = self.extent();
        let side = ((hi - lo) * (toward - c.dir) / 2.).length();
        let length = (total * a * 0.6).min(self.window.map_or(f64::INFINITY, |w| side * w * 0.98));
        let (mut left, mut gone) = (length, 0);
        for i in 0..n {
            let (p, q) = (path[i], path[(i + 1) % n]);
            let d = p.distance(q);
            if left < d - total * 1e-6 {
                gone = i + 1;
                if left > total * 1e-6 { path.insert(i + 1, p.lerp(q, left / d)) } else { gone = i.max(1) }
                break;
            }
            left -= d;
        }
        let m_len = path.len();
        let (end, after) = (path[gone % m_len], path[(gone + 1) % m_len]);
        let shape: Vec<DVec2> = if ccw { path } else { path.into_iter().rev().collect() };
        let removed = |i: usize| if ccw { i < gone } else { i != m_len - 1 && m_len - 2 - i < gone };
        let (z0, z1) = self.wall_z();
        let mut m = walls(&shape, self.gap, &[z0, z1], |i, _| !removed(i));
        // 残った紙の端から、外向きに丸まる帯
        let mut dir = (end - after).normalize_or_zero();
        let out = if ccw { DVec2::new(-dir.y, dir.x) } else { DVec2::new(dir.y, -dir.x) };
        let steps = 24;
        let turn = (if ccw { 1. } else { -1. }) * 1.35 * PI / steps as f64;
        let mut at = end + out * self.gap * 0.75;
        let half = self.gap * 0.25;
        let (mut one, mut two) = (vec![], vec![]);
        for _ in 0..=steps {
            let nrm = DVec2::new(-dir.y, dir.x);
            one.push(at + nrm * half);
            two.push(at - nrm * half);
            dir = DVec2::from_angle(turn).rotate(dir);
            at += dir * length * 0.9 / steps as f64;
        }
        two.reverse();
        one.extend(two);
        m.append(extrude(&[one], z0, z1));

        // ── 当て紙：手前の角から折り返す ──
        let normal = c.dir / SQRT_2;
        let along = |p: &DVec2| p.dot(normal);
        let outer = grow(&self.shape, self.gap);
        let top = outer.iter().map(along).fold(f64::NEG_INFINITY, f64::max);
        let low = outer.iter().map(along).fold(f64::INFINITY, f64::min);
        let mut fold = top - (top - low) * a * 0.9;
        if let Some((center, radius)) = self.bore {
            fold = fold.max(center.dot(normal) + radius);
        }
        let side = DVec2::new(-normal.y, normal.x);
        let big = (top - low) * 4.;
        let base = normal * fold;
        m.append(self.caps(|e| (e == c.end).then_some([base - side * big, base - side * big + normal * big, base + side * big + normal * big, base + side * big])));
        if self.cover[c.end as usize] {
            m.append(self.curl(&outer, normal, side, fold, top, c.end));
        }
        m.append(self.bore_tube().unwrap_or_default());
        m
    }

    /// 折り目 fold から先を、丸めて持ち上げた紙
    fn curl(&self, outer: &[DVec2], normal: DVec2, side: DVec2, fold: f64, top: f64, end: bool) -> Mesh {
        let (steps, depth) = (20usize, (top - fold) * 0.999);
        let radius = depth / (1.1 * PI);
        let (z0, z1) = self.cap_z(end);
        let up = if end { 1. } else { -1. };
        let mut m = Mesh::default();
        for i in 0..=steps {
            let d = depth * i as f64 / steps as f64;
            let line = fold + d;
            let mut span = (f64::INFINITY, f64::NEG_INFINITY);
            for k in 0..outer.len() {
                let (p, q) = (outer[k], outer[(k + 1) % outer.len()]);
                let (x, y) = (p.dot(normal) - line, q.dot(normal) - line);
                if x * y <= 0. && (x - y).abs() > 1e-12 {
                    let s = p.lerp(q, x / (x - y)).dot(side);
                    span = (span.0.min(s), span.1.max(s));
                }
            }
            let t = d / radius;
            let (sin, cos) = t.sin_cos();
            let centre = (fold + radius * sin, (z0 + z1) / 2. + up * radius * (1. - cos));
            for s in [span.0, span.1] {
                for k in [-1., 1.] {
                    let h = k * (z1 - z0) / 2.;
                    let p = normal * (centre.0 - sin * h) + side * s;
                    m.pos.push(p.extend(centre.1 + up * cos * h));
                }
            }
        }
        let mut quad = |a: usize, b: usize, c: usize, d: usize| {
            m.tri.push([a as u32, b as u32, c as u32]);
            m.tri.push([a as u32, c as u32, d as u32]);
        };
        for i in 0..steps {
            let (p, q) = (i * 4, i * 4 + 4);
            quad(p + 1, q + 1, q + 3, p + 3);
            quad(p, p + 2, q + 2, q);
            quad(p, q, q + 1, p + 1);
            quad(p + 2, p + 3, q + 3, q + 2);
        }
        let l = steps * 4;
        quad(0, 1, 3, 2);
        quad(l, l + 2, l + 3, l + 1);
        if m.volume_about(m.pos[0]) < 0. {
            m.tri.iter_mut().for_each(|t| t.swap(1, 2));
        }
        m
    }

    fn extent(&self) -> (DVec2, DVec2) {
        self.shape.iter().fold((DVec2::INFINITY, DVec2::NEG_INFINITY), |(l, h), p| (l.min(*p), h.max(*p)))
    }

    /// `r` が None なら、ふつうに包んだ姿。`lift` は持ち上げる高さ。
    pub fn paper(&self, r: Option<&Reveal>, lift: f64) -> Paper {
        let mode = r.map_or("none", |r| r.mode.as_str());
        let p = match (mode, r) {
            ("corner", Some(r)) => Paper { solid: self.corner(r), ..Default::default() },
            ("faces", Some(r)) => self.faces(r),
            ("peel", Some(r)) => Paper { solid: self.peel(r), ..Default::default() },
            _ => Paper { solid: self.whole(), ..Default::default() },
        };
        let place = |v: DVec3| self.axis.to_world(v) + DVec3::Y * lift;
        Paper { solid: p.solid.map(place), clear: p.clear.map(place) }
    }
}
