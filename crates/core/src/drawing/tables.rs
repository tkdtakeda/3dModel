//! 表と表題欄。図面・画像・一覧のページで共通に使う。
use super::sheet::{ellipsis, text_width, Drawing, Item};
use super::Options;
use crate::bom::Bom;
use crate::model::Project;

pub const MARGIN: f64 = 10.;
const ROW: f64 = 5.6;
const SUB: f64 = 3.6;
const HEAD: f64 = 5.;
const SIZE: f64 = 2.7;

pub struct Col {
    pub head: &'static str,
    /// 表の幅に対する割合
    pub w: f64,
    pub center: bool,
}
pub const fn col(head: &'static str, w: f64, center: bool) -> Col {
    Col { head, w, center }
}

pub struct Row {
    pub cells: Vec<String>,
    /// 2 段目に小さく書くこと（品番・備考）
    pub sub: String,
}

pub fn height(rows: &[Row]) -> f64 {
    HEAD + ROW * (rows.len() + 1) as f64 + SUB * rows.iter().filter(|r| !r.sub.is_empty()).count() as f64
}

/// 高さに入る行数
pub fn fitting(rows: &[Row], room: f64) -> usize {
    (1..=rows.len()).take_while(|n| height(&rows[..*n]) <= room).last().unwrap_or(0)
}

/// 表を描き、下端の位置を返す
pub fn table(d: &mut Drawing, x: f64, y: f64, w: f64, title: &str, cols: &[Col], rows: &[Row]) -> f64 {
    d.bold(x, y + 3.4, title, 3.2, "start");
    let mut cy = y + HEAD;
    let mut line = |d: &mut Drawing, cells: &[&str], sub: &str, bold: bool| {
        let h = if sub.is_empty() { ROW } else { ROW + SUB };
        d.rect("thin", x, cy, w, h);
        let mut cx = x;
        for (i, (c, col)) in cells.iter().zip(cols).enumerate() {
            let cw = col.w * w;
            if i > 0 {
                // 2 段目は、番号の右から表の端までを 1 つの欄として使う
                d.line("thin", cx, cy, cx, cy + if i == 1 { h } else { ROW });
            }
            let s = ellipsis(c, SIZE, cw - 1.6);
            let (tx, anchor) = if col.center { (cx + cw / 2., "middle") } else { (cx + 1., "start") };
            if bold { d.bold(tx, cy + 3.9, s, SIZE, anchor) } else { d.text(tx, cy + 3.9, s, SIZE, anchor) }
            cx += cw;
        }
        if !sub.is_empty() {
            let left = x + cols[0].w * w;
            d.text(left + 1., cy + ROW + 2.2, ellipsis(sub, 2.3, x + w - left - 2.), 2.3, "start");
        }
        cy += h;
    };
    line(d, &cols.iter().map(|c| c.head).collect::<Vec<_>>(), "", true);
    for r in rows {
        line(d, &r.cells.iter().map(|c| c.as_str()).collect::<Vec<_>>(), &r.sub, false);
    }
    cy
}

/// 図の横に置く、使用資材の細い表。品番と備考は、あるものだけ 2 段目に書く。
pub fn material_table(bom: &Bom, w: f64, number: impl Fn(usize) -> String) -> (Vec<Col>, Vec<Row>) {
    let many = bom.quantity > 1;
    let cols = if many {
        vec![col("番", 0.08, true), col("品名", 0.35, false), col("寸法 (mm)", 0.31, false), col("1梱包", 0.13, true), col("合計", 0.13, true)]
    } else {
        vec![col("番", 0.08, true), col("品名", 0.42, false), col("寸法 (mm)", 0.36, false), col("数", 0.14, true)]
    };
    let rows = bom.lines.iter().enumerate().map(|(i, l)| {
        // 長い名前は、（ ）の中を 2 段目へ回して切れないようにする
        let long = text_width(&l.name, SIZE) > cols[1].w * w - 1.6;
        let (name, kind) = match l.name.rfind('（') {
            Some(at) if long && at > 0 => (l.name[..at].to_string(), l.name[at..].trim_matches(['（', '）']).to_string()),
            _ => (l.name.clone(), String::new()),
        };
        let mut cells = vec![number(i), name, l.size.clone(), format!("{} {}", l.count, l.material.unit)];
        if many {
            cells.push(l.total.to_string());
        }
        let m = &l.material;
        let mut sub: Vec<String> = [("品番", &m.code), ("備考", &m.note)].iter().filter(|s| !s.1.trim().is_empty()).map(|s| format!("{}：{}", s.0, s.1.replace('\n', " "))).collect();
        if !kind.is_empty() {
            sub.insert(0, kind);
        }
        Row { cells, sub: sub.join("　") }
    });
    let rows = rows.collect();
    (cols, rows)
}

pub fn material_title(bom: &Bom) -> String {
    if bom.quantity > 1 { format!("使用資材（{} 梱包分）", bom.quantity) } else { "使用資材（1 梱包分）".into() }
}
pub fn paper_total(bom: &Bom) -> String {
    format!("包紙の合計（1 梱包） {:.2} m²　約 {:.2} kg", bom.paper_area_m2, bom.paper_mass_kg)
}

