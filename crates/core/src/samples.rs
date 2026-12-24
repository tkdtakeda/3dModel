//! サンプル。乱数は使わず、いつ読み込んでも同じものが出る。
use crate::model::{Contours, Extra, Material, Meta, Part, Project, Reveal, Step, Wrap, FILE_VERSION};
use crate::deck::{self, Deck};
use crate::finish::{self, Finish};
use crate::shapes;
use glam::DQuat;
use serde::Serialize;
use std::f64::consts::FRAC_PI_2;

#[derive(Serialize)]
pub struct SampleInfo {
    pub id: &'static str,
    pub purpose: &'static str,
    pub title: &'static str,
    pub summary: &'static str,
    pub icon: &'static str,
}

pub fn list() -> Vec<SampleInfo> {
    let s = |id, purpose, title, summary, icon| SampleInfo { id, purpose, title, summary, icon };
    vec![
        s("coil-pack", "包装を試す", "コイルをパレットに載せて包装", "穴が上向き・内側も包む", "fa-compact-disc"),
        s("plates", "包装を試す", "板 60 枚を 10 枚ずつ包み、全体も包む", "二重の包装・中身を見せた姿", "fa-layer-group"),
        s("coil-side", "包装を試す", "横向きコイル 2 個と、まくら木", "穴が横向き・1 個ずつ包む", "fa-ring"),
        s("tower", "台・バンド・ビニールを試す", "コイルを角棒で段積み、八角パレットと蓋", "穴が上・バンドと透明ビニール", "fa-bars-staggered"),
        s("cradle", "台・バンド・ビニールを試す", "横向きコイルを台形の枕木で受ける", "手作りの受け台・胴と穴のバンド", "fa-play"),
        s("cartons", "まとめて包む", "段ボール 8 箱をまとめ包み", "2 段積み・上だけ当て紙", "fa-boxes-stacked"),
        s("shapes", "形と図面を試す", "基本の形を並べた見本", "円柱・角柱・円すい・球", "fa-shapes"),
        s("traced", "形と図面を試す", "なぞって作った部品の例", "穴あき板とローラー", "fa-draw-polygon"),
    ]
}

/// 組み立て用：初期値を補った部品
pub fn part(id: &str, name: &str, kind: &str, vals: &[(&str, f64)], pos: [f64; 3]) -> Part {
    traced(id, name, kind, vals, pos, vec![])
}

fn traced(id: &str, name: &str, kind: &str, vals: &[(&str, f64)], pos: [f64; 3], contours: Contours) -> Part {
    let given = vals.iter().map(|(k, v)| (k.to_string(), *v)).collect();
    let (_, params) = shapes::resolve(kind, &given, &contours).expect("サンプルの寸法は正しいこと");
    Part {
        id: id.into(), name: name.into(), kind: kind.into(), params, contours, pos,
        rot: DQuat::IDENTITY.to_array(), color: "#9db4c8".into(), rests_on: None, group: None, hidden: false, sample: true, material: None,
    }
}

pub fn paper(id: &str, targets: &[&str]) -> Wrap {
    Wrap {
        id: id.into(), name: "包紙".into(), targets: targets.iter().map(|t| t.to_string()).collect(), axis: "auto".into(),
        thickness: 0.2, gsm: 120., overlap: 100., turns: 1., fold: 100., roll_width: 1200.,
        cover_start: true, cover_end: true, bore: false, color: "#c9a26b".into(), hidden: false, sample: true, set: None, reveal: Reveal::default(), material: Material::unit("枚"),
    }
}

impl Part {
    fn color(mut self, c: &str) -> Self { self.color = c.into(); self }
    fn used(mut self, code: &str, unit: &str) -> Self { self.material = Some(Material { code: code.into(), ..Material::unit(unit) }); self }
    fn on(mut self, id: &str) -> Self { self.rests_on = Some(id.into()); self }
    fn lay(mut self) -> Self { self.rot = DQuat::from_rotation_x(FRAC_PI_2).to_array(); self }
}

const WOOD: &str = "#d9b27c";

fn coil_pack() -> (Vec<Part>, Vec<Wrap>) {
    let pallet = part("s-pallet", "パレット", "pallet", &[], [0., 72., 0.]).color(WOOD).used("P-1100", "枚");
    let coil = part("s-coil", "コイル", "tube", &[("outer", 1000.), ("inner", 508.), ("height", 600.)], [0., 444., 0.]).on("s-pallet");
    let mut w = paper("s-wrap", &["s-coil"]);
    w.name = "コイルの包紙".into();
    w.bore = true;
    (vec![pallet, coil], vec![w])
}

