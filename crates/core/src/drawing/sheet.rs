//! 紙の上の図形（単位 mm・左上が原点）。画面側はこれをそのまま描く。
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(tag = "t", rename_all = "camelCase")]
pub enum Item {
    Line { c: &'static str, p: [f64; 4] },
    Text { x: f64, y: f64, s: String, size: f64, anchor: &'static str, bold: bool, rot: f64 },
    Circle { x: f64, y: f64, r: f64, c: &'static str },
    Arrow { p: [f64; 6] },
    /// 3D 画面の画像を入れる場所。`step` があれば、その手順までの姿。
    Image { x: f64, y: f64, w: f64, h: f64, step: Option<String> },
}

/// 紙 1 枚
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Drawing {
    pub width: f64,
    pub height: f64,
    pub items: Vec<Item>,
    #[serde(skip)]
    pub warnings: Vec<String>,
}

/// 文字の幅の見積もり（全角 1、半角 0.55）
pub fn text_width(s: &str, size: f64) -> f64 {
    s.chars().map(|c| if c.is_ascii() || c == 'φ' || c == '×' { 0.55 } else { 1. }).sum::<f64>() * size
}

/// 幅に入らない文字は末尾を … にする
pub fn ellipsis(s: &str, size: f64, width: f64) -> String {
    if text_width(s, size) <= width {
        return s.into();
    }
    let mut out = String::new();
    for c in s.chars() {
        if text_width(&out, size) + size * 2. > width { break }
        out.push(c);
    }
    out + "…"
}

/// 幅で折り返す。`lines` 行に入らない分は … にする。
pub fn wrap_text(s: &str, size: f64, width: f64, lines: usize) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut chars = s.trim().chars().peekable();
    while let Some(c) = chars.peek().copied() {
        let last = out.len() - 1;
        let next = format!("{}{c}", out[last]);
        // 行の頭に来ると読みにくい記号は、少しはみ出しても前の行に残す
        if text_width(&next, size) > width && !"、。」）".contains(c) {
            if out.len() == lines {
                let rest: String = chars.collect();
                out[last] = ellipsis(&format!("{}{rest}", out[last]), size, width);
                break;
            }
            out.push(String::new());
            continue;
        }
        out[last] = next;
        chars.next();
    }
    out
}

impl Drawing {
    pub fn new(width: f64, height: f64) -> Self {
        Self { width, height, items: vec![], warnings: vec![] }
    }
    pub fn line(&mut self, c: &'static str, x1: f64, y1: f64, x2: f64, y2: f64) {
        self.items.push(Item::Line { c, p: [x1, y1, x2, y2] });
    }
    pub fn rect(&mut self, c: &'static str, x: f64, y: f64, w: f64, h: f64) {
        self.line(c, x, y, x + w, y);
        self.line(c, x + w, y, x + w, y + h);
        self.line(c, x + w, y + h, x, y + h);
        self.line(c, x, y + h, x, y);
    }
    pub fn text(&mut self, x: f64, y: f64, s: impl Into<String>, size: f64, anchor: &'static str) {
        self.items.push(Item::Text { x, y, s: s.into(), size, anchor, bold: false, rot: 0. });
    }
    pub fn bold(&mut self, x: f64, y: f64, s: impl Into<String>, size: f64, anchor: &'static str) {
        self.items.push(Item::Text { x, y, s: s.into(), size, anchor, bold: true, rot: 0. });
    }
    pub fn turned_text(&mut self, x: f64, y: f64, s: impl Into<String>, size: f64, rot: f64) {
        self.items.push(Item::Text { x, y, s: s.into(), size, anchor: "middle", bold: false, rot });
    }
    /// 先端が (x, y)、向きが (dx, dy) の矢じり
    pub fn arrow(&mut self, x: f64, y: f64, dx: f64, dy: f64) {
        let l = dx.hypot(dy).max(1e-9);
        let (dx, dy) = (dx / l, dy / l);
        let (bx, by) = (x - dx * 2.2, y - dy * 2.2);
        self.items.push(Item::Arrow { p: [x, y, bx - dy * 0.45, by + dx * 0.45, bx + dy * 0.45, by - dx * 0.45] });
    }

    #[cfg(test)]
    pub fn points(&self) -> Vec<(f64, f64)> {
        self.items
            .iter()
            .flat_map(|i| match i {
                Item::Line { p, .. } => vec![(p[0], p[1]), (p[2], p[3])],
                Item::Text { x, y, s, size, anchor, rot, .. } if *rot == 0. => {
                    let w = text_width(s, *size);
                    let x0 = match *anchor { "start" => *x, "middle" => x - w / 2., _ => x - w };
                    vec![(x0, y - size), (x0 + w, *y)]
                }
                Item::Text { x, y, .. } => vec![(*x, *y)],
                Item::Circle { x, y, r, .. } => vec![(x - r, y - r), (x + r, y + r)],
                Item::Arrow { p } => vec![(p[0], p[1])],
                Item::Image { x, y, w, h, .. } => vec![(*x, *y), (x + w, y + h)],
            })
            .collect()
    }
    #[cfg(test)]
    pub fn text_boxes(&self) -> Vec<(String, [f64; 4])> {
        self.items
            .iter()
            .filter_map(|i| match i {
                Item::Text { x, y, s, size, anchor, .. } => {
                    let w = text_width(s, *size);
                    let x0 = match *anchor { "start" => *x, "middle" => x - w / 2., _ => x - w };
                    Some((s.clone(), [x0, y - size * 0.8, x0 + w, *y]))
                }
                _ => None,
            })
            .collect()
    }
    #[cfg(test)]
    pub fn texts(&self) -> Vec<String> {
        self.items.iter().filter_map(|i| if let Item::Text { s, .. } = i { Some(s.clone()) } else { None }).collect()
    }
}
