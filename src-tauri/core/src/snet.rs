//! S-net Collector (v2) の Rust 移植。
//!
//! TS 正本: `snet-collector.ts`。
//! 海しる ArcGIS ImageServer から最新時刻を query し、exportImage で
//! 1000×1000 PNG を取得して観測点画素をサンプリングする。

use std::collections::BTreeMap;

use image::ImageFormat;

use crate::color::SNET_INVALID_INTENSITY;
use crate::image::{collect_values, DecodedImage};
use crate::loaders::{ColorStop, SnetObsPointV2};
use crate::timeutil::now_unix_ms;
use crate::USER_AGENT;

pub const QUERY_URL: &str =
    "https://www.msil.go.jp/arcgis/rest/services/Msil/DisasterPrevImg1/ImageServer/query";
pub const EXPORT_IMAGE_URL: &str =
    "https://www.msil.go.jp/arcgis/rest/services/Msil/DisasterPrevImg1/ImageServer/exportImage";

/// msil は Referer を見ているため、ブラウザが strict-origin-when-cross-origin
/// で送るのと同じ「オリジンのみ」の Referer を付ける (2026-12-09 実機切り分け)。
pub const REFERER: &str = "https://www.msil.go.jp/";

// main.py から移植した固定値 (TS 正本)。EPSG:3857、日本全域をカバー。
pub const BBOX: &str = "13409547.546603577,2713376.239114911,16907305.960932314,5966536.162931148";
pub const IMAGE_SIZE: &str = "1000,1000"; // pixels.csv の座標系はこの解像度が前提

/// TS `fetchLatestMsilStartTime`。features が無ければ `Ok(None)`、
/// HTTP エラーは `Err`。
pub async fn fetch_latest_msil_start_time(client: &reqwest::Client) -> Result<Option<i64>, String> {
    let res = client
        .get(QUERY_URL)
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .header(reqwest::header::REFERER, REFERER)
        .query(&[
            ("f", "json"),
            ("where", "1=1"),
            ("returnGeometry", "false"),
            ("outFields", "msilstarttime"),
            ("_", &now_unix_ms().to_string()), // キャッシュ回避 (TS と同じ)
        ])
        .send()
        .await
        .map_err(|e| format!("query failed: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("query failed: {}", res.status().as_u16()));
    }
    let text = res.text().await.map_err(|e| format!("query failed: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("query failed: {e}"))?;

    let mut latest: Option<i64> = None;
    if let Some(features) = data.get("features").and_then(|f| f.as_array()) {
        for f in features {
            if let Some(t) = f
                .get("attributes")
                .and_then(|a| a.get("msilstarttime"))
                .and_then(|v| v.as_i64())
            {
                latest = Some(latest.map_or(t, |cur: i64| cur.max(t)));
            }
        }
    }
    Ok(latest)
}

/// PNG バイト列を RGBA へデコードする (@jsquash/png 相当)。
pub fn decode_png(bytes: &[u8]) -> Result<DecodedImage, String> {
    let img = image::load_from_memory_with_format(bytes, ImageFormat::Png)
        .map_err(|e| format!("png decode failed: {e}"))?;
    let rgba = img.to_rgba8();
    let (width, height) = (rgba.width(), rgba.height());
    Ok(DecodedImage { width, height, data: rgba.into_raw() })
}

/// TS `fetchAndDecodeExportImage`。
async fn fetch_and_decode_export_image(
    client: &reqwest::Client,
    date_time: i64,
) -> Result<DecodedImage, String> {
    let res = client
        .get(EXPORT_IMAGE_URL)
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .header(reqwest::header::REFERER, REFERER)
        .query(&[
            ("f", "image"),
            ("time", &format!("{date_time},{date_time}")),
            ("bbox", BBOX),
            ("size", IMAGE_SIZE),
        ])
        .send()
        .await
        .map_err(|e| format!("exportImage failed: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("exportImage failed: {}", res.status().as_u16()));
    }
    let buf = res.bytes().await.map_err(|e| format!("exportImage failed: {e}"))?;
    decode_png(&buf)
}

/// TS `SnetCollectResultV2`。
#[derive(Debug, Clone)]
pub struct SnetCollectResultV2 {
    /// msilstarttime (エポックミリ秒想定)。取得できなかった場合は 0。
    pub data_time: i64,
    pub values: BTreeMap<u16, f64>,
    pub errors: Vec<String>,
}

/// TS `collectSnetV2`。query の例外は `Err` として伝播し、
/// exportImage の例外は結果の `errors` に入る (TS の try/catch 通り)。
pub async fn collect_snet_v2(
    client: &reqwest::Client,
    obs_points: &[SnetObsPointV2],
    color_stops: &[ColorStop],
) -> Result<SnetCollectResultV2, String> {
    let Some(data_time) = fetch_latest_msil_start_time(client).await? else {
        return Ok(SnetCollectResultV2 {
            data_time: 0,
            values: BTreeMap::new(),
            errors: vec!["msilstarttimeが取得できませんでした".to_string()],
        });
    };

    let image = match fetch_and_decode_export_image(client, data_time).await {
        Ok(img) => img,
        Err(e) => {
            return Ok(SnetCollectResultV2 {
                data_time,
                values: BTreeMap::new(),
                errors: vec![e],
            });
        }
    };

    let (values, errors) = collect_values(&image, obs_points, color_stops, SNET_INVALID_INTENSITY);
    Ok(SnetCollectResultV2 { data_time, values, errors })
}
