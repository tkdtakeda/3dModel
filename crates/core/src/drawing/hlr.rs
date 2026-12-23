//! 陰線処理：見える線と隠れた線を分ける。
//!
//! 各辺について「手前の三角形に覆われる区間」を式で求め、残りを見える線とする。
use crate::mesh::Mesh;
use glam::DVec3;

/// 見る向き。right × up = 見る人の側。
#[derive(Clone, Copy)]
pub struct View {
    pub right: DVec3,
    pub up: DVec3,
}

impl View {
    pub fn front() -> Self {
        Self { right: DVec3::X, up: DVec3::Y }
    }
    pub fn top() -> Self {
        Self { right: DVec3::X, up: DVec3::NEG_Z }
    }
    pub fn right_side() -> Self {
        Self { right: DVec3::NEG_Z, up: DVec3::Y }
    }
    /// 等角図（右手前の上から）
    pub fn iso() -> Self {
        let eye = DVec3::new(1., 1., 1.).normalize();
        let right = DVec3::Y.cross(eye).normalize();
        Self { right, up: eye.cross(right) }
    }
    pub fn eye(&self) -> DVec3 {
        self.right.cross(self.up)
    }
    pub fn apply(&self, p: DVec3) -> DVec3 {
        DVec3::new(p.dot(self.right), p.dot(self.up), p.dot(self.eye()))
    }
}

pub type Seg = [f64; 4];

#[derive(Default)]
pub struct Lines {
    pub visible: Vec<Seg>,
    pub hidden: Vec<Seg>,
}

struct Tri {
    p: [DVec3; 3],
    n: DVec3,
    lo: DVec3,
    hi: DVec3,
}

/// 三角形を x 方向の区切りに振り分け、比べる相手を減らす
struct Index {
    tris: Vec<Tri>,
    bins: Vec<Vec<u32>>,
    x0: f64,
    step: f64,
}

const BINS: usize = 96;

impl Index {
    fn new(meshes: &[&Mesh]) -> Self {
        let mut tris = vec![];
        for m in meshes {
            for t in &m.tri {
                let n = m.normal(t);
                // 立体は閉じているので、手前を向く面だけで隠れ方が決まる
                if n.z > 1e-4 {
                    let p = t.map(|i| m.pos[i as usize]);
                    tris.push(Tri { p, n, lo: p[0].min(p[1]).min(p[2]), hi: p[0].max(p[1]).max(p[2]) });
                }
            }
        }
        let x0 = tris.iter().map(|t| t.lo.x).fold(f64::INFINITY, f64::min);
        let x1 = tris.iter().map(|t| t.hi.x).fold(f64::NEG_INFINITY, f64::max);
        let step = ((x1 - x0) / BINS as f64).max(1e-9);
        let mut s = Self { tris, bins: vec![vec![]; BINS], x0, step };
        for i in 0..s.tris.len() {
            let (a, b) = (s.bin(s.tris[i].lo.x), s.bin(s.tris[i].hi.x));
            for bin in &mut s.bins[a..=b] {
                bin.push(i as u32);
            }
        }
        s
    }
    fn bin(&self, x: f64) -> usize {
        (((x - self.x0) / self.step).max(0.) as usize).min(BINS - 1)
    }
}

/// a + b·s ≥ 0 となる範囲へ区間を狭める
fn clip(range: &mut (f64, f64), at0: f64, at1: f64) {
    let d = at1 - at0;
    if d.abs() < 1e-12 {
        if at0 < 0. {
            *range = (1., 0.);
        }
    } else if d > 0. {
        range.0 = range.0.max(-at0 / d);
    } else {
        range.1 = range.1.min(-at0 / d);
    }
}

fn covered(a: DVec3, b: DVec3, t: &Tri, eps: f64) -> Option<(f64, f64)> {
    let mut r = (0., 1.);
    for k in 0..3 {
        let (p, q) = (t.p[k].truncate(), t.p[(k + 1) % 3].truncate());
        let e = (q - p).normalize_or_zero();
        clip(&mut r, e.perp_dot(a.truncate() - p) + eps, e.perp_dot(b.truncate() - p) + eps);
        if r.0 >= r.1 {
            return None;
        }
    }
    let above = |v: DVec3| t.p[0].z - (t.n.x * (v.x - t.p[0].x) + t.n.y * (v.y - t.p[0].y)) / t.n.z - v.z;
    let depth_eps = eps * 100.;
    clip(&mut r, above(a) - depth_eps, above(b) - depth_eps);
    (r.0 < r.1).then_some(r)
}

pub struct Scene {
    meshes: Vec<Mesh>,
    index: Index,
    view: View,
    eps: f64,
}

impl Scene {
    pub fn new(meshes: &[&Mesh], view: View) -> Self {
        let meshes: Vec<Mesh> = meshes.iter().map(|m| (*m).clone().map(|p| view.apply(p))).collect();
        let size = meshes.iter().filter(|m| !m.pos.is_empty()).map(|m| { let (l, h) = m.bounds(); (h - l).max_element() }).fold(1., f64::max);
        let index = Index::new(&meshes.iter().collect::<Vec<_>>());
        Self { meshes, index, view, eps: size * 1e-7 }
    }

    pub fn lines(&self) -> Lines {
        let mut out = Lines::default();
        let mut stamp = vec![u32::MAX; self.index.tris.len()];
        let mut id = 0u32;
        for m in &self.meshes {
            for e in m.edges() {
                let front = |n: &DVec3| n.z > 1e-9;
                let outline = e.normals.len() == 2 && front(&e.normals[0]) != front(&e.normals[1]);
                if !outline && !e.is_crease() {
                    continue;
                }
                let (a, b) = (m.pos[e.a as usize], m.pos[e.b as usize]);
                let len = a.truncate().distance(b.truncate());
                if len < self.eps * 100. {
                    continue;
                }
                id += 1;
                self.split(a, b, len, id, &mut stamp, &mut out);
            }
        }
        out
    }