fn plates() -> (Vec<Part>, Vec<Wrap>) {
    let (h, t, set) = (32., 0.2, "s-set");
    let mut parts = vec![part("s-pallet", "パレット", "pallet", &[], [0., 72., 0.]).color(WOOD).used("P-1100", "枚")];
    let mut wraps = vec![];
    for i in 0..6 {
        let id = format!("s-pack{i}");
        let below = if i == 0 { "s-pallet".to_string() } else { format!("s-pack{}", i - 1) };
        // 包みどうしの間には、上下の当て紙が 1 枚ずつ入る
        let y = 144. + h / 2. + (h + t * 2.) * i as f64;
        let mut p = part(&id, "板", "stack", &[("width", 1000.), ("depth", 800.), ("thickness", 3.2), ("count", 10.)], [0., y, 0.]).color("#b4c3d0").on(&below);
        p.group = Some(set.into());
        parts.push(p);
        let mut w = paper(&format!("s-inner{i}"), &[&id]);
        (w.name, w.set, w.fold, w.color) = ("小分けの包紙".into(), Some(set.into()), 50., "#dcc9a3".into());
        wraps.push(w);
    }
    wraps[5].reveal = Reveal { mode: "peel".into(), amount: 0.45, ..Reveal::default() };
    let ids: Vec<String> = wraps.iter().map(|w| w.id.clone()).collect();
    let mut outer = paper("s-outer", &ids.iter().map(|s| s.as_str()).collect::<Vec<_>>());
    (outer.name, outer.color) = ("全体の包紙".into(), "#b98d55".into());
    outer.reveal = Reveal { mode: "corner".into(), amount: 0.65, ..Reveal::default() };
    wraps.push(outer);
    (parts, wraps)
}

fn coil_side() -> (Vec<Part>, Vec<Wrap>) {
    let mut parts = vec![part("s-pallet", "パレット", "pallet", &[("width", 1400.), ("depth", 1000.)], [0., 72., 0.]).color(WOOD).used("P-1410", "枚")];
    let mut wraps = vec![];
    for (i, x) in [-340., 340.].into_iter().enumerate() {
        for (j, dx) in [-160., 160.].into_iter().enumerate() {
            // 直径 640 の円に、中心から 160 ずれた角材の内側の角が当たる高さ
            parts.push(part(&format!("s-chock{i}{j}"), "まくら木", "box", &[("width", 90.), ("depth", 800.), ("height", 60.)], [x + dx, 174., 0.]).color("#c99d63").used("W-9060", "本").on("s-pallet"));
        }
        let id = format!("s-coil{i}");
        // 内側の角（±115, 高さ 204）に円が接する中心の高さ
        let y = 204. + (320f64.powi(2) - 115f64.powi(2)).sqrt();
        let mut c = part(&id, "コイル（小）", "tube", &[("outer", 640.), ("inner", 400.), ("height", 700.)], [x, y, 0.]).lay();
        c.group = None;
        parts.push(c);
        let mut w = paper(&format!("s-wrap{i}"), &[&id]);
        w.name = format!("包紙 {}", i + 1);
        wraps.push(w);
    }
    (parts, wraps)
}

fn made(id: &str, name: &str, preset: usize, size: (f64, f64), y: f64) -> (Vec<Part>, Deck) {
    let deck = Deck { id: id.into(), name: name.into(), width: size.0, depth: size.1, as_one: true, sample: true, ..deck::presets().remove(preset).deck };
    let mut parts = deck.build().expect("サンプルの台は正しいこと");
    for p in &mut parts { p.pos[1] += y }
    (parts, deck)
}
fn finish(id: &str, name: &str, kind: &str) -> Finish {
    Finish { sample: true, ..finish::plain(id, name, kind) }
}

/// 穴を上に向けたコイルを、角棒をはさんで積む
fn tower() -> Project {
    let (mut parts, base) = made("s-base", "八角パレット", 0, (1100., 1100.), 0.);
    let coil = |id: &str, y: f64, on: &str| part(id, "コイル", "tube", &[("outer", 1000.), ("inner", 508.), ("height", 300.)], [0., y, 0.]).on(on);
    parts.push(coil("s-coil0", 260., "s-base-board-4"));
    for (i, x) in [-350., 0., 350.].into_iter().enumerate() {
        let length = if i == 1 { 1000. } else { 700. };
        parts.push(part(&format!("s-bar{i}"), "角棒", "box", &[("width", 45.), ("depth", length), ("height", 45.)], [x, 432.5, 0.]).color("#c99d63").used("W-4545", "本").on("s-coil0"));
    }
    parts.push(coil("s-coil1", 605., "s-bar0"));
    parts.push(part("s-dry", "乾燥剤", "box", &[("width", 150.), ("depth", 100.), ("height", 25.)], [0., 122.5, 0.]).color("#e8f1f6").used("", "袋").on("s-base-board-4"));
    // 上蓋の桟は枕木と同じ位置。溝も上下でそろう
    let mut top = Deck { id: "s-lid".into(), name: "八角の木の蓋".into(), as_one: true, sample: true, ..deck::presets().remove(3).deck };
    top.layers[0].groove = 30.;
    let mut lid = top.build().expect("サンプルの蓋は正しいこと");
    for p in &mut lid { p.pos[1] += 755. }
    for p in lid.iter_mut().filter(|p| p.rests_on.is_none()) { p.rests_on = Some("s-coil1".into()) }
    parts.extend(lid);
    let mut bore = finish("s-bore", "コイルのバンド", "band");
    (bore.way, bore.count, bore.angle) = ("bore".into(), 3, 30.);
    let mut over = finish("s-over", "PPバンド", "band");
    over.dir = "z".into();
    let mut label = finish("s-label", "取扱注意ラベル", "label");
    (label.text, label.spot) = ("取扱注意".into(), [0.5, 0.2]);
    let mut bag = finish("s-bag", "透明ビニール", "cover");
    bag.hem = "floor".into();
    project(parts, vec![], vec![base, top], vec![bore, label, over, bag])
}

