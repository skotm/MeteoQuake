//! ゴールデンテスト: 実在の海しるタイル (2026-12-10 14:22 UTC) から
//! 緯度経度導出の画素位置+近傍探索で読み取った S-net 値が、
//! 期待値マップと全点一致することを確認する。
//!
//! フィクスチャ:
//! - `fixtures/snet_tile11.png.b64` / `snet_tile12.png.b64`
//!   … z=5, x=28, y=11/12 の実タイル
//! - `fixtures/expected_snet_tiles.json`
//!   … 同じタイルを独立実装 (Python) でサンプリングした {id: intensity}
//!   (155/156点。Collector の ArcGIS 経由の値とも 150/150点が一致確認済み)

use std::collections::BTreeMap;

use base64::Engine as _;
use mq_core::loaders::load_embedded;
use mq_core::snet::{decode_png, sample_tile_values};

fn decode_fixture(b64: &str) -> mq_core::image::DecodedImage {
    let cleaned: String = b64.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(cleaned.as_bytes())
        .expect("fixture base64 decodes");
    decode_png(&bytes).expect("fixture png decodes")
}

#[test]
fn golden_snet_tiles_match_expected() {
    let mut tiles = BTreeMap::new();
    tiles.insert(11, decode_fixture(include_str!("fixtures/snet_tile11.png.b64")));
    tiles.insert(12, decode_fixture(include_str!("fixtures/snet_tile12.png.b64")));

    let expected_raw: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(include_str!("fixtures/expected_snet_tiles.json"))
            .expect("expected json parses");
    let mut expected: BTreeMap<u16, f64> = BTreeMap::new();
    for (k, v) in &expected_raw {
        expected.insert(k.parse::<u16>().unwrap(), v.as_f64().unwrap());
    }
    assert_eq!(expected.len(), 155);

    let (_kmoni, snet_points, color_stops) = load_embedded().expect("embedded data loads");
    let values = sample_tile_values(&tiles, &snet_points, &color_stops);
    assert_eq!(values, expected);
}