    fn split(&self, a: DVec3, b: DVec3, len: f64, id: u32, stamp: &mut [u32], out: &mut Lines) {
        let (lo, hi) = (a.min(b), a.max(b));
        let mut spans: Vec<(f64, f64)> = vec![];
        for bin in &self.index.bins[self.index.bin(lo.x)..=self.index.bin(hi.x)] {
            for &i in bin {
                if std::mem::replace(&mut stamp[i as usize], id) == id {
                    continue;
                }
                let t = &self.index.tris[i as usize];
                if t.hi.z <= lo.z || t.hi.y < lo.y || t.lo.y > hi.y || t.hi.x < lo.x || t.lo.x > hi.x {
                    continue;
                }
                spans.extend(covered(a, b, t, self.eps));
            }
        }
        spans.sort_by(|p, q| p.0.total_cmp(&q.0));
        let tol = (self.eps * 50. / len).min(0.01);
        let mut put = |s: f64, e: f64, hidden: bool| {
            if e - s > tol {
                let (p, q) = (a.lerp(b, s), a.lerp(b, e));
                (if hidden { &mut out.hidden } else { &mut out.visible }).push([p.x, p.y, q.x, q.y]);
            }
        };
        let mut at = 0.;
        for (s, e) in spans {
            if s > at + tol {
                put(at, s, false);
                at = s;
            }
            if e > at {
                put(at, e, true);
                at = e;
            }
        }
        put(at, 1., false);
    }

    /// 何も隠さない立体（透かした紙）の、見える線
    pub fn overlay(&self, meshes: &[&Mesh]) -> Vec<Seg> {
        let mut out = Lines::default();
        let mut stamp = vec![u32::MAX; self.index.tris.len()];
        let mut id = 0;
        for m in meshes {
            let m = (*m).clone().map(|p| self.view.apply(p));
            for e in m.edges().iter().filter(|e| e.is_crease()) {
                let (a, b) = (m.pos[e.a as usize], m.pos[e.b as usize]);
                let len = a.truncate().distance(b.truncate());
                if len > self.eps * 100. {
                    id += 1;
                    self.split(a, b, len, id, &mut stamp, &mut out);
                }
            }
        }
        out.visible
    }

    /// 部品番号の引き出し線を付ける、見えている点。完全に隠れていれば None。
    pub fn visible_spot(&self, body: usize) -> Option<(f64, f64)> {
        let m = &self.meshes[body];
        let area = |t: &[u32; 3]| {
            let [a, b, c] = t.map(|i| m.pos[i as usize].truncate());
            (b - a).perp_dot(c - a)
        };
        let mut order: Vec<&[u32; 3]> = m.tri.iter().filter(|t| m.normal(t).z > 1e-3).collect();
        order.sort_by(|p, q| area(q).total_cmp(&area(p)));
        order.iter().take(300).find_map(|t| {
            let [a, b, c] = t.map(|i| m.pos[i as usize]);
            let c = (a + b + c) / 3.;
            let hidden = self.index.bins[self.index.bin(c.x)].iter().any(|&i| {
                covered(c, c + DVec3::X * self.eps * 200., &self.index.tris[i as usize], self.eps).is_some()
            });
            (!hidden).then_some((c.x, c.y))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::{cuboid, revolve};

    fn total(s: &[Seg]) -> f64 {
        s.iter().map(|l| ((l[0] - l[2]).powi(2) + (l[1] - l[3]).powi(2)).sqrt()).sum()
    }

    #[test]
    fn box_behind_box_is_hidden() {
        let front = cuboid(DVec3::new(0., 0., 50.), DVec3::splat(100.));
        let back = cuboid(DVec3::new(0., 0., -50.), DVec3::splat(40.));
        let l = Scene::new(&[&front, &back], View::front()).lines();
        // 見えるのは手前の箱の 4 辺だけ
        assert!(l.visible.iter().all(|s| s.iter().any(|v| (v.abs() - 50.).abs() < 1e-6)));
        assert!((total(&l.visible) - 400.).abs() < 1.);
    }

    #[test]
    fn half_covered_edge_is_cut_at_the_boundary() {
        let front = cuboid(DVec3::new(-50., 0., 50.), DVec3::new(100., 300., 10.));
        let back = cuboid(DVec3::ZERO, DVec3::new(200., 100., 10.));
        let l = Scene::new(&[&front, &back], View::front()).lines();
        let top: f64 = l.visible.iter().filter(|s| (s[1] - 50.).abs() < 1e-6 && (s[3] - 50.).abs() < 1e-6).map(|s| (s[2] - s[0]).abs()).fold(0., f64::max);
        assert!((top - 100.).abs() < 0.01, "{top}");
    }

    #[test]
    fn standing_cylinder_looks_like_a_rectangle() {
        let c = revolve(&[(0., -50.), (30., -50.), (30., 50.), (0., 50.)]);
        let l = Scene::new(&[&c], View::front()).lines();
        let (x0, x1) = l.visible.iter().fold((0f64, 0f64), |(a, b), s| (a.min(s[0]).min(s[2]), b.max(s[0]).max(s[2])));
        assert!((x0 + 30.).abs() < 1e-9 && (x1 - 30.).abs() < 1e-9);
        assert!(l.visible.iter().all(|s| (s[1].abs() - 50.).abs() < 1e-6 || (s[0].abs() - 30.).abs() < 1e-6));
    }
}
