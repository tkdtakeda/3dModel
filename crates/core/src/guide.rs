//! 作業手順。3D の重なり方と包み方から順番を割り出し、人が直した文・順番を重ねる。
use crate::bom;
use crate::model::{Part, Project, Res, Step};
use crate::shapes;
use crate::wrap;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StepView {
    pub id: String,
    /// この手順で加える部品・包紙・図に描かない資材。空なら、人が足した手順。
    pub members: Vec<String>,
    /// 割り出した文と、人が直した文（なければ空）
    pub auto: String,
    pub text: String,
    pub note: String,
    pub sample: bool,
    /// 使う資材（品名・寸法・個数）
    pub uses: Vec<String>,
    /// 先に済ませておく手順。これより前には動かせない。
    pub needs: Vec<String>,
}

impl StepView {
    pub fn title(&self) -> &str {
        if self.text.trim().is_empty() { &self.auto } else { &self.text }
    }
}

/// 自動で付いた番号（「箱 2」の 2）を除いた名前
fn base_name(name: &str) -> &str {
    let t = name.trim();
    match t.rsplit_once(' ') {
        Some((a, n)) if !a.is_empty() && n.chars().all(|c| c.is_ascii_digit()) => a,
        _ => t,
    }
}

fn quoted(names: &[String]) -> String {
    let mut seen: Vec<&str> = vec![];
    for n in names {
        if !seen.contains(&n.as_str()) { seen.push(n) }
    }
    match seen.len() {
        0 => String::new(),
        1 | 2 => seen.iter().map(|n| format!("「{n}」")).collect::<Vec<_>>().join("と"),
        n => format!("「{}」など {n} 種類", seen[0]),
    }
}

/// 部品 1 つの置かれ方
struct Seat<'a> {
    part: &'a Part,
    /// 床から数えて何段目か
    level: usize,
    under: Vec<String>,
}

/// 下にあるものを調べ、置く順（段）を決める。複数の物にまたがって載り、相手が記録されていないものは位置から探す。
fn seats<'a>(parts: &[&'a Part], sets: &HashSet<&str>, decks: &[crate::deck::Deck]) -> Res<Vec<Seat<'a>>> {
    let mut boxes = vec![];
    for p in parts {
        boxes.push(shapes::part_mesh(p)?.bounds());
    }
    let mut order: Vec<usize> = (0..parts.len()).collect();
    order.sort_by(|a, b| boxes[*a].0.y.total_cmp(&boxes[*b].0.y));
    let mut out: Vec<Option<Seat>> = parts.iter().map(|_| None).collect();
    for i in order {
        let (q, (lo, hi)) = (parts[i], boxes[i]);
        let mut below: Vec<usize> = parts.iter().position(|p| Some(&p.id) == q.rests_on.as_ref()).into_iter().collect();
        if below.is_empty() && lo.y > 1. {
            let near: Vec<usize> = (0..parts.len())
                .filter(|&j| {
                    let (a, b) = boxes[j];
                    a.y < lo.y - 0.01 && b.y > 0. && a.x < hi.x && b.x > lo.x && a.z < hi.z && b.z > lo.z
                })
                .collect();
            let top = near.iter().map(|&j| boxes[j].1.y).fold(0., f64::max);
            below = near.into_iter().filter(|&j| boxes[j].1.y > top - 0.15).collect();
        }
        let same_set = |j: usize| q.group.as_deref().is_some_and(|g| sets.contains(g) || decks.iter().any(|d| d.as_one && d.id == g)) && parts[j].group == q.group;
        let level = below.iter().filter_map(|&j| out[j].as_ref().map(|s| s.level + !same_set(j) as usize)).max().unwrap_or(0);
        let under = below.iter().map(|&j| decks.iter().find(|d| d.as_one && Some(&d.id) == parts[j].group.as_ref()).map_or(base_name(&parts[j].name), |d| &d.name).to_string()).collect();
        out[i] = Some(Seat { part: q, level, under });
    }
    Ok(out.into_iter().flatten().collect())
}

