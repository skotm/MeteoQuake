//! S-net Collector (v2) の Rust 移植。
//!
//! TS 正本: `snet-collector.ts`。
//! 海しる ArcGIS ImageServer から最新時刻を query し、exportImage で
//! 1000×1000 PNG を取得して観測点画素をサンプリングする。

use std::collections::BTreeMap;

use image::ImageFormat;

use crate::color::{rgb_to_intensity_snet, SNET_INVALID_INTENSITY};
use crate::image::{collect_values, DecodedImage};
use crate::loaders::{ColorStop, SnetObsPointV2};
use crate::timeutil::{civil_from_days, now_unix_ms};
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

/// msil 向けのリクエストにブラウザ相当のヘッダーを付ける。
/// 実機では素の reqwest リクエストが 403 になったため (2026-12-10)、
/// UA / Referer に加えて Accept 系もブラウザに寄せる。
fn msil_headers(req: reqwest::RequestBuilder, accept: &str) -> reqwest::RequestBuilder {
    req.header(reqwest::header::USER_AGENT, USER_AGENT)
        .header(reqwest::header::REFERER, REFERER)
        .header(reqwest::header::ACCEPT, accept)
        .header(reqwest::header::ACCEPT_LANGUAGE, "ja,en-US;q=0.9,en;q=0.8")
}

/// HTTP エラー時に本文の先頭をエラー文字列へ含める (WAF のブロック
/// ページなのか ArcGIS のエラー JSON なのかを diag.log で判別するため)。
async fn error_with_body(prefix: &str, res: reqwest::Response) -> String {
    let status = res.status().as_u16();
    let body = res.text().await.unwrap_or_default();
    let snippet: String = body.chars().take(200).collect();
    let snippet = snippet.replace(['\n', '\r'], " ");
    format!("{prefix} failed: {status} body={snippet}")
}

/// TS `fetchLatestMsilStartTime`。features が無ければ `Ok(None)`、
/// HTTP エラーは `Err`。
pub async fn fetch_latest_msil_start_time(client: &reqwest::Client) -> Result<Option<i64>, String> {
    let res = msil_headers(client.get(QUERY_URL), "application/json, text/plain, */*")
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
        return Err(error_with_body("query", res).await);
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
    let res = msil_headers(
        client.get(EXPORT_IMAGE_URL),
        "image/avif,image/webp,image/png,image/*,*/*;q=0.8",
    )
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
        return Err(error_with_body("exportImage", res).await);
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

/// S-net 収集の入口。まず海しるタイル方式を試し、失敗したら
/// ArcGIS ImageServer 方式 (TS 正本) にフォールバックする。
///
/// タイル方式を主にする理由: ArcGIS の query は直接クライアントに
/// 対してメンテナンス表示 (403) を返し続けており (2026-12-08〜10
/// 実機・VM・ブラウザで確認)、Collector (Cloudflare) 経由でしか
/// 通らない。一方タイルは静的ファイルで、直接取得できることを
/// 実地確認済み (2026-12-10、155/156点の値が取れた)。
pub async fn collect_snet_v2(
    client: &reqwest::Client,
    obs_points: &[SnetObsPointV2],
    color_stops: &[ColorStop],
) -> Result<SnetCollectResultV2, String> {
    match collect_snet_tiles(client, obs_points, color_stops).await {
        Ok(result) if !result.values.is_empty() => return Ok(result),
        Ok(result) => {
            // タイルは取れたが値が空。ArcGIS 側も試す。
            let mut arcgis = collect_snet_arcgis(client, obs_points, color_stops).await;
            if let Ok(ref mut r) = arcgis {
                if r.values.is_empty() {
                    r.errors.splice(0..0, result.errors);
                }
            }
            arcgis
        }
        Err(tile_err) => match collect_snet_arcgis(client, obs_points, color_stops).await {
            Ok(mut result) => {
                if result.values.is_empty() {
                    result.errors.insert(0, tile_err);
                }
                Ok(result)
            }
            Err(arcgis_err) => Err(format!("{tile_err}; {arcgis_err}")),
        },
    }
}

/// TS `collectSnetV2` (ArcGIS ImageServer 方式)。query の例外は
/// `Err` として伝播し、exportImage の例外は結果の `errors` に入る
/// (TS の try/catch 通り)。
pub async fn collect_snet_arcgis(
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

// ── 海しるタイル方式 ─────────────────────────────────────────────
// 旧ドキュメント (SNET_IMAGE_PROCESSING.md) の方式。z=5, x=28,
// y=11 (北東) / 12 (南西) の2タイルに S-net 全点が収まる。
// タイル時刻は UTC の分単位 (yyyyMMddHHmm00)。静的ファイルなので
// ArcGIS のような接続元出し分けを受けない。

pub const TILE_BASE: &str = "https://www.msil.go.jp/data/tiles/smoni/tileimage";
const TILE_ZOOM_WORLD_PX: f64 = 8192.0; // z=5: 256 * 2^5
const TILE_X: i64 = 28;
const TILE_YS: [i64; 2] = [11, 12];
/// 緯度経度から導いた画素位置への系統オフセット (実測で校正済み。
/// 2026-12-10 の実タイルで 147/150点が直接ヒット、近傍探索併用で
/// 150/150点が Collector の値と一致した)。
const TILE_OFFSET_X: i64 = -1;
const TILE_OFFSET_Y: f64 = -2.0;
/// 近傍探索の半径 (ドットが小さいため、中心がずれても拾えるように)。
const TILE_SEARCH_RADIUS: i64 = 3;

fn format_tile_time_utc(unix_ms: i64) -> String {
    let secs = unix_ms.div_euclid(1000);
    let days = secs.div_euclid(86_400);
    let secs_of_day = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}{m:02}{d:02}{:02}{:02}00",
        secs_of_day / 3600,
        (secs_of_day % 3600) / 60
    )
}

