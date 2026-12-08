//! 時刻ユーティリティ。
//!
//! TS 正本 (`kmoni-collector.ts` の `formatJstDateParts`) は
//! 「UTC ミリ秒 + 9時間」を UTC ゲッタで読むことで JST 表記を得ている。
//! ここでも chrono 等に頼らず、unix ミリ秒から直接 JST の年月日時分秒を
//! 算出して同一の結果を返す。

/// days since unix epoch → (year, month, day)。Howard Hinnant の
/// civil_from_days アルゴリズム。
pub fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097); // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365; // [0, 399]
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32; // [1, 31]
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32; // [1, 12]
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// unix ミリ秒 → (年, 月, 日, 時, 分, 秒, ミリ秒) を指定オフセット
/// (分単位) の地方時として返す。
fn parts_with_offset(unix_ms: i64, offset_minutes: i64) -> (i64, u32, u32, u32, u32, u32, u32) {
    let shifted = unix_ms + offset_minutes * 60_000;
    let days = shifted.div_euclid(86_400_000);
    let tod = shifted.rem_euclid(86_400_000);
    let (y, mo, d) = civil_from_days(days);
    let h = (tod / 3_600_000) as u32;
    let mi = ((tod % 3_600_000) / 60_000) as u32;
    let s = ((tod % 60_000) / 1_000) as u32;
    let ms = (tod % 1_000) as u32;
    (y, mo, d, h, mi, s, ms)
}

/// JST (UTC+9) での (年, 月, 日, 時, 分, 秒)。
pub fn jst_parts(unix_ms: i64) -> (i64, u32, u32, u32, u32, u32) {
    let (y, mo, d, h, mi, s, _) = parts_with_offset(unix_ms, 9 * 60);
    (y, mo, d, h, mi, s)
}

/// `Date#toISOString()` 相当の UTC 表記 (例: `2026-12-08T05:12:30.620Z`)。
pub fn iso_from_unix_ms(unix_ms: i64) -> String {
    let (y, mo, d, h, mi, s, ms) = parts_with_offset(unix_ms, 0);
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}.{ms:03}Z")
}

/// 現在時刻の unix ミリ秒。
pub fn now_unix_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jst_conversion() {
        // 既知: 2026-01-01T15:30:00Z → JST 2026-01-02 00:30:00
        let t = 1_767_281_400_000; // 2026-01-01T15:30:00Z
        assert_eq!(jst_parts(t), (2026, 1, 2, 0, 30, 0));
        assert_eq!(iso_from_unix_ms(t), "2026-01-01T15:30:00.000Z");
        // 2026-12-08T03:00:00Z → JST 12:00:00
        assert_eq!(jst_parts(1_796_698_800_000), (2026, 12, 8, 12, 0, 0));
    }
}
