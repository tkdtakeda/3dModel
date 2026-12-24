//! 使用資材の集計。図面・画像・Excel・画面の一覧は、すべてここの結果を使う。
use crate::model::{fmt_mm, Material, Part, Project, Res, UserError, Wrap};
use crate::deck::Deck;
use crate::{finish, shapes};
use crate::wrap::{self, WrapInfo};
use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub key: String,
    pub name: String,
    pub size: String,
    #[serde(flatten)]
    pub material: Material,
    /// 1 梱包あたりの個数と、梱包数を掛けた合計
    pub count: u32,
    pub total: u32,
    /// 数えたもの：3D の部品・図に描かない資材・包紙
    pub parts: Vec<String>,
    pub extras: Vec<String>,
    pub wraps: Vec<String>,
    pub finishes: Vec<String>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bom {
    pub lines: Vec<Line>,
    pub quantity: u32,
    /// 隠しているが数に入れた部品と包紙の数
    pub hidden: usize,
    pub paper_area_m2: f64,
    pub paper_mass_kg: f64,
    /// 掛けられず、数に入れていないもの
    pub warnings: Vec<String>,
}

pub fn key(name: &str, size: &str, m: &Material) -> String {
    [name.trim(), size.trim(), m.code.trim(), m.unit.trim()].join("\u{1f}")
}

/// 同じ資材かどうかの印。備考の違いでは分けない。
pub fn part_key(p: &Part) -> Res<Option<String>> {
    let Some(m) = &p.material else { return Ok(None) };
    Ok(Some(key(&p.name, &shapes::pieces(p)?.1, m)))
}

/// 1 つの物として数える台・蓋の印
pub fn deck_key(d: &Deck) -> String {
    key(&d.name, &d.size_text(), &d.material)
}

/// 切り出す紙の寸法。足りなくならないよう 1 mm 単位に切り上げる（計算の誤差までは切り上げない）。
fn sheet_size(length: f64, width: f64) -> String {
    let up = |v: f64| fmt_mm((v - 1e-6).ceil());
    format!("{}×{}", up(length), up(width))
}

/// 同じ寸法の包紙をまとめる印（小分けの包紙は、ひとそろいの中でまとめる）
pub fn wrap_key(w: &Wrap, info: &WrapInfo) -> String {
    let sizes: Vec<String> = info.sheets.iter().map(|s| format!("{:.1}x{:.1}", s.length, s.width)).collect();
    format!("{}|{}", w.set.as_ref().unwrap_or(&w.id), sizes.join(","))
}

impl Bom {
    fn add(&mut self, key: String, name: &str, size: String, m: &Material, count: u32) -> &mut Line {
        let i = self.lines.iter().position(|l| l.key == key).unwrap_or_else(|| {
            let material = Material { note: String::new(), ..m.clone() };
            self.lines.push(Line { key, name: name.trim().into(), size, material, count: 0, total: 0, parts: vec![], extras: vec![], wraps: vec![], finishes: vec![] });
            self.lines.len() - 1
        });
        let l = &mut self.lines[i];
        l.count = l.count.saturating_add(count);
        let note = m.note.trim();
        if !note.is_empty() && !l.material.note.split('／').any(|n| n == note) {
            l.material.note = if l.material.note.is_empty() { note.into() } else { format!("{}／{note}", l.material.note) };
        }
        l
    }
}

/// 隠している資材も数える。中を見せるために隠しただけで、使うことに変わりはないため。
pub fn list(project: &Project) -> Res<Bom> {
    of(project, |_| true)
}

