//! kmoni Collector の Rust 移植。
//!
//! TS 正本: `kmoni-collector.ts`。
//! - URL は「現在時刻 − 遅延秒」を JST 基準で組み立てる (latest.json 不使用)
//! - 404 なら遅延を +1 秒ずつ広げて最大 5 回リトライ
//! - GIF フレーム0 を RGBA デコードして観測点画素をサンプリング

use std::collections::BTreeMap;

use gif::{ColorOutput, DecodeOptions};

use crate::color::KMONI_INVALID_INTENSITY;
use crate::image::{collect_values, DecodedImage};
use crate::loaders::{ColorStop, KmoniObsPoint};
use crate::timeutil::jst_parts;
use crate::USER_AGENT;

pub const KMONI_BASE_URL: &str = "http://www.kmoni.bosai.go.jp/data/map_img/RealTimeImg/jma_s";
pub const KMONI_REALTIME_BASE: &str = "http://www.kmoni.bosai.go.jp/data/map_img/RealTimeImg";
/// 長周期地震動モニタ (lmoni)。URL 形式は kmoni と同じだがパスが異なる
/// (2026-12-08 実地確認済み)。
pub const LMONI_REALTIME_BASE: &str =
    "https://www.lmoni.bosai.go.jp/monitor/data/data/map_img/RealTimeImg";

/// TS `buildJmaSImageUrl`。`time_ms` は unix ミリ秒、表記は JST。
pub fn build_jma_s_image_url(time_ms: i64) -> String {
    build_monitor_image_url("jma_s", time_ms)
}

/// 表示種別 (`jma_s` / `acmap_b` / `rsp1000_s` / `abrspmx_s` 等) の
/// 画像URL。`abrsp*` は長周期モニタ (lmoni)、それ以外は強震モニタ
/// (kmoni)。どちらも JST 表記・同じファイル名規則。
pub fn build_monitor_image_url(image_type: &str, time_ms: i64) -> String {
    let base = if image_type.starts_with("abrsp") {
        LMONI_REALTIME_BASE
    } else {
        KMONI_REALTIME_BASE
    };
    let (y, mo, d, h, mi, s) = jst_parts(time_ms);
    format!(
        "{base}/{image_type}/{y:04}{mo:02}{d:02}/{y:04}{mo:02}{d:02}{h:02}{mi:02}{s:02}.{image_type}.gif"
    )
}

/// GIF バイト列のフレーム0を RGBA キャンバスへ展開する。
///
/// TS 正本の omggif `decodeAndBlitFrameRGBA(0, buf)` 相当:
/// - キャンバスはゼロ初期化 (幅×高さは論理スクリーンサイズ)
/// - フレームの矩形 (left/top/width/height) の位置に描画する
/// - 完全に透明な画素 (alpha=0) はキャンバスへコピーしない
///   (omggif の blit と同じく、透明画素の RGB は (0,0,0) のまま残る)
/// - フレーム0 のため dispose (前フレームの処分) は関係しない
pub fn decode_gif_frame0(bytes: &[u8]) -> Result<DecodedImage, String> {
    let mut options = DecodeOptions::new();
    options.set_color_output(ColorOutput::RGBA);
    let mut decoder = options
        .read_info(bytes)
        .map_err(|e| format!("gif decode failed: {e}"))?;
    let width = decoder.width() as u32;
    let height = decoder.height() as u32;
    // 注意: gif クレートの next_frame_info はメタデータのみで画素が
    // 含まれない。read_next_frame で画素バッファまで読み込む。
    let frame = decoder
        .read_next_frame()
        .map_err(|e| format!("gif decode failed: {e}"))?
        .ok_or_else(|| "gif decode failed: no frames".to_string())?
        .clone();

    let (f_left, f_top, f_w, f_h) = (
        frame.left as u32,
        frame.top as u32,
        frame.width as u32,
        frame.height as u32,
    );
    let src = &frame.buffer;
    let mut data = vec![0u8; (width * height * 4) as usize];
    for fy in 0..f_h {
        let dy = f_top + fy;
        if dy >= height {
            break;
        }
        for fx in 0..f_w {
            let dx = f_left + fx;
            if dx >= width {
                break;
            }
            let si = ((fy * f_w + fx) * 4) as usize;
            if si + 3 >= src.len() {
                break;
            }
            if src[si + 3] == 0 {
                continue; // 透明画素はコピーしない (ゼロ初期化のまま)
            }
            let di = ((dy * width + dx) * 4) as usize;
            data[di..di + 4].copy_from_slice(&src[si..si + 4]);
        }
    }
    Ok(DecodedImage { width, height, data })
}

