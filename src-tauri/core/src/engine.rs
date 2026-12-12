//! 収集エンジン。
//!
//! TS 正本: `durable-object.ts` の `RealtimeDO` の意味論を移植する。
//! - alarm tick は最短周期 (kmoni 1秒) で回し、S-net は前回実行から
//!   60秒経過した時だけ実行する
//! - 連続失敗が閾値を超えたら該当ソースの値を全て「データなし」に落とす
//!   (kmoni 5回 / S-net 3回)
//! - 差分は protocol 形式にエンコードして送る
//!
//! DO との違い: 配信先は WebSocket ではなく、開始時に渡された
//! mpsc チャネル。また `bootstrap()` を呼ぶと差分算出の基準
//! (送信済みベースライン) がその時点のスナップショットにリセット
//! され、以降のフレームはスナップショットとの差分になる
//! (フロントが bootstrap を受け直した時に整合させるため)。

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::display::{collect_display, encode_display_frame, is_valid_display_type, DEFAULT_DISPLAY_TYPE};
use crate::kmoni::{collect_kmoni, KmoniCollectResult};
use crate::loaders::{load_embedded, ColorStop, KmoniObsPoint, SnetObsPointV2};
use crate::protocol::{diff_intensity_maps, encode_intensity_delta};
use crate::snet::{collect_snet_v2, SnetCollectResultV2};
use crate::timeutil::{iso_from_unix_ms, now_unix_ms};
use crate::build_http_client;

pub const KMONI_INTERVAL_MS: i64 = 1_000;
pub const SNET_INTERVAL_MS: i64 = 60_000;
pub const KMONI_FAILURE_THRESHOLD: u32 = 5;
pub const SNET_FAILURE_THRESHOLD: u32 = 3;
pub const DISPLAY_FAILURE_THRESHOLD: u32 = 5;

/// エンジンからフロントへの配信イベント。
#[derive(Debug, Clone)]
pub enum EngineEvent {
    /// 検知チャンネルの差分フレーム (protocol バイナリ)。
    IntensityFrame(Vec<u8>),
    /// 表示チャンネルの全点スナップショット (display バイナリ)。
    /// 表示種別が `jma_s` 以外の時だけ毎tick送る。
    DisplayFrame { display_type: String, frame: Vec<u8> },
}

