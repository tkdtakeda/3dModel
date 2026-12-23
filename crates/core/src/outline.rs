//! なぞった輪郭の確認と整形。
use crate::mesh::signed_area;
use crate::model::{Contours, Res, UserError};
use glam::DVec2;

fn cross_strict(a: DVec2, b: DVec2, c: DVec2, d: DVec2) -> bool {
    let o = |p: DVec2, q: DVec2, r: DVec2| (q - p).perp_dot(r - p);
    o(a, b, c) * o(a, b, d) < 0.0 && o(c, d, a) * o(c, d, b) < 0.0
}

fn contains(ring: &[DVec2], p: DVec2) -> bool {
    let mut inside = false;
    for i in 0..ring.len() {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        if (a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x {
            inside = !inside;
        }
    }
    inside
}

fn edges(r: &[DVec2]) -> impl Iterator<Item = (DVec2, DVec2)> + '_ {
    (0..r.len()).map(move |i| (r[i], r[(i + 1) % r.len()]))
}

fn crosses(a: &[DVec2], b: &[DVec2]) -> bool {
    edges(a).any(|(p, q)| edges(b).any(|(r, s)| cross_strict(p, q, r, s)))
}

pub fn check(contours: &Contours) -> Res<()> {
    let rings = crate::mesh::contours_to_rings(contours);
    let Some(outer) = rings.first() else {
        return Err(UserError::new("外側の輪郭がまだありません"));
    };
    for r in &rings {
        if r.len() < 3 || r.iter().any(|p| !p.is_finite()) || signed_area(r).abs() < 1e-3 {
            return Err(UserError::new("輪郭は 3 点以上で囲んでください"));
        }
        if crosses(r, r) {
            return Err(UserError::new("輪郭の線が交わっています。点を動かして、ねじれを直してください"));
        }
    }
    for (i, hole) in rings.iter().enumerate().skip(1) {
        if crosses(hole, outer) || !contains(outer, hole[0]) {
            return Err(UserError::new("穴が外側の輪郭からはみ出しています"));
        }
        for other in &rings[i + 1..] {
            if crosses(hole, other) || contains(hole, other[0]) || contains(other, hole[0]) {
                return Err(UserError::new("穴どうしが重なっています"));
            }
        }
    }
    Ok(())
}

/// 左右対称の輪郭から、中心線より右半分だけを取り出す（半径, 高さ）。
pub fn right_half(outer: &[[f64; 2]]) -> Vec<(f64, f64)> {
    let (lo, hi) = outer.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(l, h), p| (l.min(p[0]), h.max(p[0])));
    let c = (lo + hi) / 2.0;
    let mut out = vec![];
    for i in 0..outer.len() {
        let (a, b) = (outer[i], outer[(i + 1) % outer.len()]);
        let (ax, bx) = (a[0] - c, b[0] - c);
        if ax >= 0.0 {
            out.push((ax, a[1]));
        }
        if (ax < 0.0 && bx > 0.0) || (ax > 0.0 && bx < 0.0) {
            out.push((0.0, a[1] + (b[1] - a[1]) * ax / (ax - bx)));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_twisted_and_outside_holes() {
        let sq = vec![[0., 0.], [10., 0.], [10., 10.], [0., 10.]];
        assert!(check(&vec![sq.clone()]).is_ok());
        assert!(check(&vec![vec![[0., 0.], [10., 10.], [10., 0.], [0., 10.]]]).is_err());
        assert!(check(&vec![sq.clone(), vec![[20., 20.], [21., 20.], [21., 21.]]]).is_err());
        assert!(check(&vec![sq, vec![[4., 4.], [6., 4.], [6., 6.]]]).is_ok());
    }

    #[test]
    fn half_section_starts_on_axis() {
        let h = right_half(&[[0., 0.], [10., 0.], [10., 20.], [0., 20.]]);
        assert!(h.iter().all(|p| p.0 >= 0.0));
        assert_eq!(h.iter().filter(|p| p.0 == 0.0).count(), 2);
    }
}