fn place_text(group: &[&Seat], set: bool) -> Res<String> {
    let first = group[0].part;
    let name = format!("「{}」", base_name(&first.name));
    let to = if group[0].level == 0 { "床に置く".to_string() } else { format!("{}に載せる", quoted(&group[0].under)) };
    if set {
        let counts = group.iter().map(|s| Ok(shapes::pieces(s.part)?.0)).collect::<Res<Vec<_>>>()?;
        let per = counts.iter().max().copied().unwrap_or(1);
        let rest = counts.iter().find(|c| **c < per).map_or(String::new(), |c| format!("（端数 {c} 枚）"));
        return Ok(format!("{name}{} 枚を {per} 枚ずつ{rest}包み、{to}", counts.iter().sum::<u32>()));
    }
    let n: u32 = group.iter().map(|s| Ok(shapes::pieces(s.part)?.0)).sum::<Res<u32>>()?;
    let unit = first.material.as_ref().map_or(if first.kind == "stack" { "枚" } else { "個" }, |m| m.unit.as_str());
    let count = if n > 1 || first.material.is_some() { format!("{n} {unit}") } else { String::new() };
    Ok(format!("{name}{count}を{to}"))
}

/// 3D から割り出した手順
fn derive(project: &Project) -> Res<Vec<StepView>> {
    let shown: Vec<&Part> = project.parts.iter().filter(|p| !p.hidden).collect();
    let sets: HashSet<&str> = project.wraps.iter().filter_map(|w| w.set.as_deref()).collect();
    let seats = seats(&shown, &sets, &project.decks)?;

    // ── 置く：同じ段の同じものは 1 つの手順にまとめる ──
    let mut groups: Vec<(String, Vec<&Seat>)> = vec![];
    for s in &seats {
        let set = s.part.group.as_deref().filter(|g| sets.contains(g));
        // 1 つの物として数える台は 1 手順、材ごとに数える台は段ごとに 1 手順（長さの違う板で分けない）
        let deck = project.decks.iter().find(|d| Some(&d.id) == s.part.group.as_ref());
        let key = match set {
            _ if deck.is_some_and(|d| d.as_one) => format!("deck|{}", deck.map_or("", |d| &d.id)),
            _ if deck.is_some() => format!("layer|{}|{}|{}", s.part.group.as_deref().unwrap_or(""), s.level, base_name(&s.part.name)),
            Some(g) => format!("set|{g}"),
            // 資材は、長さ違いを混ぜて並べても 1 回の作業。寸法は手順の「使う資材」に出る。
            None => match &s.part.material {
                Some(m) => format!("use|{}|{}|{}|{}", s.level, s.part.kind, base_name(&s.part.name), m.unit),
                None => format!("{}|{}|{}|{}", s.level, s.part.kind, base_name(&s.part.name), shapes::pieces(s.part)?.1),
            },
        };
        match groups.iter_mut().find(|g| g.0 == key) {
            Some(g) => g.1.push(s),
            None => groups.push((key, vec![s])),
        }
    }
    for g in &mut groups {
        g.1.sort_by_key(|s| s.level);
    }
    groups.sort_by_key(|g| g.1[0].level);
    let mut out = vec![];
    // 部品・包紙 → それを加える手順
    let mut home: HashMap<&str, String> = HashMap::new();
    for (key, g) in &groups {
        let set = key.starts_with("set|");
        let mut members: Vec<String> = g.iter().map(|s| s.part.id.clone()).collect();
        let id = members[0].clone();
        for s in g {
            home.insert(&s.part.id, id.clone());
        }
        if set {
            for w in project.wraps.iter().filter(|w| w.set == g[0].part.group && !w.hidden) {
                members.push(w.id.clone());
                home.insert(&w.id, id.clone());
            }
        }
        let auto = match project.whole_deck(g[0].part) {
            Some(d) if g[0].level == 0 => format!("「{}」1 {}を床に置く", d.name, d.material.unit),
            Some(d) => format!("「{}」1 {}を{}に載せる", d.name, d.material.unit, quoted(&g[0].under)),
            None => place_text(g, set)?,
        };
        out.push(StepView { id, members, auto, ..Default::default() });
    }

    // ── 包む：中身がそろった直後に入れる。内側の紙が先 ──
    let mut left: Vec<_> = project.wraps.iter().filter(|w| !w.hidden && w.set.is_none() && !home.contains_key(w.id.as_str())).collect();
    left.retain(|w| wrap::has_contents(&project.parts.iter().filter(|p| !p.hidden).cloned().collect::<Vec<_>>(), &project.wraps, w));
    let mut done: Vec<(Vec<String>, Vec<String>, String)> = vec![];
    while !left.is_empty() {
        let ready = left.iter().position(|w| !w.targets.iter().any(|t| left.iter().any(|o| o.id == *t))).unwrap_or(0);
        let w = left.remove(ready);
        let mut needs: Vec<String> = vec![];
        for t in &w.targets {
            if let Some(s) = home.get(t.as_str()) {
                if !needs.contains(s) { needs.push(s.clone()) }
            }
        }
        let names: Vec<String> = shown.iter().filter(|p| w.targets.contains(&p.id)).map(|p| base_name(&p.name).to_string()).collect();
        // 同じ手順で置いたものを 1 つずつ包むなら、まとめて 1 つの手順にする
        if names.len() == 1 && names.len() == w.targets.len() {
            if let Some((_, _, id)) = done.iter().find(|d| d.0 == needs && d.1 == names) {
                let id = id.clone();
                if let Some(s) = out.iter_mut().find(|s| s.id == id) {
                    s.members.push(w.id.clone());
                    s.auto = format!("{}{} 個を、1 個ずつ包む", quoted(&names), s.members.len());
                }
                home.insert(&w.id, id);
                continue;
            }
        }
        let auto = if names.is_empty() { format!("全体を「{}」で包む", w.name) } else if names.len() == 1 { format!("{}を紙で包む", quoted(&names)) } else { format!("{}をまとめて包む", quoted(&names)) };
        let mut at = out.iter().rposition(|s: &StepView| needs.contains(&s.id)).map_or(out.len(), |i| i + 1);
        while out.get(at).is_some_and(|s| done.iter().any(|d| d.2 == s.id)) { at += 1 }
        done.push((needs.clone(), names, w.id.clone()));
        home.insert(&w.id, w.id.clone());
        out.insert(at, StepView { id: w.id.clone(), members: vec![w.id.clone()], auto, needs, ..Default::default() });
    }
    // ── 締める・かぶせる：相手がそろい、包み終えた後。掛けた順に並べる ──
    let mut last: Option<String> = None;
    let owned: Vec<Part> = shown.iter().map(|p| (*p).clone()).collect();
    for f in project.finishes.iter().filter(|f| !f.hidden) {
        let on = f.pick(&owned);
        if on.is_empty() { continue }
        let mut needs: Vec<String> = vec![];
        for p in &on {
            if let Some(s) = home.get(p.id.as_str()) {
                if !needs.contains(s) { needs.push(s.clone()) }
            }
        }
        let mut at = out.iter().rposition(|s| needs.contains(&s.id)).map_or(out.len(), |i| i + 1);
        while out.get(at).is_some_and(|s| done.iter().any(|d| d.2 == s.id)) { at += 1 }
        if let Some(i) = last.as_ref().and_then(|l| out.iter().position(|s| s.id == *l)) { at = at.max(i + 1) }
        let n: u32 = crate::finish::make(&project.parts, &project.wraps, f)?.pieces.iter().map(|p| p.count).sum();
        if n == 0 { continue }
        let auto = if f.kind == "label" {
            let sides: Vec<&str> = f.faces.iter().map(|s| match s.as_str() { "right" => "右", "back" => "奥", "left" => "左", "top" => "上", _ => "手前" }).collect();
            format!("「{}」を{}の面に貼る", f.name, sides.join("・"))
        } else if f.kind == "cover" { format!("「{}」をかぶせる", f.name) } else { format!("「{}」{n} {}で{}", f.name, f.material.unit, match f.way.as_str() { "girth" => "胴回りを締める", "bore" => "穴を通して締める", _ => "縦に締める" }) };
        out.insert(at, StepView { id: f.id.clone(), members: vec![f.id.clone()], auto, needs, ..Default::default() });
        last = Some(f.id.clone());
    }
    for e in &project.extras {
        out.push(StepView { id: e.id.clone(), members: vec![e.id.clone()], auto: format!("「{}」{} {}を付ける", e.name, e.count, e.material.unit), ..Default::default() });
    }
    Ok(out)
}

