//! 三角形の集まりとしての立体と、その作り方（回転体・押し出し・箱）。
use crate::model::Contours;
use glam::{DVec2, DVec3};
use serde::Serialize;
use std::collections::HashMap;

/// 円の分割数。4 の倍数にして、外径の両端に必ず頂点を置く。
pub const SEGS: usize = 96;
/// これより折れ曲がった辺を「稜線」として線を引く
const CREASE_DEG: f64 = 20.0;

#[derive(Clone, Debug, Default)]
pub struct Mesh {
    pub pos: Vec<DVec3>,
    pub tri: Vec<[u32; 3]>,
}

/// 画面へ渡す形
#[derive(Serialize)]
pub struct MeshOut {
    pub positions: Vec<f64>,
    pub indices: Vec<u32>,
    pub edges: Vec<f64>,
    pub min: [f64; 3],
    pub max: [f64; 3],
}

pub struct Edge {
    pub a: u32,
    pub b: u32,
    pub normals: Vec<DVec3>,
}

impl Edge {
    pub fn is_crease(&self) -> bool {
        match self.normals.as_slice() {
            [n, m] => n.dot(*m) < CREASE_DEG.to_radians().cos(),
            _ => true,
        }
    }
}

impl Mesh {
    pub fn append(&mut self, other: Mesh) {
        let base = self.pos.len() as u32;
        self.pos.extend(other.pos);
        self.tri.extend(other.tri.into_iter().map(|t| t.map(|i| i + base)));
    }

    pub fn map(mut self, f: impl Fn(DVec3) -> DVec3) -> Mesh {
        for p in &mut self.pos {
            *p = f(*p);
        }
        self
    }

    pub fn bounds(&self) -> (DVec3, DVec3) {
        bounds_of(&self.pos)
    }

    pub fn normal(&self, t: &[u32; 3]) -> DVec3 {
        let [a, b, c] = t.map(|i| self.pos[i as usize]);
        (b - a).cross(c - a).normalize_or_zero()
    }

    /// 符号付き体積。閉じていて外向きなら正になる。
    pub fn volume(&self) -> f64 {
        self.volume_about(DVec3::ZERO)
    }

    /// `o` を基準にした体積。薄く、原点から遠い形でも誤差が出にくい。
    pub fn volume_about(&self, o: DVec3) -> f64 {
        self.tri
            .iter()
            .map(|t| {
                let [a, b, c] = t.map(|i| self.pos[i as usize] - o);
                a.dot(b.cross(c)) / 6.0
            })
            .sum()
    }

    pub fn edges(&self) -> Vec<Edge> {
        let mut index: HashMap<(u32, u32), usize> = HashMap::new();
        let mut out: Vec<Edge> = vec![];
        for t in &self.tri {
            let n = self.normal(t);
            for k in 0..3 {
                let (a, b) = (t[k], t[(k + 1) % 3]);
                let key = (a.min(b), a.max(b));
                let i = *index.entry(key).or_insert_with(|| {
                    out.push(Edge { a: key.0, b: key.1, normals: vec![] });
                    out.len() - 1
                });
                out[i].normals.push(n);
            }
        }
        out
    }

    pub fn to_out(&self) -> MeshOut {
        let (min, max) = self.bounds();
        let mut edges = vec![];
        for e in self.edges().iter().filter(|e| e.is_crease()) {
            edges.extend(self.pos[e.a as usize].to_array());
            edges.extend(self.pos[e.b as usize].to_array());
        }
        MeshOut {
            positions: self.pos.iter().flat_map(|p| p.to_array()).collect(),
            indices: self.tri.iter().flatten().copied().collect(),
            edges,
            min: min.to_array(),
            max: max.to_array(),
        }
    }
}

pub fn bounds_of(points: &[DVec3]) -> (DVec3, DVec3) {
    points.iter().fold((DVec3::splat(f64::INFINITY), DVec3::splat(f64::NEG_INFINITY)), |(lo, hi), p| {
        (lo.min(*p), hi.max(*p))
    })
}

pub fn circle(r: f64, segs: usize) -> Vec<DVec2> {
    (0..segs)
        .map(|i| {
            let a = std::f64::consts::TAU * i as f64 / segs as f64;
            DVec2::new(r * a.cos(), r * a.sin())
        })
        .collect()
}

