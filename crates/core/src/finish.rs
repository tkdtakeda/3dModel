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
    /// 縦に一周するとき、枕木の溝に合わせる
    #[serde(default = "yes")]
    pub groove: bool,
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

fn yes() -> bool {
    true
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
    /// バンドを通せる溝の数
    pub grooves: usize,
    /// 張れない所を直す方法："lid"（台と同じ大きさの蓋を当てる）
    pub fix: &'static str,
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

/// 平面 z = `at` での切り口。2 点ずつで 1 本の線になる。
fn slice(meshes: &[Mesh], at: f64) -> Vec<DVec2> {
    let mut out = vec![];
    for m in meshes {
        for t in &m.tri {
            let v = t.map(|i| m.pos[i as usize]);
            let mut ends: Vec<DVec2> = vec![];
            for k in 0..3 {
                let (a, b) = (v[k], v[(k + 1) % 3]);
                if (a.z - at) * (b.z - at) <= 0. && a.z != b.z {
                    // 端数の違いで外周の角が落ちないよう、100 万分の 1 mm にそろえる
                    let p = a.lerp(b, (at - a.z) / (b.z - a.z)).truncate();
                    let p = (p * 1e6).round() / 1e6;
                    if !ends.contains(&p) { ends.push(p) }
                }
            }
            // 頂点をちょうど通るときは 1 点になる。隣の三角形が同じ点を出すので省ける
            if ends.len() == 2 { out.extend(ends) }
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

// ── 縦に一周するバンドが張れる所 ──
#[derive(Clone, Copy, PartialEq)]
enum Fault {
    /// 荷と台の幅が違い、空中を斜めに走る
    Air,
    /// 斜めの辺・丸い胴の端寄りに掛かり、横へ滑る
    Slip,
}
/// 縦横からの傾きが、これより小さければ「まっすぐ」とみなす
const STRAIGHT: f64 = 0.02;
/// 掛かる面の傾きの限度。バンドと荷の摩擦で止まる目安（約 11°）。
const GRIP: f64 = 0.2;

/// 位置 `at` に掛けた 1 本の道筋と、張れない理由
fn strand(meshes: &[Mesh], lo: f64, hi: f64, at: f64, width: f64) -> (Vec<DVec2>, Option<Fault>) {
    let edge = width / 2.;
    let cuts = [-edge, 0., edge].map(|d| slice(meshes, (at + d).clamp(lo + 1e-3, hi - 1e-3)));
    let path = hull(cuts.concat());
    if path.len() < 3 { return (path, None) }
    // 幅の両側で端の位置が違う＝斜めの面に掛かっている
    let ends = |c: &[DVec2]| c.iter().fold((DVec2::INFINITY, DVec2::NEG_INFINITY), |a, p| (a.0.min(*p), a.1.max(*p)));
    let (a, b) = (ends(&cuts[0]), ends(&cuts[2]));
    if (a.0 - b.0).abs().max((a.1 - b.1).abs()).max_element() > width * GRIP { return (path, Some(Fault::Slip)) }
    let on_face = |p: DVec2| cuts.iter().any(|c| c.chunks_exact(2).any(|s| {
        let d = s[1] - s[0];
        let t = if d.length_squared() > 0. { ((p - s[0]).dot(d) / d.length_squared()).clamp(0., 1.) } else { 0. };
        s[0].lerp(s[1], t).distance(p) < 1.
    }));
    let air = (0..path.len()).any(|i| {
        let (p, q) = (path[i], path[(i + 1) % path.len()]);
        let d = (q - p).abs();
        d.min_element() > 1. && d.min_element() > d.max_element() * STRAIGHT && !on_face((p + q) / 2.)
    });
    (path, air.then_some(Fault::Air))
}

/// `axis` に直角に回すバンドが通る、枕木の溝の位置。狭くて通せない溝の数も返す。
fn grooves(f: &Finish, parts: &[&Part], axis: Axis) -> (Vec<f64>, usize) {
    let (mut out, mut narrow) = (vec![], 0);
    for p in parts.iter().filter(|p| p.kind == "board") {
        let width = p.params.get("groove").copied().unwrap_or(0.);
        let along = p.quat() * DVec3::X;
        // 溝が下を向き、バンドと同じ向きに走っているものだけ
        if width <= 0. || (p.quat() * DVec3::Y).y < 0.999 || along.dot(axis.dir()).abs() > 1e-3 || along.y.abs() > 1e-3 { continue }
        if width < f.width { narrow += 1; continue }
        out.push(axis.to_local(DVec3::from_array(p.pos)).z);
    }
    out.sort_by(f64::total_cmp);
    out.dedup_by(|a, b| (*a - *b).abs() < 1.);
    (out, narrow)
}

fn over(f: &Finish, parts: &[&Part], axis: Axis, b: &mut Bands, done: &mut Finished) -> Res<()> {
    let meshes = local(parts, axis)?;
    let (lo, hi) = extent(&meshes);
    let (lo, hi) = (lo.z, hi.z);
    let n = f.count as usize;
    let way = if axis == Axis::Z { "左右" } else { "前後" };
    let test = |t: f64| strand(&meshes, lo, hi, t, f.width);
    let own = f.places.len() == n;
    let (holes, narrow) = grooves(f, parts, axis);
    done.grooves = done.grooves.max(holes.len());
    if narrow > 0 && f.groove { done.warnings.push(format!("{narrow} 本の枕木は、溝の幅がバンドの幅（{}）より狭いため通せません", fmt_mm(f.width))) }
    let mid = (lo + hi) / 2.;
    // 荷があるなら、荷に掛からない位置（パレットの縁だけ）は締めても意味がない
    let load: Vec<&Part> = parts.iter().copied().filter(|p| p.material.is_none()).collect();
    let (from, to) = if load.is_empty() { (lo, hi) } else { let e = extent(&local(&load, axis)?); (e.0.z, e.1.z) };
    let holds = |t: f64| t >= from && t <= to;
    let fits = |t: &f64| holds(*t) && *t >= lo + f.width / 2. - 1e-6 && *t <= hi - f.width / 2. + 1e-6 && matches!(test(*t), (p, None) if p.len() > 2);

    let spots: Vec<f64> = if own {
        // 人が決めた位置はそのまま使い、張れないものは知らせる
        let v = f.spots(lo, hi)?;
        for (i, t) in v.iter().enumerate() {
            match test(*t).1 {
                Some(Fault::Air) => { done.fix = "lid"; done.warnings.push(format!("{} 本目は、空中を斜めに走るため張れません", i + 1)) }
                Some(Fault::Slip) => done.warnings.push(format!("{} 本目は、斜めの面に掛かるため横へ滑ります", i + 1)),
                None if !holds(*t) => done.warnings.push(format!("{} 本目は、荷に掛かっていません", i + 1)),
                None => {}
            }
        }
        v
    } else if f.groove && !holes.is_empty() {
        let good: Vec<f64> = holes.iter().copied().filter(fits).collect();
        if !good.is_empty() && good.len() < n {
            done.warnings.push(format!("{way}に回せるのは {} 本までです。まっすぐ張れる溝が {} 本分しかありません", good.len(), good.len()));
        }
        // 離れた溝から左右対称に使う。1 本なら中央に近い溝。
        let k = good.len().min(n);
        match k {
            0 => vec![],
            1 => good.iter().copied().min_by(|a, c| (a - mid).abs().total_cmp(&(c - mid).abs())).into_iter().collect(),
            _ => (0..k).map(|i| good[((good.len() - 1) as f64 * i as f64 / (k - 1) as f64).round() as usize]).collect(),
        }
    } else {
        let wanted = f.spots(lo, hi)?;
        if wanted.iter().all(fits) { wanted } else {
            // 張れる所を調べ、近い所へ寄せる
            let steps = ((hi - lo) / 20.).clamp(10., 60.) as i32;
            let room = (hi - lo) / 2. - f.width / 2.;
            let good: Vec<f64> = (-steps..=steps).map(|i| mid + room * i as f64 / steps as f64).filter(fits).collect();
            let near = |t: f64| good.iter().copied().min_by(|a, c| (a - t).abs().total_cmp(&(c - t).abs()));
            let (a, z) = (near(wanted[0]), near(wanted[n - 1]));
            let mut v: Vec<f64> = match (a, z) {
                (Some(a), Some(z)) if n > 1 => (0..n).filter_map(|i| near(a + (z - a) * i as f64 / (n - 1) as f64)).collect(),
                (Some(a), _) => vec![a],
                _ => vec![],
            };
            v.dedup_by(|a, c| (*a - *c).abs() < f.width + 5.);
            if !v.is_empty() && v.len() < n { done.warnings.push(format!("{way}に回せるのは {} 本までです。まっすぐ張れる所が足りません", v.len())) }
            else if !v.is_empty() { done.notes.push(format!("{way}に回すバンドは、斜めにならない所まで寄せました。")) }
            v
        }
    };
    if spots.is_empty() {
        // 溝が使えないときは、溝の所で何が起きているかを理由にする
        let probe = holes.iter().copied().min_by(|a, c| (a - mid).abs().total_cmp(&(c - mid).abs())).unwrap_or(mid);
        if test(probe).1 == Some(Fault::Slip) {
            done.warnings.push(format!("{way}に回すバンドは、斜めの面に掛かって横へ滑るため、掛けていません"));
        } else {
            done.fix = "lid";
            done.warnings.push(format!("{way}に回すバンドは、荷と台の幅が違って斜めになり、張れないため掛けていません。台と同じ大きさの蓋を当てると掛けられます"));
        }
        return Ok(());
    }
    (done.room, done.places) = (hi - lo, spots.iter().map(|v| v - lo).collect());
    for at in spots {
        let (path, _) = test(at);
        if path.len() > 2 { b.add(path, |v| axis.to_world(DVec3::new(v.x, v.y, v.z + at))) }
    }
    Ok(())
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
            let runs: &[Axis] = match f.dir.as_str() { "x" => &[Axis::Z], "z" => &[Axis::X], _ => &[Axis::Z, Axis::X] };
            for axis in runs { over(f, parts, *axis, &mut b, &mut done)? }
            if b.out.is_empty() { return Ok(done) }
            if done.grooves == 0 && f.groove && f.places.len() != f.count as usize && runs.len() == 1 && !grooves(f, parts, if runs[0] == Axis::Z { Axis::X } else { Axis::Z }).0.is_empty() {
                done.warnings.push(format!("枕木の溝は{}向きです。この向きでは溝に通らず、ずれ止めが効きません", if runs[0] == Axis::Z { "前後" } else { "左右" }));
            }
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
        groove: true, each: true, angle: 0., width: 15.5, thickness: if band { 0.6 } else { 0.05 }, overlap: 100., ease: 20., hem: "load".into(), hem_at: 0.,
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
        assert!(make(&p.parts, &[], &f).unwrap().pieces.iter().all(|q| q.mesh.volume() > 0.));
    }

    #[test]
    fn upright_bands_stay_where_they_can_be_tightened() {
        let coil = part("c", "コイル", "tube", &[("outer", 1000.), ("inner", 500.), ("height", 600.)], [0., 410., 0.]);
        let deck = &crate::deck::presets()[0].deck;
        let mut parts = deck.build().unwrap();
        parts.push(coil.clone());
        let mut f = Finish { dir: "z".into(), ..plain("f", "バンド", "band") };
        // 台のほうが広い：空中で斜めになるので掛けない（荷のない縁に逃がすこともしない）
        assert!(make(&parts, &[], &Finish { dir: "x".into(), margin: 10., ..f.clone() }).unwrap().pieces.is_empty());
        let d = make(&parts, &[], &f).unwrap();
        assert!(d.pieces.is_empty() && d.fix == "lid", "{:?}", d.warnings);
        // 同じ大きさの蓋を当てると、斜めの辺を避けて、内側 2 本の溝に通る
        let lid = part("l", "蓋", "lid", &[("form", 1.), ("width", 1100.), ("depth", 1100.), ("corner", 320.), ("thickness", 10.)], [0., 715., 0.]);
        parts.push(lid);
        let d = make(&parts, &[], &f).unwrap();
        assert_eq!(d.grooves, 4);
        assert!(d.warnings.is_empty(), "{:?}", d.warnings);
        assert!((d.places[0] - (550. - 505. / 3.)).abs() < 0.01 && (d.places[1] - (550. + 505. / 3.)).abs() < 0.01, "{:?}", d.places);
        // 奥行 1100、溝の底（10）から蓋の上（720）まで
        assert_eq!(length(&d, 0), (1100. + 710.) * 2. + 100.);
        for m in d.pieces.iter().map(|p| &p.mesh) {
            assert!(m.pos.iter().all(|v| v.y > 0.), "バンドは床に触れず、溝の中に収まる");
        }
        f.count = 4;
        let d = make(&parts, &[], &f).unwrap();
        assert!(d.pieces.iter().map(|p| p.count).sum::<u32>() == 2 && d.warnings.len() == 1);
        // 左右向きには溝がない
        let d = make(&parts, &[], &Finish { dir: "x".into(), count: 2, ..f }).unwrap();
        assert!(d.places.iter().all(|t| (t - 550.).abs() <= 230.), "八角の斜めの辺に掛けない: {:?}", d.places);
        assert!(d.warnings.iter().any(|w| w.contains("前後向き")));
        // 丸いコイルだけのときは、端寄りを避ける
        let d = make(&[coil], &[], &Finish { margin: 100., ..plain("f", "バンド", "band") }).unwrap();
        assert!(d.places.iter().all(|t| (t - 500.).abs() < 110.), "{:?}", d.places);
    }
}
