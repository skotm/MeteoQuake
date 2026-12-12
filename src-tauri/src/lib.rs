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

use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};

use mq_core::{CollectorEngine, EngineEvent};
use tauri::{Emitter, Manager};

struct RealtimeState {
    engine: Mutex<Option<CollectorEngine>>,
    /// 収集を必要としているウィンドウのラベル集合 (参照カウント)。
    /// メインを閉じてもサブウィンドウが残っていれば収集を止めない。
    subscribers: Mutex<HashSet<String>>,
    /// ウィンドウごとの現在の表示種別。
    window_display_types: Mutex<HashMap<String, String>>,
    /// エンジン生成前に指定された表示種別 (ラベルごと。生成時に適用する)。
    pending_display_types: Mutex<HashMap<String, String>>,
    /// サブウィンドウの連番 (ラベル sub-N 用)。
    sub_window_counter: AtomicU32,
}

/// サブウィンドウの同時オープン上限 (メモリ消費のため。要件書§10.13)。
const MAX_SUB_WINDOWS: usize = 4;

/// ウィンドウ1枚分の購読と表示種別を手放す。購読者がいなくなったら
/// エンジンを止める。realtime_stop とウィンドウ破棄の両方から呼ぶ。
fn release_window(state: &RealtimeState, label: &str) {
    let display_type = state.window_display_types.lock().unwrap().remove(label);
    state.pending_display_types.lock().unwrap().remove(label);
    let empty = {
        let mut subs = state.subscribers.lock().unwrap();
        subs.remove(label);
        subs.is_empty()
    };
    let mut guard = state.engine.lock().unwrap();
    if let Some(engine) = guard.as_ref() {
        if let Some(dt) = &display_type {
            engine.release_display_type(dt);
        }
    }
    if empty {
        if let Some(mut engine) = guard.take() {
            diag_write("[rust] last subscriber gone, stopping engine");
            engine.stop();
        }
    }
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
    window: tauri::Window,
    state: tauri::State<'_, RealtimeState>,
) -> Result<serde_json::Value, String> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        realtime_start_inner(app, window, state)
    }))
    .unwrap_or_else(|_| {
        diag_write("[rust] realtime_start panicked (caught)");
        Err("realtime_start panicked (see diag.log)".to_string())
    })
}

fn realtime_start_inner(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, RealtimeState>,
) -> Result<serde_json::Value, String> {
    diag_write(&format!("[rust] realtime_start called from {}", window.label()));
    state
        .subscribers
        .lock()
        .unwrap()
        .insert(window.label().to_string());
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
    // エンジン生成前に各ウィンドウが指定していた表示種別をまとめて確保する
    let pending: Vec<String> = state
        .pending_display_types
        .lock()
        .unwrap()
        .drain()
        .map(|(_, dt)| dt)
        .collect();
    for dt in pending {
        let _ = engine.acquire_display_type(&dt);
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

/// このウィンドウの収集購読を止める。他のウィンドウが購読中なら
/// エンジンは止まらない (サブウィンドウ対応の参照カウント)。
#[tauri::command]
fn realtime_stop(
    window: tauri::Window,
    state: tauri::State<'_, RealtimeState>,
) -> Result<(), String> {
    diag_write(&format!("[rust] realtime_stop called from {}", window.label()));
    let label = window.label().to_string();
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        release_window(&state, &label);
    }));
    if result.is_err() {
        diag_write("[rust] realtime_stop panicked (caught)");
    }
    Ok(())
}

/// このウィンドウの表示チャンネルの種別を切り替える
/// (例: "acmap_s" / "abrspmx_s")。ウィンドウごとに独立で、エンジン側は
/// 種別ごとの参照カウントで取得を束ねる。エンジン未生成の場合は保留し、
/// 生成時に適用する。
#[tauri::command]
fn realtime_set_display_type(
    window: tauri::Window,
    display_type: String,
    state: tauri::State<'_, RealtimeState>,
) -> Result<(), String> {
    let label = window.label().to_string();
    diag_write(&format!(
        "[rust] realtime_set_display_type from {label}: {display_type}"
    ));
    if !mq_core::display::is_valid_display_type(&display_type) {
        return Err(format!("unknown display type: {display_type}"));
    }
    let old = state
        .window_display_types
        .lock()
        .unwrap()
        .insert(label.clone(), display_type.clone());
    if old.as_deref() == Some(display_type.as_str()) {
        return Ok(());
    }
    let guard = state.engine.lock().unwrap();
    match guard.as_ref() {
        Some(engine) => {
            engine.acquire_display_type(&display_type)?;
            if let Some(old) = old {
                engine.release_display_type(&old);
            }
            Ok(())
        }
        None => {
            state
                .pending_display_types
                .lock()
                .unwrap()
                .insert(label, display_type);
            Ok(())
        }
    }
}

/// サブウィンドウの表示モードごとのウィンドウ設定。
/// (幅, 高さ, 常に手前, 枠あり, 初期表示)
fn sub_window_config(mode: &str) -> Option<(f64, f64, bool, bool, bool)> {
    match mode {
        // 通常サブウィンドウ: 地震タブを大きく表示
        "normal" => Some((1100.0, 760.0, false, true, true)),
        // フローティング常時表示: 小さく浮かせて常時監視
        "float-always" => Some((560.0, 420.0, true, false, true)),
        // フローティング画面右端: 右端に寄せて表示 (ドッキングではない)
        "float-right" => Some((560.0, 640.0, true, false, true)),
        // フローティングイベント時のみ: 最初はプレビュー説明を表示し、
        // フロント側が数秒後に隠す (不可視で開くと閉じる手段が無くなるため)
        "float-event" => Some((440.0, 320.0, true, false, true)),
        _ => None,
    }
}

