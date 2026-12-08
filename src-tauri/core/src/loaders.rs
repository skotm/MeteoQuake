//! 観測点・カラーマップデータのローダー。
//!
//! TS 正本: `kmoni-obspoints-loader.ts` / `pixels-loader.ts` /
//! `shindo-colormap-loader.ts`。データファイルは Collector の
//! `data/` をコピーしたものを `include_str!` で埋め込む
//! (TS 版も wrangler の Text/JSON ローダーでバンドル埋め込みだった)。

use serde::Deserialize;

pub const INTENSITY_POINTS_JSON: &str = include_str!("../data/intensity-points.json");
pub const PIXELS_CSV: &str = include_str!("../data/pixels.csv");
pub const SHINDO_COLORS_CSV: &str = include_str!("../data/shindo_colors.csv");

/* ─────────────────────────────────────────────
   カラーマップ (shindo-colormap-loader.ts)
   ───────────────────────────────────────────── */
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ColorStop {
    pub rgb: [u8; 3],
    pub intensity: f64,
}

/// `"val,r,g,b"` 形式のCSVテキストをパースする (TS `parseShindoColorsCsv`)。
pub fn parse_shindo_colors_csv(csv_text: &str) -> Vec<ColorStop> {
    let mut stops: Vec<ColorStop> = Vec::new();
    for line in csv_text.split('\n') {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let fields: Vec<&str> = trimmed.split(',').map(|s| s.trim()).collect();
        if fields.len() < 4 {
            continue;
        }
        stops.push(ColorStop {
            intensity: fields[0].parse::<f64>().unwrap_or(f64::NAN),
            rgb: [
                fields[1].parse::<u8>().unwrap_or(0),
                fields[2].parse::<u8>().unwrap_or(0),
                fields[3].parse::<u8>().unwrap_or(0),
            ],
        });
    }
    // 念のため震度順にソートしておく (TS と同じ)
    stops.sort_by(|a, b| a.intensity.partial_cmp(&b.intensity).unwrap_or(std::cmp::Ordering::Equal));
    stops
}

/* ─────────────────────────────────────────────
   kmoni 観測点 (kmoni-obspoints-loader.ts)
   ───────────────────────────────────────────── */
