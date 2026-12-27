// ステータスバー周りの塗り色（theme-color）の決定。
//
// iOS 26以降、ホーム画面に追加したPWAでは、status-bar-style:
// black-translucent だとページがステータスバーの下まで描かれ、
// Liquid Glassのスクロールエッジぼかしが画面上部に重なって
// ぼやけて見えることがある。対策の核は index.html の
// status-bar-style: default（Webビューがステータスバーの下から
// 始まる）で、画面上端に帯などの要素は置かない。帯を置くと
// 陸地など海と違う色の上ではっきり見えてしまうため。
//
// ステータスバー周りの塗りは theme-color を使う。画面上端は
// 地図が占めるため、ページ背景色ではなく地図背景色（海の色、
// ユーザーの地図色上書き込み、テーマ連動）に合わせる。
export function themeColorForTokens(tokens) {
  if (!tokens) return null;
  return tokens.mapBg || tokens.pageBg || null;
}
