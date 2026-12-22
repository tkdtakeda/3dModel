//! 保存・受け渡しするデータの形。長さは mm、座標は Y が上、Z が手前。
use glam::{DQuat, DVec3};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub type Params = BTreeMap<String, f64>;
/// 輪郭。先頭が外形、2 つ目以降は穴。
pub type Contours = Vec<Vec<[f64; 2]>>;

pub const FILE_VERSION: u32 = 1;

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
}

fn no_rotation() -> [f64; 4] {
    [0.0, 0.0, 0.0, 1.0]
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
