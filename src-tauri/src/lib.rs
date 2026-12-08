//! MeteoQuake Windows版 (Tauri) バックエンド。
//!
//! フェーズ1: 既存フロントエンドをそのまま表示する最小構成。
//! 画像の直接取得・解析 (Collector の Rust 移植) はフェーズ2で
//! ここへモジュールを追加していく。

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running MeteoQuake");
}