/// タイル画像群から観測点の震度値を読み取る (純粋関数、テスト対象)。
/// 観測点の緯度経度を Web メルカトル (z=5) の画素位置へ変換し、
/// オフセット補正した中心から近傍探索で最初に見つかった有効色を使う。
pub fn sample_tile_values(
    tiles: &BTreeMap<i64, DecodedImage>,
    obs_points: &[SnetObsPointV2],
    color_stops: &[ColorStop],
) -> BTreeMap<u16, f64> {
    let mut values = BTreeMap::new();
    for point in obs_points {
        let gx = (point.longitude + 180.0) / 360.0 * TILE_ZOOM_WORLD_PX;
        let lat_rad = point.latitude.to_radians();
        let gy = (1.0 - (lat_rad.tan() + 1.0 / lat_rad.cos()).ln() / std::f64::consts::PI)
            / 2.0
            * TILE_ZOOM_WORLD_PX;
        let cx = (gx - (TILE_X * 256) as f64).round() as i64 + TILE_OFFSET_X;
        let cy = gy + TILE_OFFSET_Y;

        let mut found = None;
        'search: for rad in 0..=TILE_SEARCH_RADIUS {
            for ddx in -rad..=rad {
                for ddy in -rad..=rad {
                    if ddx.abs().max(ddy.abs()) != rad {
                        continue;
                    }
                    let px = cx + ddx;
                    let y_abs = cy + ddy as f64;
                    let tile_y = (y_abs / 256.0).floor() as i64;
                    let py = (y_abs - (tile_y * 256) as f64).round() as i64;
                    let Some(tile) = tiles.get(&tile_y) else { continue };
                    if px < 0 || py < 0 || px >= tile.width as i64 || py >= tile.height as i64 {
                        continue;
                    }
                    let idx = ((py as u32 * tile.width + px as u32) * 4) as usize;
                    let rgb = [tile.data[idx], tile.data[idx + 1], tile.data[idx + 2]];
                    let intensity = rgb_to_intensity_snet(rgb, color_stops);
                    if intensity != SNET_INVALID_INTENSITY {
                        found = Some(intensity);
                        break 'search;
                    }
                }
            }
        }
        if let Some(intensity) = found {
            values.insert(point.id, intensity);
        }
    }
    values
}

async fn fetch_tile(
    client: &reqwest::Client,
    tile_time: &str,
    tile_y: i64,
) -> Result<Option<DecodedImage>, String> {
    let url = format!("{TILE_BASE}/{tile_time}/{tile_time}/5/{TILE_X}/{tile_y}.png");
    let res = msil_headers(
        client.get(&url),
        "image/avif,image/webp,image/png,image/*,*/*;q=0.8",
    )
    .send()
    .await
    .map_err(|e| format!("tile fetch failed: {e}"))?;
    if res.status().as_u16() == 404 {
        return Ok(None); // まだ生成されていない時刻
    }
    if !res.status().is_success() {
        return Err(error_with_body("tile", res).await);
    }
    let buf = res.bytes().await.map_err(|e| format!("tile fetch failed: {e}"))?;
    Ok(Some(decode_png(&buf)?))
}

/// 海しるタイル方式で S-net を収集する。直近の分から最大5分遡って、
/// 両タイルが揃った最も新しい時刻を使う。
pub async fn collect_snet_tiles(
    client: &reqwest::Client,
    obs_points: &[SnetObsPointV2],
    color_stops: &[ColorStop],
) -> Result<SnetCollectResultV2, String> {
    let now_ms = now_unix_ms();
    let minute_ms = 60_000;
    let latest_minute = now_ms.div_euclid(minute_ms) * minute_ms;

    for back in 1..=5 {
        let data_time = latest_minute - back * minute_ms;
        let tile_time = format_tile_time_utc(data_time);
        let mut tiles = BTreeMap::new();
        let mut complete = true;
        for tile_y in TILE_YS {
            match fetch_tile(client, &tile_time, tile_y).await? {
                Some(img) => {
                    tiles.insert(tile_y, img);
                }
                None => {
                    complete = false;
                    break;
                }
            }
        }
        if !complete {
            continue;
        }
        let values = sample_tile_values(&tiles, obs_points, color_stops);
        return Ok(SnetCollectResultV2 { data_time, values, errors: Vec::new() });
    }
    Err("snet tiles not found (last 5 minutes)".to_string())
}
