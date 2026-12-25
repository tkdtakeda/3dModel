//! 保存・受け渡しするデータの形。長さは mm、座標は Y が上、Z が手前。
use glam::{DQuat, DVec3};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub type Params = BTreeMap<String, f64>;
/// 輪郭。先頭が外形、2 つ目以降は穴。
pub type Contours = Vec<Vec<[f64; 2]>>;

/// 2：使用資材（material・extras・quantity）を追加
/// 3：作業手順（steps）を追加
/// 4：手作りの台・蓋（decks）と、バンド・ビニール（finishes）を追加
/// 5：枕木の溝と、材 1 本ずつの幅を追加
/// 6：上蓋の溝とラベルを追加
/// 7：溝を切る材を 1 本ずつ決められるようにした
pub const FILE_VERSION: u32 = 7;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub version: u32,
    pub name: String,
    #[serde(default)]
    pub meta: Meta,
    #[serde(default)]
    pub parts: Vec<Part>,
    #[serde(default)]
    pub wraps: Vec<Wrap>,
    #[serde(default)]
    pub measures: Vec<Measure>,
    /// 図に描かない資材（乾燥剤・角当てなど）
    #[serde(default)]
    pub extras: Vec<Extra>,
    /// 梱包数。使用資材の合計に掛ける。
    #[serde(default = "one")]
    pub quantity: u32,
    /// 作業手順のうち、人が直したもの。直していなければ空で、3D から割り出す。
    #[serde(default)]
    pub steps: Vec<Step>,
    /// 手作りの台・蓋の組み方。部品そのものは `parts` にあり、`group` でつながる。
    #[serde(default)]
    pub decks: Vec<crate::deck::Deck>,
    /// バンドと、かぶせるビニール
    #[serde(default)]
    pub finishes: Vec<crate::finish::Finish>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub id: String,
    /// この手順で加える部品・包紙・資材。空なら、人が足した手順。
    #[serde(default)]
    pub members: Vec<String>,
    /// 作業の文。空なら、割り出した文を使う。
    #[serde(default)]
    pub text: String,
    /// 注意点
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub sample: bool,
}

fn one() -> u32 {
    1
}

/// 使用資材として数えるための情報
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Material {
    /// 品番・資材コード
    pub code: String,
    pub unit: String,
    pub note: String,
}

impl Default for Material {
    fn default() -> Self {
        Self { code: String::new(), unit: "個".into(), note: String::new() }
    }
}

impl Material {
    pub fn unit(unit: &str) -> Self {
        Self { unit: unit.into(), ..Self::default() }
    }
}

fn sheets() -> Material {
    Material::unit("枚")
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Extra {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub size: String,
    pub count: u32,
    #[serde(default)]
    pub material: Material,
    #[serde(default)]
    pub sample: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Meta {
    pub author: String,
    pub drawing_no: String,
    pub note: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub id: String,
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub params: Params,
    #[serde(default)]
    pub contours: Contours,
    /// 形の中心の位置
    pub pos: [f64; 3],
    /// 向き（四元数 x, y, z, w）
    #[serde(default = "no_rotation")]
    pub rot: [f64; 4],
    #[serde(default)]
    pub color: String,
    /// この部品が載っている相手
    #[serde(default)]
    pub rests_on: Option<String>,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub sample: bool,
    /// 使用資材なら、その情報。製品（包む中身）は None。
    #[serde(default)]
    pub material: Option<Material>,
}

fn no_rotation() -> [f64; 4] {
    [0.0, 0.0, 0.0, 1.0]
}

impl Project {
    /// 1 つの物として数える、手作りの台・蓋
    pub fn whole_deck(&self, p: &Part) -> Option<&crate::deck::Deck> {
        self.decks.iter().find(|d| d.as_one && Some(&d.id) == p.group.as_ref())
    }
}

impl Part {
    pub fn quat(&self) -> DQuat {
        let q = DQuat::from_array(self.rot);
        if q.length_squared() > 1e-12 && q.is_finite() { q.normalize() } else { DQuat::IDENTITY }
    }
    pub fn to_world(&self, p: DVec3) -> DVec3 {
        self.quat() * p + DVec3::from_array(self.pos)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wrap {
    pub id: String,
    pub name: String,
    /// 包む相手。部品のほか、別の包紙も指定できる（小分けに包んだものを、さらに包む）
    pub targets: Vec<String>,
    /// "auto" | "x" | "y" | "z"：紙を巻き付ける軸
    pub axis: String,
    pub thickness: f64,
    pub gsm: f64,
    pub overlap: f64,
    pub turns: f64,
    pub fold: f64,
    pub roll_width: f64,
    pub cover_start: bool,
    pub cover_end: bool,
    pub bore: bool,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub sample: bool,
    /// 小分け包みのひとそろい。同じ値の包紙は、寸法の設定をまとめて変える。
    #[serde(default)]
    pub set: Option<String>,
    #[serde(default)]
    pub reveal: Reveal,
    #[serde(default = "sheets")]
    pub material: Material,
}

/// 中身の見せ方。紙の必要寸法には影響しない。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Reveal {
    /// "none" | "corner"（角を切る）| "faces"（面ごと）| "peel"（めくる）| "lift"（離す）
    pub mode: String,
    /// 大きさの割合（0〜1）
    pub amount: f64,
    /// "front-right" | "front-left" | "back-right" | "back-left"
    pub corner: String,
    /// 面の名前 → "show" | "clear" | "off"
    pub faces: BTreeMap<String, String>,
}

impl Default for Reveal {
    fn default() -> Self {
        Self { mode: "none".into(), amount: 0.5, corner: "front-right".into(), faces: BTreeMap::new() }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Measure {
    pub id: String,
    pub a: [f64; 3],
    pub b: [f64; 3],
    #[serde(default)]
    pub sample: bool,
}

/// 利用者にそのまま見せるエラー。`key` があれば該当する入力欄に出す。
#[derive(Clone, Debug, Serialize)]
pub struct UserError {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    pub message: String,
}

impl UserError {
    pub fn new(message: impl Into<String>) -> Self {
        Self { key: None, message: message.into() }
    }
    pub fn at(key: &str, message: impl Into<String>) -> Self {
        Self { key: Some(key.into()), message: message.into() }
    }
}

pub type Res<T> = Result<T, UserError>;

/// 寸法の表記。小数 1 桁まで、余分な 0 は付けない。
pub fn fmt_mm(v: f64) -> String {
    let r = (v * 10.0).round() / 10.0;
    if (r - r.round()).abs() < 1e-9 { format!("{}", r.round() as i64) } else { format!("{r:.1}") }
}
