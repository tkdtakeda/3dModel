//! つみき3D の計算部。
//!
//! 画面・ファイル・OS には依存しない。入口は [`api::dispatch`] の 1 つだけで、
//! デスクトップアプリも確認用ブリッジも同じ入口を使う。
pub mod api;
pub mod bom;
pub mod excel;
pub mod deck;
pub mod finish;
pub mod guide;
pub mod drawing;
pub mod mesh;
pub mod model;
pub mod outline;
pub mod pdf;
pub mod samples;
pub mod shapes;
pub mod wrap;