/// 図の横に入りきらない資材を、紙いっぱいの表にして続きのページへ載せる
pub fn list_pages(project: &Project, opt: &Options, bom: &Bom, number: impl Fn(usize) -> String) -> Vec<Drawing> {
    let (width, height_mm, title_w) = super::paper(opt);
    let cols = [
        col("番", 0.045, true), col("品名", 0.25, false), col("品番・資材コード", 0.13, false), col("寸法 (mm)", 0.17, false),
        col("1 梱包", 0.065, true), col("合計", 0.065, true), col("単位", 0.05, true), col("備考", 0.225, false),
    ];
    let rows: Vec<Row> = bom.lines.iter().enumerate().map(|(i, l)| Row {
        cells: vec![number(i), l.name.clone(), l.material.code.clone(), l.size.clone(), l.count.to_string(), l.total.to_string(), l.material.unit.clone(), l.material.note.replace('\n', " ")],
        sub: String::new(),
    }).collect();
    let room = height_mm - MARGIN * 2. - 30. - 14.;
    let mut out = vec![];
    let mut rest = &rows[..];
    while !rest.is_empty() {
        let n = fitting(rest, room).max(1);
        let mut d = Drawing::new(width, height_mm);
        d.rect("frame", MARGIN, MARGIN, width - MARGIN * 2., height_mm - MARGIN * 2.);
        let y = table(&mut d, MARGIN + 4., MARGIN + 4., width - MARGIN * 2. - 8., &material_title(bom), &cols, &rest[..n]);
        rest = &rest[n..];
        if rest.is_empty() && bom.paper_area_m2 > 0. {
            d.text(width - MARGIN - 4., y + 4., paper_total(bom), SIZE, "end");
        }
        title_block(&mut d, project, opt, None, width - MARGIN - title_w, height_mm - MARGIN, title_w);
        out.push(d);
    }
    out
}

pub fn page_numbers(pages: &mut [Drawing]) {
    let n = pages.len();
    for (i, d) in pages.iter_mut().enumerate().filter(|_| n > 1) {
        let (x, y) = (d.width - MARGIN, d.height - 5.5);
        d.text(x, y, format!("{} / {n} 枚", i + 1), SIZE, "end");
    }
}

fn projection_mark(d: &mut Drawing, x: f64, y: f64) {
    // 第三角法の記号：左に円、右に円すい台
    d.items.push(Item::Circle { x: x + 2.2, y, r: 2., c: "thin" });
    d.items.push(Item::Circle { x: x + 2.2, y, r: 1., c: "thin" });
    let l = x + 6.;
    d.line("thin", l, y - 1., l, y + 1.);
    d.line("thin", l + 4.5, y - 2., l + 4.5, y + 2.);
    d.line("thin", l, y - 1., l + 4.5, y - 2.);
    d.line("thin", l, y + 1., l + 4.5, y + 2.);
}

/// 表題欄。`scale` がないとき（画像・一覧）は、尺度と投影法の欄を付けない。戻り値は上端。
pub fn title_block(d: &mut Drawing, project: &Project, opt: &Options, scale: Option<&str>, x: f64, bottom: f64, w: f64) -> f64 {
    let (row, label) = (7., 2.2);
    let lines = if scale.is_some() { 3. } else { 2. };
    let y = bottom - row * (lines + 1.) - 2.;
    let half = w / 2.;
    d.rect("frame", x, y, w, bottom - y);
    let cell = |d: &mut Drawing, cx: f64, cy: f64, cw: f64, head: &str, value: &str, size: f64| {
        d.text(cx + 1., cy + 2.6, head, label, "start");
        let v = ellipsis(value, size, cw - 12.);
        d.bold(cx + 11., cy + 4.9, v, size, "start");
    };
    cell(d, x, y + 0.5, w, "品名", &project.name, 4.);
    let mut cy = y + row + 2.;
    let m = &project.meta;
    let quantity = project.quantity.max(1).to_string();
    let second = match scale { Some(s) => ("尺度", s), None => ("梱包数", quantity.as_str()) };
    for (a, b) in [(("図番", m.drawing_no.as_str()), second), (("作成", m.author.as_str()), ("日付", opt.date.as_str()))] {
        d.line("thin", x, cy, x + w, cy);
        d.line("thin", x + half, cy, x + half, cy + row);
        cell(d, x, cy, half, a.0, a.1, 3.);
        cell(d, x + half, cy, half, b.0, b.1, 3.);
        cy += row;
    }
    if scale.is_some() {
        d.line("thin", x, cy, x + w, cy);
        d.line("thin", x + half, cy, x + half, cy + row);
        cell(d, x, cy, half, "単位", "mm", 3.);
        d.text(x + half + 1., cy + 2.6, "投影法", label, "start");
        projection_mark(d, x + half + 11., cy + 3.5);
        d.text(x + half + 23., cy + 4.5, "第三角法", 2.4, "start");
    }
    y
}

pub fn note(d: &mut Drawing, project: &Project, x: f64, y: f64, w: f64) {
    if !project.meta.note.is_empty() {
        d.bold(x, y + 5., "備考", SIZE, "start");
        d.text(x + 8., y + 5., ellipsis(&project.meta.note.replace('\n', " "), SIZE, w - 9.), SIZE, "start");
    }
}
