// 画面上端の帯（iOSスタンドアロンPWAのスクロールエッジぼかし対策）の判定と色。
//
// iOS 26以降、ホーム画面に追加したPWAでは、ステータスバーの下に
// Liquid Glassのスクロールエッジ効果（ぼかし）が描かれ、画面上部が
// ぼやけて見えることがある。status-bar-style: default でWebビューを
// ステータスバーの下から始め、上端に薄い帯を置いておくと、iOSは
// その帯の色をステータスバー周りの塗りに使うため、ぼかしが出ない。
//
// 帯の色は地図canvasの最上行をサンプリングすると地図操作のたびに
// 読み取りが走って重くなるため、テーマの地図背景色（海の色、ユーザー
// 上書き込み）を使う。画面上端はたいてい海かページ背景なので、
// 半透明にしておけば境目も目立たない。

export const TOP_EDGE_BAND_HEIGHT_PX = 11;
export const TOP_EDGE_BAND_OPACITY = 0.8;

// 帯を出すかどうか。ホーム画面PWA（standalone）のときだけ。
// ブラウザ表示とデスクトップアプリ（Tauri）では出さない。
// previewは見た目確認用（?mq-top-band-preview=1）。
export function shouldShowTopEdgeBand({ standalone = false, preview = false } = {}) {
  return standalone === true || preview === true;
}

// 帯の背景色。地図の海の色を優先し、無ければページ背景色。
export function topEdgeBandColor(tokens) {
  if (!tokens) return null;
  return tokens.mapBg || tokens.pageBg || null;
}

// ステータスバー周りの塗りに使う theme-color の値。
// アプリ側で選んだテーマ（手動上書き含む）に合わせるため、
// システムのライト/ダークではなく現在のページ背景色を使う。
export function themeColorForTokens(tokens) {
  if (!tokens) return null;
  return tokens.pageBg || tokens.mapBg || null;
}
