//! 仕上げに掛けるもの：バンドと、かぶせるビニール。荷の形に沿わせ、必要な長さ・大きさを出す。
use crate::bom;
use crate::mesh::{bounds_of, extrude, Mesh};
use crate::model::{fmt_mm, Material, Part, Res, UserError, Wrap};
use crate::shapes;
use crate::wrap::{self, grow, hull, perimeter, Axis};
use glam::{DVec2, DVec3};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finish {
    pub id: String,
    pub name: String,
    /// "band" | "cover"
    pub kind: String,
    /// 相手："all"（全部）| "load"（製品だけ）| "pick"（`targets` の部品）
    pub scope: String,
    #[serde(default)]
    pub targets: Vec<String>,
    // ── バンド ──
    /// "over"（縦に一周）| "girth"（胴回り）| "bore"（穴を通す）
    pub way: String,
    /// 縦に一周する向き："x"（左右）| "z"（前後）| "both"
    pub dir: String,
    pub count: u32,
    /// 均等に並べるときの、端からの距離
    pub margin: f64,
    /// 1 本ずつ決めた位置（端からの距離）。本数と合わなければ均等に並べる。
    #[serde(default)]
    pub places: Vec<f64>,
    /// 積んだ物を 1 個ずつ締める
    pub each: bool,
    /// 穴を通す 1 本目の角度
    pub angle: f64,
    pub width: f64,
    pub thickness: f64,
    /// 締め代・重ね代
    pub overlap: f64,
    // ── ビニール ──
    /// 荷とのゆとり（片側）
    pub ease: f64,
    /// すそ："load"（荷の底）| "floor"（台の底）| "height"（`hem_at` の高さ）
    pub hem: String,
    pub hem_at: f64,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub sample: bool,
    pub material: Material,
}

/// 同じ寸法のものをまとめた 1 種類
pub struct Piece {
    pub size: String,
    pub count: u32,
    pub mesh: Mesh,
}
#[derive(Default)]
pub struct Finished {
    pub pieces: Vec<Piece>,
    pub notes: Vec<String>,
    pub warnings: Vec<String>,
    /// 1 本ずつ位置を決めるときの、並べられる長さ
    pub room: f64,
    /// 均等に並べたときの位置
    pub places: Vec<f64>,
}

impl Finish {
    /// 相手の部品。胴回りと穴は製品に沿わせるもので、台や蓋には巻かない。
    pub fn pick<'a>(&self, parts: &'a [Part]) -> Vec<&'a Part> {
        let load = self.scope == "load" || self.scope == "all" && self.kind == "band" && self.way != "over";
        parts.iter().filter(|p| if self.scope == "pick" { self.targets.contains(&p.id) } else { !load || p.material.is_none() }).collect()
    }
    fn check(&self) -> Res<()> {
        let mut rules = vec![("thickness", "厚み", self.thickness, 0.01, 50.)];
        if self.kind == "band" {
            rules.extend([("width", "バンドの幅", self.width, 1., 500.), ("overlap", "重ね代", self.overlap, 0., 10_000.), ("margin", "端からの距離", self.margin, 0., 100_000.)]);
            if self.count == 0 || self.count > 50 { return Err(UserError::at("count", "本数は 1〜50 本にしてください")) }
        } else {
            rules.extend([("ease", "ゆとり", self.ease, 0., 5_000.), ("hemAt", "すその高さ", self.hem_at, 0., 100_000.)]);
        }
        for (key, label, v, lo, hi) in rules {
            if !(lo..=hi).contains(&v) { return Err(UserError::at(key, format!("{label}は {lo}〜{hi} mm で入れてください"))) }
        }
        Ok(())
    }
    /// 両端 `lo`〜`hi` の中での位置
    fn spots(&self, lo: f64, hi: f64) -> Res<Vec<f64>> {
        let (n, half) = (self.count as usize, self.width / 2.);
        if self.places.len() == n {
            if let Some(v) = self.places.iter().find(|v| !(0.0..=hi - lo).contains(*v)) {
                return Err(UserError::at("places", format!("位置 {} は、荷の端（{}）の外です", fmt_mm(*v), fmt_mm(hi - lo))));
            }
            return Ok(self.places.iter().map(|v| (lo + v).clamp((lo + half).min(hi), (hi - half).max(lo))).collect());
        }
        if n == 1 { return Ok(vec![(lo + hi) / 2.]) }
        let m = self.margin.max(half);
        if m * 2. >= hi - lo {
            return Err(UserError::at("margin", format!("端からの距離は {} より小さくしてください", fmt_mm((hi - lo) / 2.))));
        }
        Ok((0..n).map(|i| lo + m + (hi - lo - m * 2.) * i as f64 / (n - 1) as f64).collect())
    }
}