#[derive(Debug, Clone, PartialEq)]
pub struct KmoniObsPoint {
    pub id: u16,
    pub station_code: String,
    pub name: String,
    pub station_type: String,
    pub region: String,
    /// 実データでは null の点が22点ある (TS の型宣言は非nullだが実物は nullable)
    pub sub_region: Option<String>,
    pub is_suspended: bool,
    pub latitude: f64,
    pub longitude: f64,
    pub image_pixel_x: i64,
    pub image_pixel_y: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RawLatLon {
    pub latitude: f64,
    pub longitude: f64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RawPixel {
    pub x: i64,
    pub y: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RawPoint {
    pub center_point: RawPixel,
    #[allow(dead_code)]
    pub offset: RawPixel,
}

/// intensity-points.json の1要素 (TS `RawIntensityPoint`)。
#[derive(Debug, Clone, Deserialize)]
pub struct RawIntensityPoint {
    #[serde(rename = "type")]
    pub station_type: String,
    pub code: String,
    pub name: String,
    pub region: String,
    pub sub_region: Option<String>,
    pub is_suspended: bool,
    pub location: RawLatLon,
    /// 実データでは null の点が6点ある
    #[allow(dead_code)]
    pub japanese_coordinate_system_location: Option<RawLatLon>,
    pub point: Option<RawPoint>,
}

const KMONI_ID_BASE: u32 = 1;
const KMONI_ID_MAX: u32 = 4999;

/// ピクセル座標を持つ観測点のみを返す (TS `loadKmoniObsPoints`)。
/// 停止中・座標欠測の観測点は除外される。
pub fn load_kmoni_obs_points(raw: &[RawIntensityPoint]) -> Result<Vec<KmoniObsPoint>, String> {
    let usable: Vec<&RawIntensityPoint> = raw
        .iter()
        .filter(|p| p.point.is_some() && !p.is_suspended)
        .collect();

    if usable.len() as u32 > KMONI_ID_MAX - KMONI_ID_BASE + 1 {
        return Err(format!(
            "kmoni観測点数({})がID割当範囲({}-{})を超えています",
            usable.len(),
            KMONI_ID_BASE,
            KMONI_ID_MAX
        ));
    }

    Ok(usable
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let point = p.point.as_ref().expect("filtered: point is Some");
            KmoniObsPoint {
                id: (KMONI_ID_BASE as usize + i) as u16,
                station_code: p.code.clone(),
                name: p.name.clone(),
                station_type: p.station_type.clone(),
                region: p.region.clone(),
                sub_region: p.sub_region.clone(),
                is_suspended: p.is_suspended,
                latitude: p.location.latitude,
                longitude: p.location.longitude,
                image_pixel_x: point.center_point.x,
                image_pixel_y: point.center_point.y,
            }
        })
        .collect())
}

/// 埋め込み JSON テキストから `RawIntensityPoint` 列へパースする。
pub fn parse_intensity_points(json_text: &str) -> Result<Vec<RawIntensityPoint>, String> {
    serde_json::from_str(json_text).map_err(|e| format!("intensity-points.json のパースに失敗: {e}"))
}

/* ─────────────────────────────────────────────
   S-net 観測点 (pixels-loader.ts)
   ───────────────────────────────────────────── */
#[derive(Debug, Clone, PartialEq)]
pub struct SnetObsPointV2 {
    pub id: u16,
    pub station_code: String,
    /// `"S-net"` または `"sagami"`
    pub source_type: String,
    pub latitude: f64,
    pub longitude: f64,
    pub image_pixel_x: i64,
    pub image_pixel_y: i64,
}

const SNET_ID_BASE: u32 = 5000;
const SNET_ID_MAX: u32 = 9999;

/// pixels.csv のテキストをパースする (TS `parsePixelsCsv`)。
/// ヘッダ行あり、値の前後に空白を含む点に注意。
pub fn parse_pixels_csv(csv_text: &str) -> Result<Vec<SnetObsPointV2>, String> {
    let lines: Vec<&str> = csv_text
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .filter(|l| !l.trim().is_empty())
        .collect();
    if lines.is_empty() {
        return Err("pixels.csv: 空です".to_string());
    }
    let cols: Vec<&str> = lines[0].split(',').map(|c| c.trim()).collect();
    let idx_of = |key: &str| -> Result<usize, String> {
        cols.iter()
            .position(|&c| c == key)
            .ok_or_else(|| format!("pixels.csv: 想定した列 \"{key}\" が見つかりません"))
    };
    let (ix, iy, itype, icode, ilon, ilat) = (
        idx_of("x")?,
        idx_of("y")?,
        idx_of("type")?,
        idx_of("code")?,
        idx_of("lon")?,
        idx_of("lat")?,
    );

    let mut points: Vec<SnetObsPointV2> = Vec::new();
    for (i, line) in lines[1..].iter().enumerate() {
        let fields: Vec<&str> = line.split(',').map(|f| f.trim()).collect();
        let get = |idx: usize| -> &str { fields.get(idx).copied().unwrap_or("") };
        let ty = get(itype);
        if ty != "S-net" && ty != "sagami" {
            return Err(format!("pixels.csv 行{}: 未知のtype \"{}\"", i + 2, ty));
        }
        points.push(SnetObsPointV2 {
            id: (SNET_ID_BASE as usize + i) as u16,
            station_code: get(icode).to_string(),
            source_type: ty.to_string(),
            latitude: get(ilat).parse::<f64>().unwrap_or(f64::NAN),
            longitude: get(ilon).parse::<f64>().unwrap_or(f64::NAN),
            image_pixel_x: get(ix).parse::<i64>().unwrap_or(0),
            image_pixel_y: get(iy).parse::<i64>().unwrap_or(0),
        });
    }

    if points.len() as u32 > SNET_ID_MAX - SNET_ID_BASE + 1 {
        return Err(format!(
            "S-net/sagami観測点数({})がID割当範囲({}-{})を超えています",
            points.len(),
            SNET_ID_BASE,
            SNET_ID_MAX
        ));
    }

    Ok(points)
}

/// 埋め込みデータ一式を読み込む (DO の `ensureInitialized` 相当)。
pub fn load_embedded() -> Result<(Vec<KmoniObsPoint>, Vec<SnetObsPointV2>, Vec<ColorStop>), String> {
    let raw = parse_intensity_points(INTENSITY_POINTS_JSON)?;
    let kmoni = load_kmoni_obs_points(&raw)?;
    let snet = parse_pixels_csv(PIXELS_CSV)?;
    let stops = parse_shindo_colors_csv(SHINDO_COLORS_CSV);
    Ok((kmoni, snet, stops))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_counts() {
        let (kmoni, snet, stops) = load_embedded().expect("embedded data loads");
        assert_eq!(kmoni.len(), 1628, "解析対象の kmoni 観測点数");
        assert_eq!(snet.len(), 156, "S-net + sagami 観測点数");
        assert_eq!(stops.len(), 101, "カラーストップ数");
        assert_eq!(kmoni[0].id, 1);
        assert_eq!(kmoni[kmoni.len() - 1].id, 1628);
        assert_eq!(snet[0].id, 5000);
        assert_eq!(snet[snet.len() - 1].id, 5155);
        assert_eq!(stops[0].intensity, -3.0);
        assert_eq!(stops[stops.len() - 1].intensity, 7.0);
    }
}