/// 人が直した文と順番を重ねる。後から増えたものは、割り出した順の位置に入れる。
fn merge(auto: Vec<StepView>, saved: &[Step]) -> Vec<StepView> {
    let mut used = HashSet::new();
    let mut new_id = HashMap::new();
    let mut out: Vec<StepView> = vec![];
    for s in saved {
        let kept = |v: StepView| StepView { id: s.id.clone(), text: s.text.clone(), note: s.note.clone(), sample: s.sample, ..v };
        if s.members.is_empty() {
            out.push(kept(StepView::default()));
        } else if let Some(a) = auto.iter().find(|a| !used.contains(&a.id) && a.members.iter().any(|m| s.members.contains(m))) {
            used.insert(a.id.clone());
            new_id.insert(a.id.clone(), s.id.clone());
            out.push(kept(a.clone()));
        }
    }
    let mut at = 0;
    for a in auto {
        match new_id.get(&a.id) {
            Some(id) => at = out.iter().position(|s| s.id == *id).map_or(at, |i| i + 1),
            None => {
                out.insert(at, a);
                at += 1;
            }
        }
    }
    for s in &mut out {
        for n in &mut s.needs {
            if let Some(id) = new_id.get(n) { *n = id.clone() }
        }
    }
    // 中身より先に包む順になっていたら、包む手順を後ろへ送る
    for _ in 0..out.len() * out.len() {
        let late = (0..out.len()).find_map(|i| out.iter().rposition(|s| out[i].needs.contains(&s.id)).filter(|j| *j > i).map(|j| (i, j)));
        let Some((i, j)) = late else { break };
        let s = out.remove(i);
        out.insert(j, s);
    }
    out
}

