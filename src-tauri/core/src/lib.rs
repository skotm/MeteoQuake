//! mq-core: MeteoQuake リアルタイム収集コア。
//!
//! Cloudflare Workers 上の Collector (TypeScript) を Rust へ移植した
//! 純粋ロジッククレート。Tauri には依存しない。
//!
//! 正本対応:
//! - `loaders`  … kmoni-obspoints-loader.ts / pixels-loader.ts /
//!   shindo-colormap-loader.ts
//! - `color`    … kmoni-collector.ts / snet-collector.ts の rgbToIntensity
//! - `kmoni`    … kmoni-collector.ts
//! - `snet`     … snet-collector.ts
//! - `protocol` … protocol.ts
//! - `engine`   … durable-object.ts (RealtimeDO)

pub mod color;
pub mod display;
pub mod engine;
pub mod image;
pub mod kmoni;
pub mod loaders;
pub mod protocol;
pub mod snet;
pub mod timeutil;

pub use engine::{Bootstrap, CollectorEngine, EngineEvent, StationMeta};
pub use loaders::{ColorStop, KmoniObsPoint, SnetObsPointV2};

/// 取得系 HTTP の User-Agent。
/// river.go.jp の教訓 (ブラウザ相当 UA でないと 403) を踏まえ、
/// kmoni / msil の取得にもブラウザ相当の UA を付ける。
pub const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/// 収集用 HTTP クライアント (reqwest / rustls)。
pub fn build_http_client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder().user_agent(USER_AGENT).build()
}
