//! 色→震度変換。
//!
//! TS 正本: `kmoni-collector.ts` / `snet-collector.ts` の
//! `rgbToIntensity` (同一ロジック、番兵値だけが異なる)。
//! - 黒 (0,0,0) からの距離 ≤ 10 → 無効 (番兵値)
//! - RGB ユークリッド距離で最近傍のストップを採用
//! - 最近傍でも距離 > 60 → 無効 (番兵値)
//! - 番兵値: kmoni = 99 (7.0 が有効値になり得るため)、S-net = 7.0

use crate::loaders::ColorStop;

pub const NO_DATA_RGB: [u8; 3] = [0, 0, 0];
pub const NO_DATA_THRESHOLD: f64 = 10.0;
pub const FAR_FROM_STOPS_THRESHOLD: f64 = 60.0;
pub const KMONI_INVALID_INTENSITY: f64 = 99.0;
pub const SNET_INVALID_INTENSITY: f64 = 7.0;

pub fn color_distance(a: [u8; 3], b: [u8; 3]) -> f64 {
    let dr = a[0] as f64 - b[0] as f64;
    let dg = a[1] as f64 - b[1] as f64;
    let db = a[2] as f64 - b[2] as f64;
    (dr * dr + dg * dg + db * db).sqrt()
}

/// TS `rgbToIntensity` 本体。無効時は `invalid_intensity` を返す。
pub fn rgb_to_intensity(rgb: [u8; 3], color_stops: &[ColorStop], invalid_intensity: f64) -> f64 {
    if color_distance(rgb, NO_DATA_RGB) <= NO_DATA_THRESHOLD {
        return invalid_intensity;
    }
    let mut nearest = &color_stops[0];
    let mut min_dist = f64::INFINITY;
    for stop in color_stops {
        let d = color_distance(rgb, stop.rgb);
        if d < min_dist {
            min_dist = d;
            nearest = stop;
        }
    }
    if min_dist > FAR_FROM_STOPS_THRESHOLD {
        return invalid_intensity;
    }
    nearest.intensity
}

/// kmoni 版 (番兵 99)。
pub fn rgb_to_intensity_kmoni(rgb: [u8; 3], color_stops: &[ColorStop]) -> f64 {
    rgb_to_intensity(rgb, color_stops, KMONI_INVALID_INTENSITY)
}

/// S-net 版 (番兵 7.0)。
pub fn rgb_to_intensity_snet(rgb: [u8; 3], color_stops: &[ColorStop]) -> f64 {
    rgb_to_intensity(rgb, color_stops, SNET_INVALID_INTENSITY)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::loaders::parse_shindo_colors_csv;

    fn stops() -> Vec<ColorStop> {
        parse_shindo_colors_csv(crate::loaders::SHINDO_COLORS_CSV)
    }

    #[test]
    fn black_is_invalid() {
        let s = stops();
        assert_eq!(rgb_to_intensity_kmoni([0, 0, 0], &s), KMONI_INVALID_INTENSITY);
        assert_eq!(rgb_to_intensity_snet([0, 0, 0], &s), SNET_INVALID_INTENSITY);
        // 黒に近い色 (距離<=10) も無効
        assert_eq!(rgb_to_intensity_kmoni([5, 5, 5], &s), KMONI_INVALID_INTENSITY);
        // 距離が 10 を超えれば判定対象になる
        assert_ne!(rgb_to_intensity_kmoni([0, 0, 205], &s), KMONI_INVALID_INTENSITY);
    }

    #[test]
    fn exact_stop_color_returns_its_intensity() {
        let s = stops();
        // CSV 先頭: -3.0 → (0,0,205)。黒距離が大きいので通常判定される
        let stop = s.iter().find(|st| st.intensity == -3.0).unwrap();
        assert_eq!(stop.rgb, [0, 0, 205]);
        assert_eq!(rgb_to_intensity_kmoni(stop.rgb, &s), -3.0);
        // 中間のストップも完全一致ならその震度
        let stop = s.iter().find(|st| st.intensity == 3.5).unwrap();
        assert_eq!(rgb_to_intensity_kmoni(stop.rgb, &s), 3.5);
        assert_eq!(rgb_to_intensity_snet(stop.rgb, &s), 3.5);
    }

    #[test]
    fn near_stop_color_snaps_to_nearest() {
        let s = stops();
        let stop = s.iter().find(|st| st.intensity == 3.5).unwrap();
        let rgb = [stop.rgb[0].saturating_add(2), stop.rgb[1], stop.rgb[2]];
        assert_eq!(rgb_to_intensity_kmoni(rgb, &s), 3.5);
    }

    #[test]
    fn far_from_all_stops_is_invalid() {
        let s = stops();
        // 白は全ストップから 60 より遠い想定
        assert_eq!(rgb_to_intensity_kmoni([255, 255, 255], &s), KMONI_INVALID_INTENSITY);
        assert_eq!(rgb_to_intensity_snet([255, 255, 255], &s), SNET_INVALID_INTENSITY);
    }
}