/// 平面 z = `at` での切り口の点
fn slice(meshes: &[Mesh], at: f64) -> Vec<DVec2> {
    let mut out = vec![];
    for m in meshes {
        for t in &m.tri {
            let v = t.map(|i| m.pos[i as usize]);
            for k in 0..3 {
                let (a, b) = (v[k], v[(k + 1) % 3]);
                if (a.z - at) * (b.z - at) <= 0. && a.z != b.z {
                    out.push(a.lerp(b, (at - a.z) / (b.z - a.z)).truncate());
                }
            }
        }
    }
    out
}

struct Bands<'a> {
    f: &'a Finish,
    /// 包紙の外に出すすき間
    skin: f64,
    /// （長さ, 本数, 形）
    out: Vec<(f64, u32, Mesh)>,
}
impl Bands<'_> {
    /// `path` にぴんと張った 1 本。`to` で形を世界座標へ移す。
    fn add(&mut self, path: Vec<DVec2>, to: impl Fn(DVec3) -> DVec3) {
        let length = (perimeter(&path) + self.f.overlap - 1e-6).ceil();
        let half = self.f.width / 2.;
        let inner = grow(&path, self.skin);
        // 薄すぎて見えなくならない厚みで描く（長さの計算には使わない）
        let outer = grow(&path, self.skin + self.f.thickness.max(1.5));
        let mut m = extrude(&[outer, inner], -half, half).map(to);
        let c = m.pos.first().copied().unwrap_or_default();
        if m.volume_about(c) < 0. { m.tri.iter_mut().for_each(|t| t.swap(1, 2)) }
        match self.out.iter_mut().find(|o| o.0 == length) {
            Some(o) => { o.1 += 1; o.2.append(m) }
            None => self.out.push((length, 1, m)),
        }
    }
}

fn local(parts: &[&Part], axis: Axis) -> Res<Vec<Mesh>> {
    parts.iter().map(|p| Ok(shapes::part_mesh(p)?.map(|v| axis.to_local(v)))).collect()
}
fn extent(m: &[Mesh]) -> (DVec3, DVec3) {
    bounds_of(&m.iter().flat_map(|m| m.pos.iter().copied()).collect::<Vec<_>>())
}

fn bands(f: &Finish, parts: &[&Part], skin: f64) -> Res<Finished> {
    let mut b = Bands { f, skin, out: vec![] };
    let mut done = Finished::default();
    let mut missed = 0;
    let mut loops = |b: &mut Bands, parts: &[&Part], axis: Axis| -> Res<()> {
        let meshes = local(parts, axis)?;
        let (lo, hi) = extent(&meshes);
        let spots = f.spots(lo.z, hi.z)?;
        (done.room, done.places) = (hi.z - lo.z, spots.iter().map(|v| v - lo.z).collect());
        for at in spots {
            let edge = f.width / 2.;
            let pts: Vec<DVec2> = [-edge, 0., edge].iter().flat_map(|d| slice(&meshes, (at + d).clamp(lo.z + 1e-3, hi.z - 1e-3))).collect();
            let path = hull(pts);
            if path.len() < 3 { missed += 1; continue }
            b.add(path, |v| axis.to_world(DVec3::new(v.x, v.y, v.z + at)));
        }
        Ok(())
    };
    match f.way.as_str() {
        "girth" => {
            let axis_of = |p: &Part| wrap::round_axis(p).unwrap_or(Axis::Y);
            if f.each { for p in parts { loops(&mut b, &[*p], axis_of(p))? } } else { loops(&mut b, parts, axis_of(parts[0]))? }
        }
        "bore" => {
            // 穴の中心がそろった物は、積んだまま 1 本で通す
            let mut stacks: Vec<(Axis, DVec2, Vec<(&Part, f64, f64)>)> = vec![];
            for p in parts {
                let (s, params) = shapes::resolve(&p.kind, &p.params, &p.contours)?;
                let (Some(r), Some(axis)) = (s.round(&params), wrap::round_axis(p)) else { continue };
                if r.inner <= 0. { continue }
                let c = axis.to_local(DVec3::from_array(p.pos)).truncate();
                match stacks.iter_mut().find(|s| !f.each && s.0 == axis && s.1.distance(c) < 1.) {
                    Some(s) => s.2.push((p, r.inner / 2., r.outer / 2.)),
                    None => stacks.push((axis, c, vec![(p, r.inner / 2., r.outer / 2.)])),
                }
            }
            if stacks.is_empty() { return Err(UserError::new("穴のある部品がありません。穴の開いたコイルなどに使えます")) }
            for (axis, c, list) in stacks {
                let (lo, hi) = extent(&local(&list.iter().map(|l| l.0).collect::<Vec<_>>(), axis)?);
                let r0 = list.iter().map(|l| l.1).fold(f64::INFINITY, f64::min);
                let r1 = list.iter().map(|l| l.2).fold(0., f64::max);
                for i in 0..f.count {
                    let u = DVec2::from_angle((f.angle + 360. * i as f64 / f.count as f64).to_radians());
                    let path = vec![DVec2::new(r0, lo.z), DVec2::new(r1, lo.z), DVec2::new(r1, hi.z), DVec2::new(r0, hi.z)];
                    b.add(path, |v| axis.to_world((c + u * v.x + u.perp() * v.z).extend(v.y)));
                }
            }
        }
        _ => {
            if f.dir != "z" { loops(&mut b, parts, Axis::Z)? }
            if f.dir != "x" { loops(&mut b, parts, Axis::X)? }
        }
    }
    if missed > 0 { done.warnings.push(format!("{missed} 本は、荷のない位置に当たるため掛けていません")) }
    if b.out.is_empty() { return Err(UserError::at("margin", "その位置には掛ける物がありません。位置を変えてください")) }
    b.out.sort_by(|a, c| c.0.total_cmp(&a.0));
    done.notes.push(format!("長さ＝締める所の周長＋重ね代 {} mm。留め具は「資材」で足せます。", fmt_mm(f.overlap)));
    done.pieces = b.out.into_iter().map(|(l, count, mesh)| Piece { size: format!("幅{} 長さ{}", fmt_mm(f.width), fmt_mm(l)), count, mesh }).collect();
    Ok(done)
}

