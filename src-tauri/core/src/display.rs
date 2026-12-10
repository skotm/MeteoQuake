//! 表示チャンネル (フェーズ3): 強震モニタ/長周期モニタの表示種別を
//! 切り替えて、生RGBのまま観測点色をフロントへ渡す。
//!
//! 検知チャンネル (jma_s + S-net の数値変換) とは分離する:
//! - 表示種別が `jma_s` の間は追加取得しない (フロントは検知チャンネルの
//!   数値から配色する従来表示)
//! - それ以外の種別では毎秒1枚追加で画像を取得し、観測点画素の生RGBを
//!   そのまま送る (色変換しないので、震度以外の指標や長周期でも
//!   本来の配色で表示できる)
//!
//! フレーム形式 (リトルエンディアン、全点スナップショット):
//! `[type u8 = 0x02][dataTime u32 (unix秒)][count u16]`
//! 以降エントリ `[id u16][r u8][g u8][b u8]` × count。
//! データなし (黒) の観測点はエントリ自体を含めない。

use std::collections::BTreeMap;

use crate::color::{color_distance, NO_DATA_RGB, NO_DATA_THRESHOLD};
use crate::image::{sample_pixel, DecodedImage};
use crate::kmoni::{fetch_latest_monitor_image, FetchLatestOptions};
use crate::loaders::KmoniObsPoint;

pub const DISPLAY_FRAME_TYPE: u8 = 0x02;
pub const DEFAULT_DISPLAY_TYPE: &str = "jma_s";

/// 選択可能な表示種別。kmoni 系は地表 `_s` / 地中 `_b` の両方、
/// 長周期 (abrsp*) は地表のみ。
pub const DISPLAY_TYPES: &[&str] = &[
    "jma_s", "jma_b",
    "acmap_s", "acmap_b",
    "vcmap_s", "vcmap_b",
    "dcmap_s", "dcmap_b",
    "rsp0125_s", "rsp0125_b",
    "rsp0250_s", "rsp0250_b",
    "rsp0500_s", "rsp0500_b",
    "rsp1000_s", "rsp1000_b",
    "rsp2000_s", "rsp2000_b",
    "rsp4000_s", "rsp4000_b",
    "abrspmx_s",
    "abrsp1s_s", "abrsp2s_s", "abrsp3s_s", "abrsp4s_s",
    "abrsp5s_s", "abrsp6s_s", "abrsp7s_s",
];

pub fn is_valid_display_type(image_type: &str) -> bool {
    DISPLAY_TYPES.contains(&image_type)
}

/// 画像から観測点ごとの生RGBを読み取る。黒 (データなし) と
/// 範囲外の点は除外する。
pub fn sample_raw_colors(
    image: &DecodedImage,
    obs_points: &[KmoniObsPoint],
) -> BTreeMap<u16, [u8; 3]> {
    let mut colors = BTreeMap::new();
    for point in obs_points {
        let Ok(rgb) = sample_pixel(image, point.image_pixel_x, point.image_pixel_y) else {
            continue;
        };
        if color_distance(rgb, NO_DATA_RGB) <= NO_DATA_THRESHOLD {
            continue;
        }
        colors.insert(point.id, rgb);
    }
    colors
}

pub fn encode_display_frame(data_time_ms: i64, colors: &BTreeMap<u16, [u8; 3]>) -> Vec<u8> {
    let mut buf = Vec::with_capacity(7 + colors.len() * 5);
    buf.push(DISPLAY_FRAME_TYPE);
    buf.extend_from_slice(&((data_time_ms / 1000) as u32).to_le_bytes());
    buf.extend_from_slice(&(colors.len() as u16).to_le_bytes());
    for (id, rgb) in colors {
        buf.extend_from_slice(&id.to_le_bytes());
        buf.extend_from_slice(rgb);
    }
    buf
}

/// 表示種別の画像を1枚取得して生RGBマップにする。
/// 戻り値は (データ時刻ms, 色マップ)。リトライ上限到達は `Err`。
pub async fn collect_display(
    client: &reqwest::Client,
    image_type: &str,
    obs_points: &[KmoniObsPoint],
    now_ms: i64,
) -> Result<(i64, BTreeMap<u16, [u8; 3]>), String> {
    let fetched =
        fetch_latest_monitor_image(client, image_type, now_ms, FetchLatestOptions::default())
            .await?;
    let Some((image, used_time)) = fetched else {
        return Err(format!("{image_type}画像の取得に失敗しました(リトライ上限到達)"));
    };
    Ok((used_time, sample_raw_colors(&image, obs_points)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_display_types() {
        assert!(is_valid_display_type("jma_s"));
        assert!(is_valid_display_type("rsp4000_b"));
        assert!(is_valid_display_type("abrspmx_s"));
        assert!(is_valid_display_type("abrsp7s_s"));
        assert!(!is_valid_display_type("abrspmx_b"));
        assert!(!is_valid_display_type("jma"));
        assert!(!is_valid_display_type("../etc"));
    }

    #[test]
    fn encode_display_frame_layout() {
        let mut colors = BTreeMap::new();
        colors.insert(1u16, [10, 20, 30]);
        colors.insert(1628u16, [255, 0, 128]);
        let buf = encode_display_frame(1_700_000_000_000, &colors);
        assert_eq!(buf[0], 0x02);
        assert_eq!(u32::from_le_bytes(buf[1..5].try_into().unwrap()), 1_700_000_000);
        assert_eq!(u16::from_le_bytes(buf[5..7].try_into().unwrap()), 2);
        assert_eq!(&buf[7..12], &[1, 0, 10, 20, 30]);
        assert_eq!(buf.len(), 7 + 2 * 5);
    }

    #[test]
    fn sample_raw_colors_skips_black() {
        // 2x1 画像: 左は黒 (データなし)、右は色付き
        let image = DecodedImage {
            width: 2,
            height: 1,
            data: vec![0, 0, 0, 255, 0, 0, 205, 255],
        };
        let make_point = |id: u16, x: i64| KmoniObsPoint {
            id,
            station_code: format!("S{id}"),
            name: format!("S{id}"),
            station_type: "K-NET".into(),
            region: "".into(),
            sub_region: None,
            is_suspended: false,
            latitude: 0.0,
            longitude: 0.0,
            image_pixel_x: x,
            image_pixel_y: 0,
        };
        let points = vec![make_point(1, 0), make_point(2, 1)];
        let colors = sample_raw_colors(&image, &points);
        assert_eq!(colors.len(), 1);
        assert_eq!(colors.get(&2), Some(&[0, 0, 205]));
    }
}