/// モードに応じた初期位置 (論理ピクセル)。None は中央/既定位置。
fn sub_window_position(
    app: &tauri::AppHandle,
    mode: &str,
    width: f64,
    height: f64,
) -> Option<(f64, f64)> {
    let monitor = app.primary_monitor().ok().flatten()?;
    let scale = monitor.scale_factor();
    let mw = monitor.size().width as f64 / scale;
    let mh = monitor.size().height as f64 / scale;
    // マルチモニタではプライマリの原点が (0,0) とは限らない
    let ox = monitor.position().x as f64 / scale;
    let oy = monitor.position().y as f64 / scale;
    match mode {
        "float-right" => Some((ox + mw - width - 12.0, oy + ((mh - height) / 2.0).max(12.0))),
        "float-event" => Some((ox + mw - width - 16.0, oy + 16.0)),
        "float-always" => Some((ox + mw - width - 16.0, oy + (mh - height - 56.0).max(12.0))),
        _ => None,
    }
}

/// 地震タブのサブウィンドウを開く (要件書§10.13)。
/// フロントは同一バンドルを単体表示モード (クエリ mqWindow=sub) で起動する。
///
/// 必ず async コマンドにすること: Tauri 公式ドキュメントの既知問題で、
/// Windows では同期コマンドからウィンドウを生成するとデッドロックする。
#[tauri::command]
async fn open_sub_window(
    app: tauri::AppHandle,
    state: tauri::State<'_, RealtimeState>,
    mode: String,
    display_type: String,
    title: String,
) -> Result<String, String> {
    let (width, height, always_on_top, decorations, visible) =
        sub_window_config(&mode).ok_or_else(|| format!("unknown sub window mode: {mode}"))?;
    let open_count = app
        .webview_windows()
        .keys()
        .filter(|label| label.starts_with("sub-"))
        .count();
    if open_count >= MAX_SUB_WINDOWS {
        return Err(format!(
            "サブウィンドウは同時に{MAX_SUB_WINDOWS}枚までです"
        ));
    }
    let n = state.sub_window_counter.fetch_add(1, Ordering::Relaxed) + 1;
    let label = format!("sub-{n}");
    let url = format!(
        "index.html?mqWindow=sub&mqMode={mode}&mqDisplayType={display_type}"
    );
    let mut builder = tauri::WebviewWindowBuilder::new(
        &app,
        &label,
        tauri::WebviewUrl::App(url.into()),
    )
    .title(title)
    .inner_size(width, height)
    .min_inner_size(360.0, 280.0)
    .always_on_top(always_on_top)
    .decorations(decorations)
    .visible(visible)
    // メインウィンドウ (tauri.conf.json) と同じ WebView2 引数を指定する。
    // 既存の WebView2 環境とオプションが食い違うと、Windows では
    // ERROR_INVALID_STATE (0x8007139F) で webview 生成に失敗する。
    .additional_browser_args(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
         --autoplay-policy=no-user-gesture-required \
         --ignore-gpu-blocklist --enable-gpu-rasterization",
    );
    if let Some((x, y)) = sub_window_position(&app, &mode, width, height) {
        builder = builder.position(x, y);
    }
    builder.build().map_err(|e| format!("open_sub_window: {e}"))?;
    diag_write(&format!("[rust] sub window opened: {label} mode={mode}"));
    Ok(label)
}

/// サブウィンドウの表示モードを切り替える (サイズ・位置・最前面・枠)。
#[tauri::command]
fn set_sub_window_mode(
    app: tauri::AppHandle,
    window: tauri::Window,
    mode: String,
) -> Result<(), String> {
    let (width, height, always_on_top, decorations, visible) =
        sub_window_config(&mode).ok_or_else(|| format!("unknown sub window mode: {mode}"))?;
    window
        .set_size(tauri::LogicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    if let Some((x, y)) = sub_window_position(&app, &mode, width, height) {
        window
            .set_position(tauri::LogicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
    }
    window
        .set_always_on_top(always_on_top)
        .map_err(|e| e.to_string())?;
    window
        .set_decorations(decorations)
        .map_err(|e| e.to_string())?;
    if visible {
        window.show().map_err(|e| e.to_string())?;
        let _ = window.set_focus();
    } else {
        window.hide().map_err(|e| e.to_string())?;
    }
    diag_write(&format!(
        "[rust] sub window mode changed: {} -> {mode}",
        window.label()
    ));
    Ok(())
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
                subscribers: Mutex::new(HashSet::new()),
                window_display_types: Mutex::new(HashMap::new()),
                pending_display_types: Mutex::new(HashMap::new()),
                sub_window_counter: AtomicU32::new(0),
            });
            diag_write("[rust] setup done");
            Ok(())
        })
        .on_window_event(|window, event| {
            // ウィンドウが閉じられたら購読と表示種別を確実に手放す
            // (フロントの teardown が走らない場合の保険)。
            if let tauri::WindowEvent::Destroyed = event {
                let label = window.label().to_string();
                if let Some(state) = window.app_handle().try_state::<RealtimeState>() {
                    release_window(&state, &label);
                }
                diag_write(&format!("[rust] window destroyed: {label}"));
            }
        })
        .invoke_handler(tauri::generate_handler![
            realtime_start,
            realtime_stop,
            realtime_set_display_type,
            open_sub_window,
            set_sub_window_mode,
            diag_log
        ])
        .run(tauri::generate_context!())
        .expect("error while running MeteoQuake");
}
