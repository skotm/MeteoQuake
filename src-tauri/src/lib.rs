//! MeteoQuake Windows版 (Tauri) バックエンド。
//!
//! フェーズ2: リアルタイム収集を mq-core (Collector の Rust 移植) で
//! 行い、フロントへは bootstrap コマンド + 差分フレームのイベントで渡す。
//!
//! フロント側の対応付け (Web版 useRealtimeStream と同じ形):
//! - `GET /v1/bootstrap` → コマンド `realtime_start` (bootstrap JSON を返す)
//! - `WS /v1/stream` の差分バイナリ → イベント `realtime-frame`
//!   (ペイロードは protocol 形式のバイナリそのもの)
//!
//! 起動診断: `%LOCALAPPDATA%\jp.skotm.meteoquake\diag.log` に
//! 起動マイルストーンと panic を追記する (白画面・突然終了の切り分け用。
//! 安定したら削除する)。

use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use mq_core::{CollectorEngine, EngineEvent};
use tauri::{Emitter, Manager};

struct RealtimeState {
    engine: Mutex<Option<CollectorEngine>>,
    /// エンジン生成前に指定された表示種別 (生成時に適用する)。
    pending_display_type: Mutex<Option<String>>,
}

/// 表示チャンネルのイベントペイロード。
#[derive(Clone, serde::Serialize)]
struct DisplayFramePayload {
    display_type: String,
    frame: Vec<u8>,
}

static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();

fn diag_write(msg: &str) {
    let Some(path) = LOG_PATH.get() else { return };
    let ts = mq_core::timeutil::iso_from_unix_ms(mq_core::timeutil::now_unix_ms());
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "[{ts}] {msg}");
    }
}

/// フロント側のマイルストーンを同じログへ書き込むためのコマンド。
#[tauri::command]
fn diag_log(message: String) {
    diag_write(&format!("[front] {message}"));
}

/// 収集を開始し、bootstrap スナップショット (TS `handleBootstrap` と
/// 同形の JSON) を返す。既に収集中の場合は現在値のスナップショットを
/// 返し、以降の差分フレームはそのスナップショット基準になる。
///
/// 必ず async コマンドにすること: mq-core の `CollectorEngine::start` は
/// 内部で `tokio::spawn` するため、Tokio ランタイムの文脈で呼ぶ必要がある。
/// 同期コマンドから呼ぶと "there is no reactor running" で panic し、
/// Tauri の IPC 境界を越えて unwind できないためプロセスごと落ちる
/// (2026-12-09 の実機クラッシュの原因)。
/// あわせて本体は catch_unwind で包み、万一の panic でもアプリを
/// 落とさずエラーとしてフロントへ返す。
#[tauri::command]
async fn realtime_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, RealtimeState>,
) -> Result<serde_json::Value, String> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        realtime_start_inner(app, state)
    }))
    .unwrap_or_else(|_| {
        diag_write("[rust] realtime_start panicked (caught)");
        Err("realtime_start panicked (see diag.log)".to_string())
    })
}

fn realtime_start_inner(
    app: tauri::AppHandle,
    state: tauri::State<'_, RealtimeState>,
) -> Result<serde_json::Value, String> {
    diag_write("[rust] realtime_start called");
    let mut guard = state.engine.lock().unwrap();
    if let Some(engine) = guard.as_mut() {
        diag_write("[rust] realtime_start: already running, returning snapshot");
        return Ok(engine.bootstrap_json());
    }

    let mut engine = CollectorEngine::new().map_err(|e| {
        diag_write(&format!("[rust] CollectorEngine::new failed: {e}"));
        e
    })?;
    engine.set_logger(|msg| diag_write(&format!("[core] {msg}")));
    if let Some(pending) = state.pending_display_type.lock().unwrap().take() {
        let _ = engine.set_display_type(&pending);
    }
    diag_write("[rust] engine created");
    if let Some(mut rx) = engine.start() {
        diag_write("[rust] engine started");
        let first = AtomicBool::new(true);
        // 差分フレームをフロントへ中継するタスク
        tauri::async_runtime::spawn(async move {
            while let Some(event) = rx.recv().await {
                match event {
                    EngineEvent::IntensityFrame(frame) => {
                        if first.swap(false, Ordering::Relaxed) {
                            diag_write("[rust] first frame relayed to front");
                        }
                        // ペイロードはバイナリ (Vec<u8>) のまま送る
                        let _ = app.emit("realtime-frame", frame);
                    }
                    EngineEvent::DisplayFrame { display_type, frame } => {
                        let _ = app.emit(
                            "display-frame",
                            DisplayFramePayload { display_type, frame },
                        );
                    }
                }
            }
            diag_write("[rust] frame relay task ended");
        });
    }
    let json = engine.bootstrap_json();
    diag_write("[rust] bootstrap json built");
    *guard = Some(engine);
    Ok(json)
}

/// 収集を停止する。
#[tauri::command]
fn realtime_stop(state: tauri::State<'_, RealtimeState>) -> Result<(), String> {
    diag_write("[rust] realtime_stop called");
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let mut guard = state.engine.lock().unwrap();
        if let Some(mut engine) = guard.take() {
            engine.stop();
        }
    }));
    if result.is_err() {
        diag_write("[rust] realtime_stop panicked (caught)");
    }
    Ok(())
}

/// 表示チャンネルの種別を切り替える (例: "acmap_s" / "abrspmx_s")。
/// エンジン未生成の場合は保留し、生成時に適用する。
#[tauri::command]
fn realtime_set_display_type(
    display_type: String,
    state: tauri::State<'_, RealtimeState>,
) -> Result<(), String> {
    diag_write(&format!("[rust] realtime_set_display_type: {display_type}"));
    if !mq_core::display::is_valid_display_type(&display_type) {
        return Err(format!("unknown display type: {display_type}"));
    }
    let guard = state.engine.lock().unwrap();
    match guard.as_ref() {
        Some(engine) => engine.set_display_type(&display_type),
        None => {
            *state.pending_display_type.lock().unwrap() = Some(display_type);
            Ok(())
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 診断ログの置き場所を先に確定し、panic をログへ残す
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let dir = PathBuf::from(local).join("jp.skotm.meteoquake");
        let _ = std::fs::create_dir_all(&dir);
        let _ = LOG_PATH.set(dir.join("diag.log"));
    }
    std::panic::set_hook(Box::new(|info| {
        diag_write(&format!("[panic] {info}"));
    }));
    diag_write("=== app start ===");

    tauri::Builder::default()
        .setup(|app| {
            app.manage(RealtimeState {
                engine: Mutex::new(None),
                pending_display_type: Mutex::new(None),
            });
            diag_write("[rust] setup done");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            realtime_start,
            realtime_stop,
            realtime_set_display_type,
            diag_log
        ])
        .run(tauri::generate_context!())
        .expect("error while running MeteoQuake");
}