fn cradle() -> Project {
    // 奥行をコイルの幅とそろえ、縦のバンドがまっすぐ下りるようにする
    let mut base = Deck { id: "s-base".into(), name: "コイルの受け台".into(), depth: 600., as_one: true, sample: true, ..deck::presets().remove(2).deck };
    base.layers[1].count = 5;
    let mut parts = base.build().expect("サンプルの台は正しいこと");
    // 斜めの面（内側の下端 ±190、上端 ±310、高さ 110）に、直径 1000 の円が接する高さ
    let mut lift: f64 = 0.;
    for i in 0..=2000 {
        let t = i as f64 / 2000.;
        let (x, y) = (190. + 120. * t, 110. * t);
        lift = lift.max(y + (500f64.powi(2) - x * x).sqrt());
    }
    parts.push(part("s-coil", "コイル", "tube", &[("outer", 1000.), ("inner", 508.), ("height", 600.)], [0., 110. + lift.max(500.), 0.]).lay().on("s-base-wedge-0"));
    let mut girth = finish("s-girth", "胴のバンド", "band");
    (girth.way, girth.margin) = ("girth".into(), 120.);
    let mut bore = finish("s-bore", "穴のバンド", "band");
    (bore.way, bore.count, bore.angle) = ("bore".into(), 3, 60.);
    let mut over = finish("s-over", "PPバンド", "band");
    (over.dir, over.count) = ("z".into(), 1);
    project(parts, vec![], vec![base], vec![girth, bore, over])
}

fn project(parts: Vec<Part>, wraps: Vec<Wrap>, decks: Vec<Deck>, finishes: Vec<Finish>) -> Project {
    Project { version: FILE_VERSION, name: String::new(), meta: Meta::default(), parts, wraps, measures: vec![], extras: vec![], quantity: 1, steps: vec![], decks, finishes }
}

fn cartons() -> (Vec<Part>, Vec<Wrap>) {
    let mut parts = vec![part("s-pallet", "パレット", "pallet", &[], [0., 72., 0.]).color(WOOD).used("P-1100", "枚")];
    for layer in 0..2 {
        for (i, (x, z)) in [(-255., -205.), (255., -205.), (-255., 205.), (255., 205.)].into_iter().enumerate() {
            let below = if layer == 0 { "s-pallet".to_string() } else { format!("s-box0{i}") };
            parts.push(
                part(&format!("s-box{layer}{i}"), "段ボール箱", "box", &[("width", 500.), ("depth", 400.), ("height", 350.)], [x, 144. + 175. + 350. * layer as f64, z])
                    .color("#cfa977").on(&below),
            );
        }
    }
    let ids: Vec<String> = parts[1..].iter().map(|p| p.id.clone()).collect();
    let mut w = paper("s-wrap", &ids.iter().map(|s| s.as_str()).collect::<Vec<_>>());
    (w.name, w.cover_start, w.color) = ("まとめ包み".into(), false, "#b9cfe0".into());
    (parts, vec![w])
}

fn basics() -> (Vec<Part>, Vec<Wrap>) {
    (
        vec![
            part("s-box", "台", "box", &[("width", 1000.), ("depth", 500.), ("height", 100.)], [0., 50., 0.]).color("#a9bfd3"),
            part("s-cyl", "円柱", "cylinder", &[("outer", 200.), ("height", 300.)], [-350., 250., 0.]).color("#8fb3d1").on("s-box"),
            part("s-prism", "六角柱", "prism", &[("outer", 220.), ("height", 240.)], [-110., 220., 0.]).color("#93bcc0").on("s-box"),
            part("s-cone", "円すい台", "cone", &[("bottom", 200.), ("top", 80.), ("height", 200.)], [120., 200., 0.]).color("#a7aed6").on("s-box"),
            part("s-ball", "球", "sphere", &[("outer", 180.)], [350., 190., 0.]).color("#a9c5b4").on("s-box"),
        ],
        vec![],
    )
}