/// 指定した部品・包紙・資材だけを数える
pub fn of(project: &Project, pick: impl Fn(&str) -> bool) -> Res<Bom> {
    let mut out = Bom { quantity: project.quantity.max(1), ..Default::default() };
    let mut decks: Vec<&str> = vec![];
    for p in project.parts.iter().filter(|p| pick(&p.id)) {
        if let Some(d) = project.whole_deck(p) {
            let first = !decks.contains(&d.id.as_str());
            if first { decks.push(&d.id) }
            out.add(deck_key(d), &d.name, d.size_text(), &d.material, first as u32).parts.push(p.id.clone());
            out.hidden += (first && p.hidden) as usize;
            continue;
        }
        let Some(m) = &p.material else { continue };
        let (n, size) = shapes::pieces(p)?;
        out.add(key(&p.name, &size, m), &p.name, size, m, n).parts.push(p.id.clone());
        out.hidden += p.hidden as usize;
    }
    for e in project.extras.iter().filter(|e| pick(&e.id)) {
        out.add(key(&e.name, &e.size, &e.material), &e.name, e.size.trim().into(), &e.material, e.count).extras.push(e.id.clone());
    }
    for w in project.wraps.iter().filter(|w| pick(&w.id)) {
        if !wrap::has_contents(&project.parts, &project.wraps, w) {
            continue;
        }
        let info = wrap::wrap(&project.parts, &project.wraps, w).map_err(|e| UserError::new(format!("「{}」の紙を計算できません：{}", w.name, e.message)))?.info;
        let group = wrap_key(w, &info);
        for s in &info.sheets {
            let name = format!("{}（{}）", w.name, s.name);
            let line = out.add(format!("{group}|{}", s.name), &name, sheet_size(s.length, s.width), &w.material, (s.count * s.strips) as u32);
            line.wraps.push(w.id.clone());
        }
        out.paper_area_m2 += info.area_m2;
        out.paper_mass_kg += info.mass_kg;
        out.hidden += w.hidden as usize;
    }
    for f in project.finishes.iter().filter(|f| pick(&f.id)) {
        if f.pick(&project.parts).is_empty() { continue }
        let made = finish::make(&project.parts, &project.wraps, f).map_err(|e| UserError::new(format!("「{}」を計算できません：{}", f.name, e.message)))?;
        if made.pieces.is_empty() { out.warnings.push(format!("「{}」は掛けられないため、数に入れていません。「仕上げ」で確かめてください", f.name)) }
        for p in &made.pieces {
            out.add(finish::key(f, p), &f.name, p.size.clone(), &finish::material(f), p.count).finishes.push(f.id.clone());
        }
        out.hidden += f.hidden as usize;
    }
    for l in &mut out.lines {
        l.total = l.count.saturating_mul(out.quantity);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Extra;
    use crate::samples::{self, part};

    fn wood(id: &str, name: &str, code: &str, note: &str) -> Part {
        let mut p = part(id, name, "box", &[("width", 1000.), ("depth", 100.), ("height", 15.)], [0., 7.5, 0.]);
        p.material = Some(Material { code: code.into(), unit: "枚".into(), note: note.into() });
        p
    }

    #[test]
    fn same_materials_are_counted_together() {
        let mut p = samples::build("shapes").unwrap();
        p.parts.extend([wood("a", "松板", "M1", ""), wood("b", "松板 ", "M1", "下段"), wood("c", "松板", "M2", ""), wood("d", "杉板", "M1", "")]);
        p.parts[5].hidden = true;
        p.extras.push(Extra { id: "e".into(), name: "松板".into(), size: "1000×100×15".into(), count: 3, material: Material { code: "M1".into(), unit: "枚".into(), note: "予備".into() }, sample: false });
        p.quantity = 4;
        let b = list(&p).unwrap();
        let got: Vec<_> = b.lines.iter().map(|l| (l.name.as_str(), l.material.code.as_str(), l.count, l.total)).collect();
        // 製品（資材でない部品）は入らない
        assert_eq!(got, [("松板", "M1", 5, 20), ("松板", "M2", 1, 4), ("杉板", "M1", 1, 4)]);
        assert_eq!(b.lines[0].material.note, "下段／予備");
        assert_eq!(b.hidden, 1);
    }

    #[test]
    fn a_bundle_of_boards_counts_its_boards() {
        let mut p = samples::build("shapes").unwrap();
        let mut s = part("s", "松板", "stack", &[("width", 1000.), ("depth", 100.), ("thickness", 15.), ("count", 8.)], [0., 60., 0.]);
        s.material = wood("a", "松板", "M1", "").material;
        p.parts.extend([wood("a", "松板", "M1", ""), s]);
        let b = list(&p).unwrap();
        assert_eq!((b.lines.len(), b.lines[0].count, b.lines[0].size.as_str()), (1, 9, "1000×100×15"));
    }

    #[test]
    fn papers_are_listed_with_their_sizes() {
        let b = list(&samples::build("plates").unwrap()).unwrap();
        let of = |n: &str| b.lines.iter().find(|l| l.name == n).unwrap_or_else(|| panic!("{n} がない"));
        assert_eq!(of("小分けの包紙（外まわり）").count, 6);
        assert_eq!(of("小分けの包紙（底・上の当て紙）").count, 12);
        assert_eq!(of("全体の包紙（外まわり）").size, "3703×395");
    }
}