fn cover(f: &Finish, parts: &[&Part], skin: f64) -> Res<Finished> {
    let meshes = local(parts, Axis::Y)?;
    let (lo, hi) = extent(&meshes);
    let hem = match f.hem.as_str() {
        "height" => f.hem_at,
        "load" => {
            let load: Vec<&Part> = parts.iter().copied().filter(|p| p.material.is_none()).collect();
            if load.is_empty() { lo.z } else { extent(&local(&load, Axis::Y)?).0.z }
        }
        _ => lo.z,
    };
    if hem >= hi.z - 1. { return Err(UserError::at("hemAt", format!("すそは、荷の上端（{}）より低くしてください", fmt_mm(hi.z)))) }
    // すそがちょうど台の上面のとき、台の広さは含めない。袋は筒なので、すそより上でいちばん広い所に合わせる
    let mut pts: Vec<DVec2> = slice(&meshes, hem + 0.01);
    pts.extend(meshes.iter().flat_map(|m| &m.pos).filter(|v| v.z > hem + 0.01).map(|v| v.truncate()));
    let base = hull(pts);
    let ring = grow(&base, f.ease);
    let size = ring.iter().fold((DVec2::INFINITY, DVec2::NEG_INFINITY), |a, p| (a.0.min(*p), a.1.max(*p)));
    let (w, d) = (size.1.x - size.0.x, size.1.y - size.0.y);
    // 円を多角形で表すための、ごくわずかなふくらみは切り上げない
    let up = |v: f64| (v - 0.1).ceil();
    let height = hi.z - hem;
    // バンドや包紙より外に見えるようにする
    let gap = f.ease.max(skin + 4.);
    let (outer, inner, top) = (grow(&base, gap + 2.), grow(&base, gap), hi.z + skin + 6.);
    let mut mesh = extrude(&[outer.clone(), inner], hem, top);
    mesh.append(extrude(&[outer], top, top + 2.));
    let mut done = Finished::default();
    done.notes.push(format!("平らな袋なら、幅 {} × 長さ {} mm 以上（周長の半分 × 高さ＋上の折り込み）", fmt_mm(up(perimeter(&ring) / 2.)), fmt_mm(up(height + w.min(d) / 2.))));
    done.pieces.push(Piece { size: format!("{}×{}×{}", fmt_mm(up(w)), fmt_mm(up(d)), fmt_mm(up(height))), count: 1, mesh: mesh.map(|v| Axis::Y.to_world(v)) });
    Ok(done)
}

pub fn make(parts: &[Part], wraps: &[Wrap], f: &Finish) -> Res<Finished> {
    f.check()?;
    let on = f.pick(parts);
    if on.is_empty() { return Err(UserError::new("相手の部品がありません。「掛ける相手」を変えてください")) }
    let skin = wrap::skin(parts, wraps, &on);
    if f.kind == "cover" { cover(f, &on, skin) } else { bands(f, &on, skin) }
}