/// TS `fetchAndDecodeGif`。404 は `Ok(None)`、それ以外の HTTP
/// エラーとデコードエラーは `Err`。
async fn fetch_and_decode_gif(client: &reqwest::Client, url: &str) -> Result<Option<DecodedImage>, String> {
    let res = client
        .get(url)
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("gif fetch failed: {e}"))?;
    if res.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !res.status().is_success() {
        return Err(format!("gif fetch failed: {} {}", res.status().as_u16(), url));
    }
    let buf = res.bytes().await.map_err(|e| format!("gif fetch failed: {e}"))?;
    Ok(Some(decode_gif_frame0(&buf)?))
}

#[derive(Debug, Clone, Copy)]
pub struct FetchLatestOptions {
    pub initial_delay_seconds: i64,
    pub max_retries: usize,
    pub retry_step_seconds: i64,
}

impl Default for FetchLatestOptions {
    fn default() -> Self {
        Self { initial_delay_seconds: 2, max_retries: 5, retry_step_seconds: 1 }
    }
}

/// TS `fetchLatestJmaSImage`。成功時は (画像, 実際に使った時刻ms)。
pub async fn fetch_latest_jma_s_image(
    client: &reqwest::Client,
    now_ms: i64,
    opts: FetchLatestOptions,
) -> Result<Option<(DecodedImage, i64)>, String> {
    fetch_latest_monitor_image(client, "jma_s", now_ms, opts).await
}

/// 表示種別を指定した汎用版。404 なら遅延を広げてリトライする
/// (jma_s と同じ規則。表示チャンネルでもそのまま使う)。
pub async fn fetch_latest_monitor_image(
    client: &reqwest::Client,
    image_type: &str,
    now_ms: i64,
    opts: FetchLatestOptions,
) -> Result<Option<(DecodedImage, i64)>, String> {
    for i in 0..opts.max_retries {
        let delay = opts.initial_delay_seconds + i as i64 * opts.retry_step_seconds;
        let t = now_ms - delay * 1000;
        let url = build_monitor_image_url(image_type, t);
        if let Some(image) = fetch_and_decode_gif(client, &url).await? {
            return Ok(Some((image, t)));
        }
    }
    Ok(None)
}

/// TS `KmoniCollectResult`。
#[derive(Debug, Clone)]
pub struct KmoniCollectResult {
    /// 実際に取得できた画像の時刻 (unix ミリ秒)
    pub data_time: Option<i64>,
    pub values: BTreeMap<u16, f64>,
    pub errors: Vec<String>,
}

/// TS `collectKmoni`。取得・デコードの例外は `Err` として伝播する
/// (DO 側が catch して失敗扱いにするのと同じ)。
pub async fn collect_kmoni(
    client: &reqwest::Client,
    obs_points: &[KmoniObsPoint],
    color_stops: &[ColorStop],
    now_ms: i64,
) -> Result<KmoniCollectResult, String> {
    let fetched = fetch_latest_jma_s_image(client, now_ms, FetchLatestOptions::default()).await?;
    let Some((image, used_time)) = fetched else {
        return Ok(KmoniCollectResult {
            data_time: None,
            values: BTreeMap::new(),
            errors: vec!["jma_s画像の取得に失敗しました(リトライ上限到達)".to_string()],
        });
    };
    let (values, errors) = collect_values(&image, obs_points, color_stops, KMONI_INVALID_INTENSITY);
    Ok(KmoniCollectResult { data_time: Some(used_time), values, errors })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_is_jst_based() {
        // 2026-12-08T03:00:00Z → JST 2026-12-08 12:00:00
        assert_eq!(
            build_jma_s_image_url(1_796_698_800_000),
            "http://www.kmoni.bosai.go.jp/data/map_img/RealTimeImg/jma_s/20261208/20261208120000.jma_s.gif"
        );
        // 日付またぎ: 2026-01-01T15:30:00Z → JST 2026-01-02 00:30:00
        assert_eq!(
            build_jma_s_image_url(1_767_281_400_000),
            "http://www.kmoni.bosai.go.jp/data/map_img/RealTimeImg/jma_s/20260102/20260102003000.jma_s.gif"
        );
    }
}
