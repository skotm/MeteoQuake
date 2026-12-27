import { TOP_EDGE_BAND_HEIGHT_PX, TOP_EDGE_BAND_OPACITY, topEdgeBandColor } from "./topEdge";

// 画面上端の薄い帯。iOSスタンドアロンPWAでスクロールエッジのぼかしが
// 出ないよう、iOSがステータスバー周りの塗り色を拾うための要素。
// タップは遮らない。同意ゲート（zIndex 100000）より下に置く。
export function TopEdgeBand({ tokens }) {
  const color = topEdgeBandColor(tokens);
  if (!color) return null;
  return (
    <div
      aria-hidden="true"
      data-top-edge-band="1"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        height: TOP_EDGE_BAND_HEIGHT_PX,
        backgroundColor: color,
        opacity: TOP_EDGE_BAND_OPACITY,
        pointerEvents: "none",
        zIndex: 90000,
        transition: "background-color 0.2s linear",
      }}
    />
  );
}
