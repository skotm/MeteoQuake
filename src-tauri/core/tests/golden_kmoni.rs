//! ゴールデンテスト: 実在の強震モニタ GIF に対して、TS 正本
//! (`collectKmoni`) が生成した期待値マップと Rust 実装の出力が
//! 全点一致することを確認する。
//!
//! フィクスチャ:
//! - `fixtures/jma_s.gif.b64` … 実画像 (2026-12-08 14:12:09 JST の
//!   jma_s GIF) を base64 化したもの
//! - `fixtures/expected_jma_s.json` … TS 正本を fetch スタブで実行し
//!   生成した {id: intensity} マップ
//!
//! Rust 側は collect_kmoni の後半 (デコード→サンプリング→色変換) と
//! 同一のコードパス (`decode_gif_frame0` + `collect_values`) を使う。

use std::collections::BTreeMap;

use base64::Engine as _;
use mq_core::color::KMONI_INVALID_INTENSITY;
use mq_core::image::collect_values;
use mq_core::kmoni::decode_gif_frame0;
use mq_core::loaders::load_embedded;

#[test]
fn golden_jma_s_matches_ts() {
    let b64 = include_str!("fixtures/jma_s.gif.b64");
    let cleaned: String = b64.chars().filter(|c| !c.is_whitespace()).collect();
    let gif_bytes = base64::engine::general_purpose::STANDARD
        .decode(cleaned.as_bytes())
        .expect("fixture base64 decodes");
    assert_eq!(&gif_bytes[..6], b"GIF89a");

    let expected_json = include_str!("fixtures/expected_jma_s.json");
    let expected_raw: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(expected_json).expect("expected json parses");
    let mut expected: BTreeMap<u16, f64> = BTreeMap::new();
    for (k, v) in &expected_raw {
        expected.insert(k.parse::<u16>().unwrap(), v.as_f64().unwrap());
    }

    let (kmoni_points, _snet, color_stops) = load_embedded().expect("embedded data loads");
    let image = decode_gif_frame0(&gif_bytes).expect("gif decodes");
    assert_eq!((image.width, image.height), (352, 400));

    let (values, errors) = collect_values(&image, &kmoni_points, &color_stops, KMONI_INVALID_INTENSITY);
    assert!(errors.is_empty(), "unexpected errors: {:?}", &errors[..errors.len().min(5)]);

    if values != expected {
        let missing: Vec<u16> = expected.keys().filter(|k| !values.contains_key(k)).copied().collect();
        let extra: Vec<u16> = values.keys().filter(|k| !expected.contains_key(k)).copied().collect();
        let changed: Vec<(u16, f64, f64)> = expected
            .iter()
            .filter_map(|(k, ev)| values.get(k).filter(|rv| *rv != ev).map(|rv| (*k, *ev, *rv)))
            .collect();
        panic!(
            "TS正本と不一致: rust={}点 expected={}点 missing={:?} extra={:?} changed={:?}",
            values.len(),
            expected.len(),
            &missing[..missing.len().min(10)],
            &extra[..extra.len().min(10)],
            &changed[..changed.len().min(10)],
        );
    }
}
