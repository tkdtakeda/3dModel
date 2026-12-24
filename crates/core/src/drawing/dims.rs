//! 自動で入れる寸法を選ぶ。どの線に何を書くかだけを決め、紙への描画は layout が行う。
use super::hlr::View;
use super::Body;
use crate::model::{fmt_mm, Part, Project};
use crate::shapes;
use glam::DVec3;

/// 区切りがこれより多いと寸法が読めなくなるので、全体寸法だけにする
const MAX_BREAKS: usize = 8;

/// 見える端の位置を小さい順に並べたもの。寸法線の区切りになる。
/// 小分けの包みは、いつも 1 つの塊とみなす（1 包みの大きさは部品表に出る）。
/// 穴の中に入れた袋などは外から見えないので、区切りにしない。
/// それでも多すぎるときは、まとめた部品も塊とみなす。
pub fn breaks(project: &Project, bodies: &[Body], coord: impl Fn(DVec3) -> f64) -> (Vec<f64>, bool) {
    let tucked = |i: usize, b: &Body| {
        let (lo, hi) = b.mesh.bounds();
        project.parts[i].kind == "box" && b.material && bodies.iter().any(|o| {
            let (a, z) = o.mesh.bounds();
            o.part.is_some_and(|k| k != i && project.parts[k].kind == "tube") && a.cmple(lo + 0.5).all() && z.cmpge(hi - 0.5).all()
        })
    };
    let ends = |merge: bool| {
        let mut spans: Vec<(Option<&str>, f64, f64)> = vec![];
        for (b, i) in bodies.iter().filter_map(|b| b.part.map(|i| (b, i))).filter(|(b, i)| !tucked(*i, b)) {
            let group = project.parts[i].group.as_deref().filter(|g| merge || project.wraps.iter().any(|w| w.set.as_deref() == Some(*g)));
            let (lo, hi) = b.mesh.bounds();
            let (lo, hi) = (coord(lo), coord(hi));
            match spans.iter_mut().find(|s| group.is_some() && s.0 == group) {
                Some(s) => (s.1, s.2) = (s.1.min(lo), s.2.max(hi)),
                None => spans.push((group, lo, hi)),
            }
        }
        let mut v: Vec<f64> = spans.iter().flat_map(|s| [s.1, s.2]).collect();
        v.sort_by(f64::total_cmp);
        v.dedup_by(|a, b| (*a - *b).abs() < 0.5);
        v
    };
    let v = ends(false);
    if v.len() <= MAX_BREAKS {
        return (v, false);
    }
    let v = ends(true);
    if v.len() <= MAX_BREAKS { (v, true) } else { (vec![v[0], v[v.len() - 1]], true) }
}

/// 丸い部品の直径の引き出し
pub struct Callout {
    pub center: (f64, f64),
    pub radius: f64,
    pub text: String,
}

fn axis_faces(p: &Part, view: View) -> bool {
    (p.quat() * DVec3::Y).dot(view.eye()).abs() > 1. - 1e-6
}

pub fn callouts(project: &Project, bodies: &[Body], view: View) -> Vec<Callout> {
    let mut found: Vec<(f64, f64, usize, (f64, f64))> = vec![];
    for p in bodies.iter().filter_map(|b| b.part).map(|i| &project.parts[i]) {
        let Ok((s, params)) = shapes::resolve(&p.kind, &p.params, &p.contours) else { continue };
        let Some(r) = s.round(&params) else { continue };
        if !axis_faces(p, view) {
            continue;
        }
        let c = view.apply(DVec3::from_array(p.pos));
        match found.iter_mut().find(|f| (f.0 - r.outer).abs() < 0.05 && (f.1 - r.inner).abs() < 0.05) {
            Some(f) => f.2 += 1,
            None => found.push((r.outer, r.inner, 1, (c.x, c.y))),
        }
    }
    let mut out = vec![];
    for (outer, inner, n, center) in found.into_iter().take(3) {
        let times = if n > 1 { format!("{n}× ") } else { String::new() };
        let label = if inner > 0. { "外径" } else { "直径" };
        out.push(Callout { center, radius: outer / 2., text: format!("{times}{label} φ{}", fmt_mm(outer)) });
        if inner > 0. {
            out.push(Callout { center, radius: inner / 2., text: format!("{times}内径 φ{}", fmt_mm(inner)) });
        }
    }
    out
}

/// 利用者が「はかる」で付けた寸法のうち、この向きで実長に見えるもの
pub fn measured(project: &Project, view: View) -> Vec<(usize, [f64; 4], String)> {
    project
        .measures
        .iter()
        .enumerate()
        .filter_map(|(i, m)| {
            let (a, b) = (DVec3::from_array(m.a), DVec3::from_array(m.b));
            let (p, q) = (view.apply(a), view.apply(b));
            let real = a.distance(b);
            let seen = p.truncate().distance(q.truncate());
            (real > 0.05 && seen > real * 0.999).then(|| (i, [p.x, p.y, q.x, q.y], fmt_mm(real)))
        })
        .collect()
}
