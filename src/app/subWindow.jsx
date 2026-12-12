// サブウィンドウ(地震タブの別ウィンドウ表示、要件書§10.13)。
//
// 同一フロントエンドをクエリパラメータ mqWindow=sub で起動し、地震タブに
// 固定して表示する。表示形式は4つ:
// - normal:      通常サブウィンドウ(大きく表示)
// - float-always: フローティング常時表示(小さく浮かせて常時監視)
// - float-right:  フローティング画面右端(右端に寄せて表示。ドッキングではない)
// - float-event:  フローティングイベント時のみ(普段は隠し、EEW/検知カードだけ出す)
//
// ウィンドウの作成・サイズ・位置・最前面・枠は Rust 側
// (open_sub_window / set_sub_window_mode) が担う。データ取得は Rust の
// 共有エンジンから全ウィンドウへブロードキャストされるため、ウィンドウが
// 増えても配信元への取得回数は増えない。

import { useContext, useEffect } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ThemeContext } from "./theme";
import { Glass, PressableButton } from "./glass";
import { EewDetailFloatingCard } from "./eewUi";
import { ShakeEventCard } from "./mapOverlayUi";
import { isValidDisplayType, displayTypeChipLabel } from "./displayTypes";

export const SUB_WINDOW_MODES = [
  { id: "normal", label: "別ウィンドウで開く" },
  { id: "float-always", label: "フローティング（常時表示）" },
  { id: "float-right", label: "フローティング（画面右端）" },
  { id: "float-event", label: "フローティング（イベント時のみ）" },
];

const MODE_IDS = SUB_WINDOW_MODES.map((m) => m.id);

/** URLクエリからサブウィンドウ指定を読む。メインウィンドウでは null。 */
export function parseSubWindowParams(search = window.location.search) {
  const params = new URLSearchParams(search);
  if (params.get("mqWindow") !== "sub") return null;
  const mode = MODE_IDS.includes(params.get("mqMode")) ? params.get("mqMode") : "normal";
  const displayType = params.get("mqDisplayType");
  return {
    mode,
    displayType: isValidDisplayType(displayType) ? displayType : null,
  };
}

/** メインウィンドウからサブウィンドウを開く。失敗時は例外を投げる。 */
export async function openSubWindow(mode, displayType) {
  const title = `MeteoQuake - 地震（${displayTypeChipLabel(displayType)}）`;
  await invoke("open_sub_window", { mode, displayType, title });
}

/** サブウィンドウ自身の表示モードを切り替える (Rust側で窓の形を変える)。 */
export async function changeSubWindowMode(mode) {
  await invoke("set_sub_window_mode", { mode });
}

async function currentWindow() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

/**
 * サブウィンドウ上部の操作バー。枠なしフローティングでもドラッグ移動と
 * モード切替・閉じる操作ができるようにする。通常モード(枠あり)でも
 * モード切替のために出す。
 */
export function SubWindowHeader({ mode, onChangeMode }) {
  const { tokens } = useContext(ThemeContext);
  const floating = mode !== "normal";
  return (
    <div
      data-tauri-drag-region={floating ? true : undefined}
      style={{
        position: "fixed", top: 8, right: 8, zIndex: 90,
        display: "flex", alignItems: "center", gap: 4,
      }}
    >
      <Glass radius={999} style={{ display: "flex", alignItems: "center", gap: 2, padding: "3px 4px" }}>
        {SUB_WINDOW_MODES.map((m) => (
          <PressableButton
            key={m.id}
            type="button"
            title={m.label}
            onClick={() => { if (m.id !== mode) onChangeMode(m.id); }}
            style={{
              border: "none", cursor: "pointer", borderRadius: 999,
              padding: "3px 8px", fontSize: 10.5, fontWeight: 700, whiteSpace: "nowrap",
              background: m.id === mode ? `rgba(${tokens.ink},0.16)` : "transparent",
              color: m.id === mode ? tokens.text : tokens.textSecondary,
            }}
          >
            {m.id === "normal" ? "通常" : m.id === "float-always" ? "常時" : m.id === "float-right" ? "右端" : "イベント"}
          </PressableButton>
        ))}
        <PressableButton
          type="button"
          title="閉じる"
          onClick={() => { currentWindow().then((w) => w.close()).catch(() => {}); }}
          style={{
            border: "none", cursor: "pointer", borderRadius: 999,
            padding: "3px 8px", fontSize: 10.5, fontWeight: 700,
            background: "transparent", color: tokens.textSecondary,
          }}
        >
          ✕
        </PressableButton>
      </Glass>
    </div>
  );
}

/**
 * イベント時のみモードの表示。普段はウィンドウ自体を隠し、EEW発表中
 * または地震検知(確定)の間だけ、既存のEEWカード/検知カードを表示する。
 * 消える条件は既存カードと同じ (EEW/検知イベントが終われば消える)。
 */
export function EventCardWindow({ eews, shakeEvents, shakeEventCardsEnabled = true, mode, onChangeMode }) {
  const { tokens } = useContext(ThemeContext);
  const activeEews = (eews || []).filter((e) => !e.cancelled);
  const confirmedShakes = shakeEventCardsEnabled
    ? (shakeEvents || []).filter((e) => e.confirmed)
    : [];
  const active = activeEews.length > 0 || confirmedShakes.length > 0;

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    currentWindow()
      .then(async (w) => {
        if (cancelled) return;
        if (active) {
          await w.show();
          await w.setFocus().catch(() => {});
        } else {
          await w.hide();
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [active]);

  return (
    <div
      data-tauri-drag-region
      style={{
        height: "100%", overflowY: "auto", boxSizing: "border-box",
        padding: "40px 8px 8px", background: tokens.pageBg,
      }}
    >
      <SubWindowHeader mode={mode} onChangeMode={onChangeMode} />
      {activeEews.map((eew) => (
        <EewDetailFloatingCard key={eew.eventId} eew={eew} />
      ))}
      {confirmedShakes.map((e) => (
        <ShakeEventCard key={e.id} event={e} />
      ))}
    </div>
  );
}