/// 断面（半径, 高さ）の閉じた輪を Y 軸まわりに回す。半径 0 の点は 1 頂点にまとめる。
pub fn revolve(profile: &[(f64, f64)]) -> Mesh {
    let mut m = Mesh::default();
    let ring = circle(1.0, SEGS);
    let rows: Vec<Vec<u32>> = profile
        .iter()
        .map(|&(r, y)| {
            let base = m.pos.len() as u32;
            if r.abs() < 1e-9 {
                m.pos.push(DVec3::new(0.0, y, 0.0));
                vec![base; SEGS]
            } else {
                m.pos.extend(ring.iter().map(|c| DVec3::new(c.x * r, y, -c.y * r)));
                (0..SEGS as u32).map(|i| base + i).collect()
            }
        })
        .collect();
    for i in 0..rows.len() {
        let (lo, hi) = (&rows[i], &rows[(i + 1) % rows.len()]);
        for k in 0..SEGS {
            let n = (k + 1) % SEGS;
            for t in [[lo[k], lo[n], hi[n]], [lo[k], hi[n], hi[k]]] {
                if t[0] != t[1] && t[1] != t[2] && t[2] != t[0] {
                    m.tri.push(t);
                }
            }
        }
    }
    if m.volume() < 0.0 {
        m.tri.iter_mut().for_each(|t| t.swap(1, 2));
    }
    m
}

pub fn signed_area(p: &[DVec2]) -> f64 {
    (0..p.len()).map(|i| p[i].perp_dot(p[(i + 1) % p.len()])).sum::<f64>() / 2.0
}

/// XY 平面の輪郭（先頭が外形、残りは穴）を Z 方向に z0〜z1 まで押し出す。
pub fn extrude(rings: &[Vec<DVec2>], z0: f64, z1: f64) -> Mesh {
    let rings: Vec<Vec<DVec2>> = rings
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let mut r = r.clone();
            if (signed_area(&r) > 0.0) != (i == 0) {
                r.reverse();
            }
            r
        })
        .collect();
    let flat: Vec<DVec2> = rings.iter().flatten().copied().collect();
    let coords: Vec<f64> = flat.iter().flat_map(|p| [p.x, p.y]).collect();
    let mut holes = vec![];
    let mut at = 0;
    for r in &rings[..rings.len() - 1] {
        at += r.len();
        holes.push(at);
    }
    let ears = earcutr::earcut(&coords, &holes, 2).unwrap_or_default();
    let n = flat.len() as u32;
    let mut m = Mesh::default();
    m.pos.extend(flat.iter().map(|p| p.extend(z0)));
    m.pos.extend(flat.iter().map(|p| p.extend(z1)));
    for t in ears.chunks_exact(3) {
        let [a, b, c] = [t[0], t[1], t[2]];
        let ccw = (flat[b] - flat[a]).perp_dot(flat[c] - flat[a]) > 0.0;
        let (a, b, c) = if ccw { (a as u32, b as u32, c as u32) } else { (a as u32, c as u32, b as u32) };
        m.tri.push([a + n, b + n, c + n]);
        m.tri.push([a, c, b]);
    }
    let mut base = 0u32;
    for r in &rings {
        let len = r.len() as u32;
        for k in 0..len {
            let (a, b) = (base + k, base + (k + 1) % len);
            m.tri.push([a, b, b + n]);
            m.tri.push([a, b + n, a + n]);
        }
        base += len;
    }
    m
}

pub fn contours_to_rings(c: &Contours) -> Vec<Vec<DVec2>> {
    c.iter().map(|r| r.iter().map(|p| DVec2::from_array(*p)).collect()).collect()
}

/// Z 向きの立体を Y 向き（上向き）に起こす
pub fn z_to_y(p: DVec3) -> DVec3 {
    DVec3::new(p.x, p.z, -p.y)
}

pub fn cuboid(center: DVec3, size: DVec3) -> Mesh {
    let h = size / 2.0;
    let ring = vec![DVec2::new(-h.x, -h.y), DVec2::new(h.x, -h.y), DVec2::new(h.x, h.y), DVec2::new(-h.x, h.y)];
    extrude(&[ring], -h.z, h.z).map(|p| p + center)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solids_are_closed_and_outward() {
        let tube = revolve(&[(250.0, -500.0), (500.0, -500.0), (500.0, 500.0), (250.0, 500.0)]);
        let exact = std::f64::consts::PI * (500f64.powi(2) - 250f64.powi(2)) * 1000.0;
        assert!((tube.volume() / exact - 1.0).abs() < 0.002);
        assert!(tube.edges().iter().all(|e| e.normals.len() == 2));
        let b = cuboid(DVec3::new(5.0, 6.0, 7.0), DVec3::new(10.0, 20.0, 30.0));
        assert!((b.volume() - 6000.0).abs() < 1e-6);
        assert_eq!(b.edges().iter().filter(|e| e.is_crease()).count(), 12);
    }

    #[test]
    fn extrude_with_hole_ignores_input_winding() {
        let mut outer = vec![DVec2::new(0., 0.), DVec2::new(100., 0.), DVec2::new(100., 100.), DVec2::new(0., 100.)];
        let hole = vec![DVec2::new(40., 40.), DVec2::new(60., 40.), DVec2::new(60., 60.), DVec2::new(40., 60.)];
        for _ in 0..2 {
            let m = extrude(&[outer.clone(), hole.clone()], 0.0, 10.0);
            assert!((m.volume() - 96000.0).abs() < 1e-6);
            assert!(m.edges().iter().all(|e| e.normals.len() == 2));
            outer.reverse();
        }
    }
}
