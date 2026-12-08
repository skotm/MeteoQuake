//! 差分配信バイナリプロトコル。
//!
//! TS 正本: `protocol.ts` とバイト互換 (Little Endian 固定)。
//! ```text
//! offset  size  内容
//! 0       1     messageType (uint8) = 0x01
//! 1       4     dataTimeUnixSec (uint32 LE)
//! 5       2     entryCount (uint16 LE)
//! 7       4/件  { id: u16 LE, intensity: i16 LE (×100, -32768=無データ) }
//! ```

use std::collections::BTreeMap;

pub const MESSAGE_TYPE_INTENSITY_DELTA: u8 = 0x01;
pub const NO_DATA_SENTINEL: i16 = -32768;

/// JS の `Math.round` と同じ丸め (0.5 は +∞ 方向へ。
/// Rust の `f64::round` は 0.5 を絶対値方向に丸めるため負数で異なる)。
pub fn js_math_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct IntensityEntry {
    pub id: u16,
    /// 計測震度。無効値/観測不能になった場合は `None`
    pub intensity: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct IntensityDeltaMessage {
    pub data_time_unix_sec: u32,
    pub entries: Vec<IntensityEntry>,
}

/// TS `encodeIntensityDelta`。`data_time_ms` は unix ミリ秒
/// (TS は `Math.floor(getTime()/1000)` を u32 に格納する)。
pub fn encode_intensity_delta(
    data_time_ms: i64,
    entries: &[IntensityEntry],
) -> Result<Vec<u8>, String> {
    if entries.len() > 0xffff {
        return Err(format!("entryCountがuint16に収まりません: {}", entries.len()));
    }
    let mut buf = Vec::with_capacity(7 + entries.len() * 4);
    buf.push(MESSAGE_TYPE_INTENSITY_DELTA);
    buf.extend_from_slice(&(data_time_ms.div_euclid(1000) as u32).to_le_bytes());
    buf.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    for entry in entries {
        buf.extend_from_slice(&entry.id.to_le_bytes());
        let scaled = match entry.intensity {
            None => NO_DATA_SENTINEL as i64,
            Some(v) => js_math_round(v * 100.0) as i64,
        };
        if scaled != NO_DATA_SENTINEL as i64 && !( -32767..=32767 ).contains(&scaled) {
            return Err(format!(
                "intensityがint16表現範囲外です: id={} value={}",
                entry.id,
                entry.intensity.unwrap_or(f64::NAN)
            ));
        }
        buf.extend_from_slice(&(scaled as i16).to_le_bytes());
    }
    Ok(buf)
}

/// TS `decodeIntensityDelta`。
pub fn decode_intensity_delta(buf: &[u8]) -> Result<IntensityDeltaMessage, String> {
    if buf.len() < 7 {
        return Err(format!(
            "メッセージ長が不正です: expected>=7 actual={}",
            buf.len()
        ));
    }
    let ty = buf[0];
    if ty != MESSAGE_TYPE_INTENSITY_DELTA {
        return Err(format!("想定外のmessageType: 0x{:x}", ty));
    }
    let data_time_unix_sec = u32::from_le_bytes([buf[1], buf[2], buf[3], buf[4]]);
    let entry_count = u16::from_le_bytes([buf[5], buf[6]]) as usize;
    let expected_size = 7 + entry_count * 4;
    if buf.len() != expected_size {
        return Err(format!(
            "メッセージ長が不正です: expected={} actual={}",
            expected_size,
            buf.len()
        ));
    }
    let mut entries = Vec::with_capacity(entry_count);
    let mut offset = 7;
    for _ in 0..entry_count {
        let id = u16::from_le_bytes([buf[offset], buf[offset + 1]]);
        let scaled = i16::from_le_bytes([buf[offset + 2], buf[offset + 3]]);
        entries.push(IntensityEntry {
            id,
            intensity: if scaled == NO_DATA_SENTINEL { None } else { Some(scaled as f64 / 100.0) },
        });
        offset += 4;
    }
    Ok(IntensityDeltaMessage { data_time_unix_sec, entries })
}

/// TS `diffIntensityMaps`。変化があったエントリだけを抽出する。
/// 比較は ×100 して JS `Math.round` した値で行う (TS と同じ)。
pub fn diff_intensity_maps(
    previous: &BTreeMap<u16, f64>,
    current: &BTreeMap<u16, f64>,
) -> Vec<IntensityEntry> {
    let mut entries = Vec::new();
    for (id, value) in current {
        match previous.get(id) {
            None => entries.push(IntensityEntry { id: *id, intensity: Some(*value) }),
            Some(prev) => {
                if js_math_round(prev * 100.0) != js_math_round(value * 100.0) {
                    entries.push(IntensityEntry { id: *id, intensity: Some(*value) });
                }
            }
        }
    }
    for id in previous.keys() {
        if !current.contains_key(id) {
            entries.push(IntensityEntry { id: *id, intensity: None });
        }
    }
    entries
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_layout_matches_ts() {
        // TS: [0x01][sec u32 LE][count u16 LE][id u16 LE][i16 LE]...
        let entries = [
            IntensityEntry { id: 1, intensity: Some(2.5) },
            IntensityEntry { id: 5000, intensity: None },
            IntensityEntry { id: 42, intensity: Some(-3.0) },
        ];
        let buf = encode_intensity_delta(1_767_281_400_000, &entries).unwrap();
        assert_eq!(buf.len(), 7 + 3 * 4);
        assert_eq!(buf[0], 0x01);
        assert_eq!(u32::from_le_bytes(buf[1..5].try_into().unwrap()), 1_767_281_400);
        assert_eq!(u16::from_le_bytes(buf[5..7].try_into().unwrap()), 3);
        assert_eq!(u16::from_le_bytes(buf[7..9].try_into().unwrap()), 1);
        assert_eq!(i16::from_le_bytes(buf[9..11].try_into().unwrap()), 250);
        assert_eq!(u16::from_le_bytes(buf[11..13].try_into().unwrap()), 5000);
        assert_eq!(i16::from_le_bytes(buf[13..15].try_into().unwrap()), -32768);
        assert_eq!(i16::from_le_bytes(buf[17..19].try_into().unwrap()), -300);
    }

    #[test]
    fn roundtrip() {
        let entries = vec![
            IntensityEntry { id: 1, intensity: Some(-2.35) },
            IntensityEntry { id: 5155, intensity: Some(7.0) },
            IntensityEntry { id: 99, intensity: None },
        ];
        let buf = encode_intensity_delta(1_700_000_000_123, &entries).unwrap();
        let msg = decode_intensity_delta(&buf).unwrap();
        assert_eq!(msg.data_time_unix_sec, 1_700_000_000);
        assert_eq!(msg.entries, entries);
    }

    #[test]
    fn decode_rejects_bad_type_and_length() {
        let mut buf = encode_intensity_delta(0, &[]).unwrap();
        buf[0] = 0x02;
        assert!(decode_intensity_delta(&buf).is_err());
        let buf = encode_intensity_delta(0, &[IntensityEntry { id: 1, intensity: Some(1.0) }]).unwrap();
        assert!(decode_intensity_delta(&buf[..buf.len() - 1]).is_err());
    }

    #[test]
    fn js_round_matches_js() {
        assert_eq!(js_math_round(0.5), 1.0);
        assert_eq!(js_math_round(-0.5), 0.0);
        assert_eq!(js_math_round(-1.5), -1.0);
        assert_eq!(js_math_round(2.49), 2.0);
        assert_eq!(js_math_round(-2.51), -3.0);
    }

    #[test]
    fn diff_detects_add_change_remove() {
        let prev: BTreeMap<u16, f64> = [(1, 1.0), (2, 2.0), (3, 3.0)].into_iter().collect();
        let cur: BTreeMap<u16, f64> = [(1, 1.0), (2, 2.1), (4, 0.5)].into_iter().collect();
        let diff = diff_intensity_maps(&prev, &cur);
        assert_eq!(
            diff,
            vec![
                IntensityEntry { id: 2, intensity: Some(2.1) },
                IntensityEntry { id: 4, intensity: Some(0.5) },
                IntensityEntry { id: 3, intensity: None },
            ]
        );
        // ×100 丸めで同じになる変化は差分にしない (TS と同じ)
        let cur2: BTreeMap<u16, f64> = [(1, 1.001), (2, 2.0), (3, 3.0)].into_iter().collect();
        assert!(diff_intensity_maps(&prev, &cur2).is_empty());
    }
}