fn traced_parts() -> (Vec<Part>, Vec<Wrap>) {
    let ring = |cx: f64, cy: f64, r: f64| crate::mesh::circle(r, 48).iter().map(|p| [p.x + cx, p.y + cy]).collect::<Vec<_>>();
    let plate = vec![
        vec![[-200., -120.], [200., -120.], [200., 40.], [120., 120.], [-120., 120.], [-200., 40.]],
        ring(-110., -30., 35.), ring(110., -30., 35.), ring(0., 30., 45.),
    ];
    let roller = vec![vec![
        [-30., -200.], [30., -200.], [30., -140.], [90., -140.], [90., 140.], [30., 140.], [30., 200.],
        [-30., 200.], [-30., 140.], [-90., 140.], [-90., -140.], [-30., -140.],
    ]];
    (
        vec![
            traced("s-plate", "穴あき板", "plate", &[("thickness", 40.)], [-150., 120., 0.], plate).color("#8fb3d1"),
            traced("s-roller", "ローラー", "turned", &[], [250., 200., 0.], roller).color("#a7aed6"),
        ],
        vec![],
    )
}

fn extra(name: &str, size: &str, count: u32, code: &str, unit: &str, note: &str) -> Extra {
    let material = Material { code: code.into(), unit: unit.into(), note: note.into() };
    Extra { id: format!("s-{name}"), name: name.into(), size: size.into(), count, material, sample: true }
}

pub fn build(id: &str) -> Option<Project> {
    let whole = match id { "tower" => Some(tower()), "cradle" => Some(cradle()), _ => None };
    let (parts, wraps) = match id {
        _ if whole.is_some() => (vec![], vec![]),
        "coil-pack" => coil_pack(),
        "plates" => plates(),
        "coil-side" => coil_side(),
        "cartons" => cartons(),
        "shapes" => basics(),
        "traced" => traced_parts(),
        _ => return None,
    };
    let title = list().into_iter().find(|s| s.id == id)?.title;
    if let Some(p) = whole {
        return Some(Project { name: title.into(), ..p });
    }
    // 図に描かない資材も添えた例
    let (extras, quantity) = match id {
        "plates" => (vec![extra("乾燥剤", "", 4, "D-100", "個", ""), extra("角当て（紙）", "50×50×1000", 8, "K-5050", "本", "上下の角"), extra("PPバンド", "幅 15.5", 3, "", "本", "")], 5),
        _ => (vec![], 1),
    };
    // 手順の文と順番を直し、注意点と自分の手順を足した例
    let step = |id: &str, member: &str, text: &str, note: &str| Step { id: id.into(), members: if member.is_empty() { vec![] } else { vec![member.into()] }, text: text.into(), note: note.into(), sample: true };
    let steps = match id {
        "plates" => vec![
            step("s-step-pack", "s-pack0", "", "角をそろえ、折り込みはテープで 2 か所留める"),
            step("s-step-dry", "s-乾燥剤", "「乾燥剤」4 個を、包みの四すみに入れる", ""),
            step("s-step-outer", "s-outer", "", ""),
            step("s-step-corner", "s-角当て（紙）", "「角当て（紙）」8 本を、上下の角に当てる", ""),
            step("s-step-band", "s-PPバンド", "「PPバンド」3 本で、パレットごと締める", "締めすぎて角をつぶさない"),
            step("s-step-label", "", "正面に現品票を貼り、枚数を確かめる", ""),
        ],
        _ => vec![],
    };
    Some(Project { name: title.into(), extras, quantity, steps, ..project(parts, wraps, vec![], vec![]) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_sample_builds_and_sits_on_the_floor() {
        for s in list() {
            let p = build(s.id).unwrap();
            let low = p.parts.iter().map(|q| shapes::part_mesh(q).unwrap().bounds().0.y).fold(f64::INFINITY, f64::min);
            assert!(low.abs() < 1e-6, "{} の底が床にない: {low}", s.id);
            for w in &p.wraps {
                crate::wrap::wrap(&p.parts, &p.wraps, w).unwrap();
            }
            for f in &p.finishes {
                let made = crate::finish::make(&p.parts, &p.wraps, f).unwrap();
                assert!(!made.pieces.is_empty() && made.warnings.is_empty(), "{} {}: {:?}", s.id, f.name, made.warnings);
            }
            let part_ids: Vec<_> = p.parts.iter().map(|q| &q.id).collect();
            assert!(p.parts.iter().filter_map(|q| q.rests_on.as_ref()).all(|r| part_ids.contains(&r)));
        }
    }
}
