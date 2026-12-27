import { useContext, useLayoutEffect, useRef, useState } from "react";
import { ThemeContext } from "./theme";
import { Glass, PressableButton } from "./glass";
import { updateBannerPlacement } from "./swUpdate";

/**
 * フローティング（縦画面の下部シート／広い画面の左パネル）の実測矩形を
 * 追いかける。シートの高さアニメーション（0.4秒）やドラッグ中も
 * ResizeObserver で追従し、バナーがシートの中に入ったり隠れたり
 * しないようにする。要素が差し替わった場合に備え、表示中だけ
 * 500ms間隔でも確認する（バナーは稀にしか出ない）。
 */
function useFloatingPanelRect() {
  const [rect, setRect] = useState(null);
  const [viewportHeight, setViewportHeight] = useState(
    () => (typeof window !== "undefined" ? window.innerHeight : 0),
  );
  const observedRef = useRef(null);
  const observerRef = useRef(null);

  useLayoutEffect(() => {
    if (typeof document === "undefined") return undefined;
    let raf = 0;
    const measure = () => {
      const panel = document.querySelector("[data-floating-panel]");
      if (panel !== observedRef.current) {
        observerRef.current?.disconnect();
        observedRef.current = panel;
        if (panel && typeof ResizeObserver !== "undefined") {
          observerRef.current = new ResizeObserver(() => measure());
          observerRef.current.observe(panel);
        }
      }
      const nextHeight = window.innerHeight;
      setViewportHeight((prev) => (prev === nextHeight ? prev : nextHeight));
      if (!panel) {
        setRect((prev) => (prev === null ? prev : null));
        return;
      }
      const r = panel.getBoundingClientRect();
      setRect((prev) => (
        prev && Math.abs(prev.top - r.top) < 0.5 && Math.abs(prev.right - r.right) < 0.5
          ? prev
          : { top: r.top, right: r.right }
      ));
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    measure();
    const interval = setInterval(measure, 500);
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(interval);
      observerRef.current?.disconnect();
      observerRef.current = null;
      observedRef.current = null;
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
    };
  }, []);

  return { rect, viewportHeight };
}

/**
 * 新しいバージョンが待機しているときに出す更新バナー。
 * フローティング（シート／パネル）の中ではなく、その外に浮かせる:
 * 縦画面ではシート上端の10px上（シートが高すぎる時だけ画面上端）、
 * 広い画面では左パネルの右側（地図側）の右下。
 * 見た目の高さは42px（ボタン32px＋上下パディング5px×2）に抑え、
 * ボタンのタッチ判定は上下に6pxずつ透明に広げて44pxを確保する。
 * 「更新」で待機中SWへ切り替えを頼み、×はそのセッションだけ閉じる。
 */
export function UpdateBanner({ onApply, onDismiss, isWide = false, isStandalonePwa = false }) {
  const { tokens } = useContext(ThemeContext);
  const { rect: panelRect, viewportHeight } = useFloatingPanelRect();
  const placement = updateBannerPlacement({ isWide, panelRect, viewportHeight, isStandalonePwa });
  return (
    <div
      role="status"
      style={{
        position: "fixed",
        ...placement,
        zIndex: 45,
        display: "flex",
        pointerEvents: "none",
      }}
    >
      <Glass
        radius={21}
        style={{
          display: "flex",
          alignItems: "center",
          padding: "5px 5px 5px 12px",
          width: "fit-content",
          maxWidth: "100%",
          pointerEvents: "auto",
          animation: "appear 0.3s cubic-bezier(.25,1,.5,1)",
        }}
      >
        {/* Glassの子はコンテンツ層divに包まれるため、ここでflex行を作る。
            文言はflex:1+minWidth:0で縮小側に回し、ボタンに隠れないようにする */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, width: "100%", height: 32 }}>
        <span style={{
          flex: 1,
          minWidth: 0,
          fontSize: 13,
          fontWeight: 600,
          lineHeight: 1.2,
          color: tokens.text,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}>
          新しいバージョンがあります
        </span>
        <PressableButton
          type="button"
          onClick={onApply}
          style={{
            flexShrink: 0,
            height: 44,
            margin: "-6px 0",
            padding: 0,
            border: "none",
            background: "transparent",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
          }}
        >
          <span style={{
            display: "flex",
            alignItems: "center",
            height: 32,
            padding: "0 12px",
            borderRadius: 999,
            background: "#0A84FF",
            fontSize: 13,
            fontWeight: 700,
            lineHeight: 1,
            color: "#fff",
            whiteSpace: "nowrap",
          }}>
            更新
          </span>
        </PressableButton>
        <PressableButton
          type="button"
          aria-label="更新のお知らせを閉じる"
          onClick={onDismiss}
          style={{
            flexShrink: 0,
            width: 40,
            height: 44,
            margin: "-6px -6px -6px 0",
            padding: 0,
            border: "none",
            background: "transparent",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <span style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 32,
            height: 32,
            borderRadius: 999,
            background: `rgba(${tokens.ink},0.08)`,
            fontSize: 15,
            fontWeight: 600,
            lineHeight: 1,
            color: tokens.textSecondary,
          }}>
            ×
          </span>
        </PressableButton>
        </div>
      </Glass>
    </div>
  );
}