/// 使用資材・図面の番号をそろえる印
pub fn key(f: &Finish, piece: &Piece) -> String {
    bom::key(&f.name, &piece.size, &material(f))
}
/// 一覧に載せる材料。袋の厚みは、寸法の欄に収まらないので備考に添える。
pub fn material(f: &Finish) -> Material {
    if f.kind != "cover" { return f.material.clone() }
    let note = [format!("厚み{}", shapes::thin(f.thickness)), f.material.note.clone()].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("・");
    Material { note, ..f.material.clone() }
}

/// 初めて掛けるときの設定
pub fn plain(id: &str, name: &str, kind: &str) -> Finish {
    let band = kind == "band";
    Finish {
        id: id.into(), name: name.into(), kind: kind.into(), scope: "all".into(), targets: vec![], way: "over".into(), dir: "x".into(), count: 2, margin: 200., places: vec![],
        each: true, angle: 0., width: 15.5, thickness: if band { 0.6 } else { 0.05 }, overlap: 100., ease: 20., hem: "load".into(), hem_at: 0.,
        color: if band { "#e8b730" } else { "#bfe0f2" }.into(), hidden: false, sample: false, material: Material::unit(if band { "本" } else { "枚" }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::samples::part;

    fn length(d: &Finished, i: usize) -> f64 {
        d.pieces[i].size.rsplit_once("長さ").unwrap().1.parse().unwrap()
    }

    #[test]
    fn band_lengths_match_by_hand() {
        let boxed = [part("a", "箱", "box", &[("width", 1000.), ("depth", 800.), ("height", 500.)], [0., 250., 0.])];
        let mut f = plain("f", "バンド", "band");
        let d = make(&boxed, &[], &f).unwrap();
        assert_eq!((length(&d, 0), d.pieces[0].count), (3100., 2));
        assert_eq!(d.places, [200., 600.]);
        f.dir = "both".into();
        let d = make(&boxed, &[], &f).unwrap();
        assert_eq!((length(&d, 0), length(&d, 1)), (3100., 2700.));
        f.places = vec![100., 900.];
        assert_eq!(make(&boxed, &[], &f).err().unwrap().key.as_deref(), Some("places"));
        assert!(make(&boxed, &[], &Finish { way: "bore".into(), ..f }).is_err());
    }

    #[test]
    fn stacked_coils_can_be_tied_one_by_one_or_together() {
        let coil = |id: &str, y: f64| part(id, "コイル", "tube", &[("outer", 1000.), ("inner", 500.), ("height", 300.)], [0., y, 0.]);
        let mut bar = part("b", "角棒", "box", &[("width", 1000.), ("depth", 50.), ("height", 50.)], [0., 325., 0.]);
        bar.material = Some(Material::unit("本"));
        let parts = [coil("a", 150.), bar, coil("c", 500.)];
        let mut f = Finish { way: "bore".into(), count: 4, each: false, ..plain("f", "バンド", "band") };
        let d = make(&parts, &[], &f).unwrap();
        // （厚み 250 ＋ 積んだ高さ 650）× 2 ＋ 重ね代 100
        assert_eq!((length(&d, 0), d.pieces[0].count), (1900., 4));
        f.each = true;
        let d = make(&parts, &[], &f).unwrap();
        assert_eq!((length(&d, 0), d.pieces[0].count), (1200., 8));
        f = Finish { way: "girth".into(), count: 1, ..f };
        let d = make(&parts, &[], &f).unwrap();
        assert_eq!(d.pieces[0].count, 2);
        assert!((length(&d, 0) - (std::f64::consts::PI * 1000. + 100.)).abs() < 3.);
    }

    #[test]
    fn bag_reaches_the_chosen_hem() {
        let mut p = crate::samples::build("coil-pack").unwrap();
        p.wraps.clear();
        let mut f = Finish { ease: 0., ..plain("v", "ビニール", "cover") };
        let d = make(&p.parts, &[], &f).unwrap();
        assert!(d.pieces[0].size.starts_with("1000×1000×600"), "{}", d.pieces[0].size);
        f.hem = "floor".into();
        assert!(make(&p.parts, &[], &f).unwrap().pieces[0].size.starts_with("1100×1100×744"));
        for d in [make(&p.parts, &[], &f).unwrap(), make(&p.parts, &[], &plain("b", "バンド", "band")).unwrap()] {
            assert!(d.pieces.iter().all(|q| q.mesh.volume() > 0.));
        }
    }
}
