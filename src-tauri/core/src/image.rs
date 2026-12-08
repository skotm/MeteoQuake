//! デコード済み画像 (RGBA) と画素サンプリング、観測点ループの共通処理。
//!
//! TS 正本の `DecodedGif` / `DecodedImage` と `samplePixel`、および
//! 各 Collector の観測点ループに相当する。

use std::collections::BTreeMap;

use crate::color::rgb_to_intensity;
use crate::loaders::{ColorStop, KmoniObsPoint, SnetObsPointV2};

#[derive(Debug, Clone)]
pub struct DecodedImage {
    pub width: u32,
    pub height: u32,
    /// RGBA, `width * height * 4` バイト
    pub data: Vec<u8>,
}

/// TS `samplePixel`。範囲外はエラー文字列を返す。
pub fn sample_pixel(img: &DecodedImage, x: i64, y: i64) -> Result<[u8; 3], String> {
    if x < 0 || y < 0 || x >= img.width as i64 || y >= img.height as i64 {
        return Err(format!("pixel out of range: ({x},{y})"));
    }
    let idx = ((y as u32 * img.width + x as u32) * 4) as usize;
    Ok([img.data[idx], img.data[idx + 1], img.data[idx + 2]])
}

/// 観測点ループで必要な最小限のアクセサ。
pub trait PixelPoint {
    fn id(&self) -> u16;
    fn station_code(&self) -> &str;
    fn pixel_x(&self) -> i64;
    fn pixel_y(&self) -> i64;
}

impl PixelPoint for KmoniObsPoint {
    fn id(&self) -> u16 {
        self.id
    }
    fn station_code(&self) -> &str {
        &self.station_code
    }
    fn pixel_x(&self) -> i64 {
        self.image_pixel_x
    }
    fn pixel_y(&self) -> i64 {
        self.image_pixel_y
    }
}

impl PixelPoint for SnetObsPointV2 {
    fn id(&self) -> u16 {
        self.id
    }
    fn station_code(&self) -> &str {
        &self.station_code
    }
    fn pixel_x(&self) -> i64 {
        self.image_pixel_x
    }
    fn pixel_y(&self) -> i64 {
        self.image_pixel_y
    }
}

/// 各 Collector 共通の観測点ループ (TS の `collectKmoni` /
/// `collectSnetV2` の後半)。無効値 (番兵) は結果 Map に含めない。
/// エラーは TS と同じく `obs=<code>: Error: <message>` 形式で集める。
pub fn collect_values<P: PixelPoint>(
    img: &DecodedImage,
    obs_points: &[P],
    color_stops: &[ColorStop],
    invalid_intensity: f64,
) -> (BTreeMap<u16, f64>, Vec<String>) {
    let mut values = BTreeMap::new();
    let mut errors = Vec::new();
    for obs in obs_points {
        match sample_pixel(img, obs.pixel_x(), obs.pixel_y()) {
            Ok(rgb) => {
                let intensity = rgb_to_intensity(rgb, color_stops, invalid_intensity);
                if intensity != invalid_intensity {
                    values.insert(obs.id(), intensity);
                }
            }
            Err(e) => {
                errors.push(format!("obs={}: Error: {}", obs.station_code(), e));
            }
        }
    }
    (values, errors)
}
