//! MeteoQuake Windows版 (Tauri) バックエンド。
//!
//! フェーズ2: リアルタイム収集を mq-core (Collector の Rust 移植) で
//! 行い、フロントへは bootstrap コマンド + 差分フレームのイベントで渡す。
//!
//! フロント側の対応付け (Web版 useRealtimeStream と同じ形):
//! - `GET /v1/bootstrap` → コマンド `realtime_start` (bootstrap JSON を返す)
//! - `WS /v1/stream` の差分バイナリ → イベント `realtime-frame`
//!   (ペイロードは protocol 形式のバイナリそのもの)

use std::sync::Mutex;

use mq_core::CollectorEngine;
use tauri::{Emitter, Manager};

struct RealtimeState {
    engine: Mutex<Option<CollectorEngine>>,
}

/// 収集を開始し、bootstrap スナップショット (TS `handleBootstrap` と
/// 同形の JSON) を返す。既に収集中の場合は現在値のスナップショットを
/// 返し、以降の差分フレームはそのスナップショット基準になる。
#[tauri::command]
fn realtime_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, RealtimeState>,
) -> Result<serde_json::Value, String> {
    let mut guard = state.engine.lock().unwrap();
    if let Some(engine) = guard.as_mut() {
        return Ok(engine.bootstrap_json());
    }

    let mut engine = CollectorEngine::new()?;
    if let Some(mut rx) = engine.start() {
        // 差分フレームをフロントへ中継するタスク
        tauri::async_runtime::spawn(async move {
            while let Some(frame) = rx.recv().await {
                // ペイロードはバイナリ (Vec<u8>) のまま送る
                let _ = app.emit("realtime-frame", frame);
            }
        });
    }
    let json = engine.bootstrap_json();
    *guard = Some(engine);
    Ok(json)
}

/// 収集を停止する。
#[tauri::command]
fn realtime_stop(state: tauri::State<'_, RealtimeState>) -> Result<(), String> {
    let mut guard = state.engine.lock().unwrap();
    if let Some(mut engine) = guard.take() {
        engine.stop();
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(RealtimeState { engine: Mutex::new(None) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![realtime_start, realtime_stop])
        .run(tauri::generate_context!())
        .expect("error while running MeteoQuake");
}