/// bootstrap の観測点メタ (TS `StationMeta`)。
#[derive(Debug, Clone, Serialize)]
pub struct StationMeta {
    pub id: u16,
    pub source: String,
    #[serde(rename = "stationCode")]
    pub station_code: String,
    pub name: String,
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BootstrapValue {
    pub id: u16,
    pub intensity: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Credits {
    pub kmoni: String,
    pub snet: String,
}

/// TS `handleBootstrap` の応答ボディと同形。
#[derive(Debug, Clone, Serialize)]
pub struct Bootstrap {
    pub stations: Vec<StationMeta>,
    pub values: Vec<BootstrapValue>,
    #[serde(rename = "serverTime")]
    pub server_time: String,
    pub credits: Credits,
}

impl Bootstrap {
    pub fn to_json(&self) -> serde_json::Value {
        serde_json::to_value(self).unwrap_or(serde_json::Value::Null)
    }
}

struct Shared {
    current_values: BTreeMap<u16, f64>,
    /// 最後に送信 (または bootstrap で確定) した時点の値。差分基準。
    emitted_baseline: BTreeMap<u16, f64>,
    kmoni_failure_streak: u32,
    snet_failure_streak: u32,
    last_kmoni_data_time: Option<i64>,
    last_snet_run_at: Option<i64>,
    #[allow(dead_code)]
    last_snet_data_time: Option<i64>,
    /// 診断ログの重複抑制用 (最後に出した収集結果サマリ)。
    last_kmoni_log: String,
    last_snet_log: String,
    /// 表示チャンネルの種別ごとの参照カウント (サブウィンドウ対応)。
    /// `jma_s` は検知チャンネルで賄うため追加取得しない。
    display_type_counts: HashMap<String, u32>,
    display_failure_streaks: HashMap<String, u32>,
    last_display_logs: HashMap<String, String>,
}

impl Default for Shared {
    fn default() -> Self {
        Self {
            current_values: BTreeMap::new(),
            emitted_baseline: BTreeMap::new(),
            kmoni_failure_streak: 0,
            snet_failure_streak: 0,
            last_kmoni_data_time: None,
            last_snet_run_at: None,
            last_snet_data_time: None,
            last_kmoni_log: String::new(),
            last_snet_log: String::new(),
            display_type_counts: HashMap::new(),
            display_failure_streaks: HashMap::new(),
            last_display_logs: HashMap::new(),
        }
    }
}

/// DO の `runKmoniTick` 相当 (純粋な状態遷移として切り出し)。
fn apply_kmoni_result(
    shared: &mut Shared,
    result: &KmoniCollectResult,
    kmoni_points: &[KmoniObsPoint],
) {
    if result.values.is_empty() && !result.errors.is_empty() {
        shared.kmoni_failure_streak += 1;
    } else {
        shared.kmoni_failure_streak = 0;
        shared.last_kmoni_data_time = result.data_time;
    }

    if shared.kmoni_failure_streak >= KMONI_FAILURE_THRESHOLD {
        for p in kmoni_points {
            shared.current_values.remove(&p.id);
        }
        return;
    }

    for (id, value) in &result.values {
        shared.current_values.insert(*id, *value);
    }
}

/// DO の `runSnetTick` 相当。
fn apply_snet_result(
    shared: &mut Shared,
    result: &SnetCollectResultV2,
    snet_points: &[SnetObsPointV2],
) {
    if result.values.is_empty() && !result.errors.is_empty() {
        shared.snet_failure_streak += 1;
    } else {
        shared.snet_failure_streak = 0;
        shared.last_snet_data_time = if result.data_time != 0 { Some(result.data_time) } else { None };
    }

    if shared.snet_failure_streak >= SNET_FAILURE_THRESHOLD {
        for p in snet_points {
            shared.current_values.remove(&p.id);
        }
        return;
    }

    for (id, value) in &result.values {
        shared.current_values.insert(*id, *value);
    }
}

pub struct CollectorEngine {
    client: reqwest::Client,
    kmoni_points: Arc<Vec<KmoniObsPoint>>,
    snet_points: Arc<Vec<SnetObsPointV2>>,
    color_stops: Arc<Vec<ColorStop>>,
    stations: Vec<StationMeta>,
    shared: Arc<Mutex<Shared>>,
    handle: Option<JoinHandle<()>>,
    /// 診断用ロガー (任意)。収集結果のサマリが状態変化した時に呼ばれる。
    logger: Option<Arc<dyn Fn(String) + Send + Sync>>,
}

impl CollectorEngine {
    /// 埋め込みデータで初期化する (DO の `ensureInitialized` 相当)。
    pub fn new() -> Result<Self, String> {
        let client = build_http_client().map_err(|e| format!("http client: {e}"))?;
        Self::with_client(client)
    }

    pub fn with_client(client: reqwest::Client) -> Result<Self, String> {
        let (kmoni_points, snet_points, color_stops) = load_embedded()?;

        let mut stations: Vec<StationMeta> = Vec::with_capacity(kmoni_points.len() + snet_points.len());
        for p in &kmoni_points {
            stations.push(StationMeta {
                id: p.id,
                source: "kmoni".to_string(),
                station_code: p.station_code.clone(),
                name: p.name.clone(),
                lat: p.latitude,
                lon: p.longitude,
            });
        }
        for p in &snet_points {
            stations.push(StationMeta {
                id: p.id,
                source: "snet".to_string(),
                station_code: p.station_code.clone(),
                // TS: S-net の name は stationCode と同じ
                name: p.station_code.clone(),
                lat: p.latitude,
                lon: p.longitude,
            });
        }

        Ok(Self {
            client,
            kmoni_points: Arc::new(kmoni_points),
            snet_points: Arc::new(snet_points),
            color_stops: Arc::new(color_stops),
            stations,
            shared: Arc::new(Mutex::new(Shared::default())),
            handle: None,
            logger: None,
        })
    }

    /// 診断用ロガーを設定する。収集結果のサマリ (値の件数とエラー) が
    /// 変化した時にだけ呼ばれるので、毎秒のログで溢れることはない。
    pub fn set_logger(&mut self, logger: impl Fn(String) + Send + Sync + 'static) {
        self.logger = Some(Arc::new(logger));
    }

    pub fn stations(&self) -> &[StationMeta] {
        &self.stations
    }

    /// 現在値のスナップショットを bootstrap 形式で返す。
    /// 同時に差分基準をこのスナップショットへリセットする。
    pub fn bootstrap(&self) -> Bootstrap {
        let mut shared = self.shared.lock().unwrap();
        shared.emitted_baseline = shared.current_values.clone();
        let values = shared
            .current_values
            .iter()
            .map(|(id, intensity)| BootstrapValue { id: *id, intensity: *intensity })
            .collect();
        Bootstrap {
            stations: self.stations.clone(),
            values,
            server_time: iso_from_unix_ms(now_unix_ms()),
            credits: Credits {
                kmoni: "防災科学技術研究所 強震モニタ".to_string(),
                snet: "出典：海洋状況表示システム (https://www.msil.go.jp/) / 座標データ: t0729氏, 0Quake氏 / カラーマップ: ingen084氏 KyoshinShindoColorMap".to_string(),
            },
        }
    }

    pub fn bootstrap_json(&self) -> serde_json::Value {
        self.bootstrap().to_json()
    }

    pub fn is_running(&self) -> bool {
        self.handle.is_some()
    }

    /// 表示チャンネルの種別を1つ確保する (参照カウント)。
    /// 複数ウィンドウが別々の種別を見られるよう、種別ごとに数える。
    /// 同じ種別を複数ウィンドウで見ても取得は1回だけになる。
    pub fn acquire_display_type(&self, image_type: &str) -> Result<(), String> {
        if !is_valid_display_type(image_type) {
            return Err(format!("unknown display type: {image_type}"));
        }
        let mut shared = self.shared.lock().unwrap();
        let count = shared.display_type_counts.entry(image_type.to_string()).or_insert(0);
        *count += 1;
        if *count == 1 {
            shared.display_failure_streaks.insert(image_type.to_string(), 0);
            shared.last_display_logs.insert(image_type.to_string(), String::new());
        }
        Ok(())
    }

    /// 表示チャンネルの種別の確保を1つ手放す。参照が無くなった種別は
    /// 追加取得を止める。
    pub fn release_display_type(&self, image_type: &str) {
        let mut shared = self.shared.lock().unwrap();
        if let Some(count) = shared.display_type_counts.get_mut(image_type) {
            *count = count.saturating_sub(1);
            if *count == 0 {
                shared.display_type_counts.remove(image_type);
                shared.display_failure_streaks.remove(image_type);
                shared.last_display_logs.remove(image_type);
            }
        }
    }

    /// 現在確保されている表示種別の一覧 (診断・テスト用)。
    pub fn display_types(&self) -> Vec<String> {
        let shared = self.shared.lock().unwrap();
        let mut types: Vec<String> = shared.display_type_counts.keys().cloned().collect();
        types.sort();
        types
    }

    /// 収集を開始し、差分フレーム (protocol バイナリ) の受信側を返す。
    /// 既に開始している場合は何もせず、新しい受信側は返さない
    /// (二重起動防止のため `None`)。
    ///
    /// 注意: 内部で `tokio::spawn` するため、**Tokio ランタイムの文脈から
    /// 呼ぶこと**。文脈外から呼ぶと "there is no reactor running" で
    /// panic する (Tauri 側は async コマンドから呼ぶ)。
    pub fn start(&mut self) -> Option<mpsc::UnboundedReceiver<EngineEvent>> {
        if self.handle.is_some() {
            return None;
        }
        let (tx, rx) = mpsc::unbounded_channel::<EngineEvent>();
        let client = self.client.clone();
        let kmoni_points = Arc::clone(&self.kmoni_points);
        let snet_points = Arc::clone(&self.snet_points);
        let color_stops = Arc::clone(&self.color_stops);
        let shared = Arc::clone(&self.shared);
        let logger = self.logger.clone();

        self.handle = Some(tokio::spawn(async move {
            loop {
                tick(&client, &kmoni_points, &snet_points, &color_stops, &shared, &tx, &logger).await;
                // DO は alarm ハンドラ完了後に次回 alarm を +1秒で予約する
                tokio::time::sleep(std::time::Duration::from_millis(KMONI_INTERVAL_MS as u64)).await;
            }
        }));
        Some(rx)
    }

    /// 収集を停止する。
    pub fn stop(&mut self) {
        if let Some(handle) = self.handle.take() {
            handle.abort();
        }
    }
}

/// DO の `alarm` 1回分 (差分の broadcast まで)。
async fn tick(
    client: &reqwest::Client,
    kmoni_points: &[KmoniObsPoint],
    snet_points: &[SnetObsPointV2],
    color_stops: &[ColorStop],
    shared: &Arc<Mutex<Shared>>,
    tx: &mpsc::UnboundedSender<EngineEvent>,
    logger: &Option<Arc<dyn Fn(String) + Send + Sync>>,
) {
    // --- kmoni tick ---
    let kmoni_result = match collect_kmoni(client, kmoni_points, color_stops, now_unix_ms()).await {
        Ok(r) => r,
        Err(e) => KmoniCollectResult {
            data_time: None,
            values: BTreeMap::new(),
            errors: vec![format!("collectKmoni threw: {e}")],
        },
    };
    {
        let mut s = shared.lock().unwrap();
        apply_kmoni_result(&mut s, &kmoni_result, kmoni_points);
        if let Some(log) = logger {
            // 値の件数は毎秒揺れるため、重複抑制のキーはエラー状態だけにする
            // (件数まで含めると毎秒 diag.log へ書き込むことになる)。
            let key = format!("{:?}", kmoni_result.errors);
            if key != s.last_kmoni_log {
                s.last_kmoni_log = key;
                log(format!(
                    "kmoni: values={} errors={:?}",
                    kmoni_result.values.len(),
                    kmoni_result.errors
                ));
            }
        }
    }

    // --- snet tick (60秒に1回) ---
    let now = now_unix_ms();
    let snet_due = {
        let s = shared.lock().unwrap();
        s.last_snet_run_at.map_or(true, |last| now - last >= SNET_INTERVAL_MS)
    };
    if snet_due {
        let snet_result = match collect_snet_v2(client, snet_points, color_stops).await {
            Ok(r) => r,
            Err(e) => SnetCollectResultV2 {
                data_time: 0,
                values: BTreeMap::new(),
                errors: vec![format!("collectSnetV2 threw: {e}")],
            },
        };
        let mut s = shared.lock().unwrap();
        apply_snet_result(&mut s, &snet_result, snet_points);
        s.last_snet_run_at = Some(now);
        if let Some(log) = logger {
            let key = format!("{:?}", snet_result.errors);
            if key != s.last_snet_log {
                s.last_snet_log = key;
                log(format!(
                    "snet: values={} errors={:?} data_time={}",
                    snet_result.values.len(),
                    snet_result.errors,
                    snet_result.data_time
                ));
            }
        }
    }

    // --- 差分算出と送信 ---
    let frame = {
        let mut s = shared.lock().unwrap();
        let diff = diff_intensity_maps(&s.emitted_baseline, &s.current_values);
        if diff.is_empty() {
            None
        } else {
            let data_time = s.last_kmoni_data_time.unwrap_or_else(now_unix_ms);
            match encode_intensity_delta(data_time, &diff) {
                Ok(buf) => {
                    s.emitted_baseline = s.current_values.clone();
                    Some(buf)
                }
                Err(_) => None,
            }
        }
    };
    if let Some(buf) = frame {
        // 受信側が閉じていても収集は続ける (DO の個別ソケット送信失敗と同じ)
        let _ = tx.send(EngineEvent::IntensityFrame(buf));
    }

    // --- 表示チャンネル tick (確保中の種別ごとに毎秒追加取得) ---
    let display_types: Vec<String> = {
        let s = shared.lock().unwrap();
        s.display_type_counts
            .keys()
            .filter(|t| t.as_str() != DEFAULT_DISPLAY_TYPE)
            .cloned()
            .collect()
    };
    for display_type in display_types {
        match collect_display(client, &display_type, kmoni_points, now_unix_ms()).await {
            Ok((data_time, colors)) => {
                // 取得中に確保が外れていたら、この結果は捨てる
                // (フロント側でも種別照合するが、無駄な送信を避ける)。
                let mut s = shared.lock().unwrap();
                if s.display_type_counts.contains_key(&display_type) {
                    s.display_failure_streaks.insert(display_type.clone(), 0);
                    if let Some(log) = logger {
                        // 件数は毎秒揺れるので、正常状態への遷移時だけ記録する
                        let key = format!("ok:{display_type}");
                        if s.last_display_logs.get(&display_type) != Some(&key) {
                            s.last_display_logs.insert(display_type.clone(), key);
                            log(format!("display[{display_type}]: colors={}", colors.len()));
                        }
                    }
                    drop(s);
                    let frame = encode_display_frame(data_time, &colors);
                    let _ = tx.send(EngineEvent::DisplayFrame { display_type, frame });
                }
            }
            Err(e) => {
                let mut s = shared.lock().unwrap();
                if s.display_type_counts.contains_key(&display_type) {
                    let streak = s.display_failure_streaks.entry(display_type.clone()).or_insert(0);
                    *streak += 1;
                    let streak_now = *streak;
                    if let Some(log) = logger {
                        let summary = format!("display[{display_type}]: error {e}");
                        if s.last_display_logs.get(&display_type) != Some(&summary) {
                            s.last_display_logs.insert(display_type.clone(), summary.clone());
                            log(summary);
                        }
                    }
                    // 連続失敗が続いたら古い色を消すため空フレームを1回送る
                    if streak_now == DISPLAY_FAILURE_THRESHOLD {
                        drop(s);
                        let frame = encode_display_frame(now_unix_ms(), &BTreeMap::new());
                        let _ = tx.send(EngineEvent::DisplayFrame { display_type, frame });
                    }
                }
            }
        }
    }

}

#[cfg(test)]
mod tests {
    use super::*;

    fn kmoni_result(values: &[(u16, f64)], errors: &[&str]) -> KmoniCollectResult {
        KmoniCollectResult {
            data_time: Some(1_700_000_000_000),
            values: values.iter().copied().collect(),
            errors: errors.iter().map(|s| s.to_string()).collect(),
        }
    }

    #[test]
    fn failure_streak_drops_values_at_threshold() {
        let (kmoni_points, _, _) = load_embedded().unwrap();
        let mut shared = Shared::default();
        // 成功で値を入れる
        apply_kmoni_result(&mut shared, &kmoni_result(&[(1, 2.0)], &[]), &kmoni_points);
        assert_eq!(shared.current_values.get(&1), Some(&2.0));
        // 4回失敗ではまだ残る
        for _ in 0..4 {
            apply_kmoni_result(&mut shared, &kmoni_result(&[], &["boom"]), &kmoni_points);
        }
        assert_eq!(shared.current_values.get(&1), Some(&2.0));
        assert_eq!(shared.kmoni_failure_streak, 4);
        // 5回目で全点削除
        apply_kmoni_result(&mut shared, &kmoni_result(&[], &["boom"]), &kmoni_points);
        assert!(shared.current_values.is_empty());
        // 成功でストリークがリセットされる
        apply_kmoni_result(&mut shared, &kmoni_result(&[(1, 1.0)], &[]), &kmoni_points);
        assert_eq!(shared.kmoni_failure_streak, 0);
    }

    // start() が Tokio ランタイム文脈で動き、stop() で止まることの回帰テスト。
    // 文脈外から呼ぶと tokio::spawn が panic する (実機クラッシュの再発防止)。
    #[tokio::test]
    async fn start_and_stop_within_runtime() {
        let mut engine = CollectorEngine::with_client(reqwest::Client::new()).unwrap();
        let rx = engine.start();
        assert!(rx.is_some());
        assert!(engine.is_running());
        // 二重起動は None
        assert!(engine.start().is_none());
        engine.stop();
        assert!(!engine.is_running());
    }

    #[test]
    fn display_type_refcount() {
        let engine = CollectorEngine::with_client(reqwest::Client::new()).unwrap();
        engine.acquire_display_type("acmap_s").unwrap();
        engine.acquire_display_type("acmap_s").unwrap();
        engine.acquire_display_type("abrspmx_s").unwrap();
        assert_eq!(engine.display_types(), vec!["abrspmx_s", "acmap_s"]);
        engine.release_display_type("acmap_s");
        assert_eq!(engine.display_types(), vec!["abrspmx_s", "acmap_s"]);
        engine.release_display_type("acmap_s");
        assert_eq!(engine.display_types(), vec!["abrspmx_s"]);
        // 未確保の種別の release は無害
        engine.release_display_type("vcmap_s");
        assert!(engine.acquire_display_type("bogus_s").is_err());
    }

    #[test]
    fn bootstrap_shape() {
        let engine = CollectorEngine::with_client(reqwest::Client::new()).unwrap();
        let b = engine.bootstrap();
        assert_eq!(b.stations.len(), 1628 + 156);
        assert_eq!(b.stations[0].source, "kmoni");
        assert_eq!(b.stations[1628].source, "snet");
        assert_eq!(b.stations[1628].name, b.stations[1628].station_code);
        let json = b.to_json();
        assert!(json.get("serverTime").is_some());
        assert!(json["stations"][0].get("stationCode").is_some());
        assert!(json["credits"]["kmoni"].as_str().unwrap().contains("防災科学技術研究所"));
    }
}