pub fn list(project: &Project) -> Res<Vec<StepView>> {
    let mut out = merge(derive(project)?, &project.steps);
    for s in &mut out {
        s.uses = bom::of(project, |id| s.members.iter().any(|m| m == id))?
            .lines
            .iter()
            .map(|l| [l.name.as_str(), l.size.as_str(), &format!("{} {}", l.count, l.material.unit)].iter().filter(|t| !t.is_empty()).copied().collect::<Vec<_>>().join("　"))
            .collect();
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::samples;

    fn titles(p: &Project) -> Vec<String> {
        list(p).unwrap().iter().map(|s| s.title().to_string()).collect()
    }

    #[test]
    fn steps_follow_how_things_are_stacked_and_wrapped() {
        assert_eq!(titles(&samples::build("coil-pack").unwrap()), ["「パレット」1 枚を床に置く", "「コイル」を「パレット」に載せる", "「コイル」を紙で包む"]);
        // 2 本のまくら木にまたがる丸いコイルも、まくら木の後になる
        assert_eq!(
            titles(&samples::build("coil-side").unwrap()),
            ["「パレット」1 枚を床に置く", "「まくら木」4 本を「パレット」に載せる", "「コイル（小）」2 個を「まくら木」に載せる", "「コイル（小）」2 個を、1 個ずつ包む"]
        );
        let cartons = titles(&samples::build("cartons").unwrap());
        assert_eq!(cartons[1..], ["「段ボール箱」4 個を「パレット」に載せる", "「段ボール箱」4 個を「段ボール箱」に載せる", "「段ボール箱」をまとめて包む"]);
    }

    #[test]
    fn packs_are_one_step_and_extras_come_last() {
        let mut p = samples::build("plates").unwrap();
        p.steps.clear();
        let s = list(&p).unwrap();
        let t: Vec<_> = s.iter().map(|s| s.title()).collect();
        assert_eq!(
            t,
            ["「パレット」1 枚を床に置く", "「板」60 枚を 10 枚ずつ包み、「パレット」に載せる", "全体を「全体の包紙」で包む", "「乾燥剤」4 個を付ける", "「角当て（紙）」8 本を付ける", "「PPバンド」3 本を付ける"]
        );
        assert_eq!(s[1].members.len(), 12);
        assert_eq!(s[1].uses[0], "小分けの包紙（外まわり）　3701×132　6 枚");
        assert_eq!(s[2].needs, [s[1].id.clone()]);
    }

    #[test]
    fn edits_survive_changes_and_never_wrap_before_the_contents() {
        let mut p = samples::build("coil-pack").unwrap();
        let step = |id: &str, m: &[&str], text: &str| Step { id: id.into(), members: m.iter().map(|s| s.to_string()).collect(), text: text.into(), note: String::new(), sample: false };
        // 包む → コイル → （人が足した手順）の順に保存されている。パレットは後から敷いた
        p.steps = vec![step("w", &["s-wrap"], "ていねいに包む"), step("c", &["s-coil"], ""), step("free", &[], "ラベルを貼る"), step("gone", &["x"], "消えた部品")];
        assert_eq!(titles(&p), ["「パレット」1 枚を床に置く", "「コイル」を「パレット」に載せる", "ていねいに包む", "ラベルを貼る"]);
    }
}
