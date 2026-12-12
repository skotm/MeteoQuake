// サブウィンドウ(地震タブの別ウィンドウ表示、要件書§10.13)。
//
// 同一フロントエンドをクエリパラメータ mqWindow=sub で起動し、地震タブに
// 固定して表示する。通常時はフローティング(ドック)を出さず地図のみ。
// EEW発表時・地震検知時のみ、カードをフローティングの一部として表示する。
//
// ウィンドウの作成は Rust 側 (open_sub_window) が担う。データ取得は Rust の
// 共有エンジンから全ウィンドウへブロードキャストされるため、ウィンドウが
// 増えても配信元への取得回数は増えない。

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Glass } from "./glass";
import { EewDetailFloatingCard } from "./eewUi";
import { ShakeEventCard } from "./mapOverlayUi";
import { isValidDisplayType, displayTypeChipLabel } from "./displayTypes";

/** URLクエリからサブウィンドウ指定を読む。メインウィンドウでは null。 */
export function parseSubWindowParams(search = window.location.search) {
  const params = new URLSearchParams(search);
  if (params.get("mqWindow") !== "sub") return null;
  const displayType = params.get("mqDisplayType");
  return {
    displayType: isValidDisplayType(displayType) ? displayType : null,
  };
}

/** メインウィンドウからサブウィンドウを開く。失敗時は例外を投げる。 */
export async function openSubWindow(displayType) {
  const title = `MeteoQuake - 地震（${displayTypeChipLabel(displayType)}）`;
  await invoke("open_sub_window", { mode: "normal", displayType, title });
}

/**
 * サブウィンドウのイベントカード。EEW発表中または地震検知(確定)の間だけ、
 * 既存のEEWカード/検知カードをフローティングとして地図の上に表示する。
 * 消える条件は既存カードと同じ (EEW/検知イベントが終われば消える)。
 */
export function SubWindowEventCards({ eews, shakeEvents, shakeEventCardsEnabled = true }) {
  const activeEews = (eews || []).filter((e) => !e.cancelled);
  const confirmedShakes = shakeEventCardsEnabled
    ? (shakeEvents || []).filter((e) => e.confirmed)
    : [];
  if (activeEews.length === 0 && confirmedShakes.length === 0) return null;
  return (
    <div
      style={{
        position: "fixed", left: 12, bottom: 12, zIndex: 45,
        width: "min(420px, calc(100vw - 24px))",
        display: "flex", flexDirection: "column",
      }}
    >
      {activeEews.map((eew) => (
        <EewDetailFloatingCard key={eew.eventId} eew={eew} />
      ))}
      {confirmedShakes.map((e) => (
        <ShakeEventCard key={e.id} event={e} />
      ))}
    </div>
  );
}

/**
 * 検知・検知テストの共有 (メイン → サブ)。
 * 検知・推定はメインウィンドウで1回だけ実行し、結果と検知テストの
 * 波形定義を Tauri イベントで全サブウィンドウへ配信する。サブ側は
 * 自前の検知を止めて、受け取った結果をそのまま表示する。
 */
export const SHARED_DETECTION_EVENT = "mq-shared-detection";

// Infinity は JSON で null になってしまうため文字列に逃がす
function encodeValue(v) {
  if (v === Infinity) return "__mq_inf";
  if (v === -Infinity) return "__mq_-inf";
  if (Array.isArray(v)) return v.map(encodeValue);
  if (v && typeof v === "object") {
    if (v instanceof Map) return { __mq_map: [...v.entries()].map(([k, val]) => [k, encodeValue(val)]) };
    if (v instanceof Set) return { __mq_set: [...v].map(encodeValue) };
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = encodeValue(val);
    return out;
  }
  return v;
}
function decodeValue(v) {
  if (v === "__mq_inf") return Infinity;
  if (v === "__mq_-inf") return -Infinity;
  if (Array.isArray(v)) return v.map(decodeValue);
  if (v && typeof v === "object") {
    if (v.__mq_map) return new Map(v.__mq_map.map(([k, val]) => [k, decodeValue(val)]));
    if (v.__mq_set) return new Set(v.__mq_set.map(decodeValue));
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = decodeValue(val);
    return out;
  }
  return v;
}

export function serializeSharedDetection({ shakeEvents, epicenterEstimates, shakeTests, testEews, simInfoCards }) {
  return encodeValue({
    shakeEvents,
    epicenterEstimates,
    shakeTests: (shakeTests || []).map((t) => ({
      id: t.id, startedAt: t.startedAt, form: t.form, eewLinked: t.eewLinked,
      perStation: t.perStation,
    })),
    testEews,
    simInfoCards,
  });
}

export function deserializeSharedDetection(payload) {
  return decodeValue(payload);
}

export async function emitSharedDetection(payload) {
  const { emit } = await import("@tauri-apps/api/event");
  await emit(SHARED_DETECTION_EVENT, payload);
}

export async function listenSharedDetection(handler) {
  const { listen } = await import("@tauri-apps/api/event");
  return listen(SHARED_DETECTION_EVENT, (event) => handler(event.payload));
}


/** サブウィンドウの時刻表示 (初期値オン、左クリックメニューで切替)。 */
export function SubWindowClock({ dataTimeMs }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  const fmt = (ms) => new Date(ms).toLocaleTimeString("ja-JP", { hour12: false });
  return (
    <div style={{ position: "fixed", top: 12, left: 12, zIndex: 45, pointerEvents: "none" }}>
      <Glass radius={14} style={{ padding: "8px 14px" }}>
        <div style={{ fontSize: 22, fontWeight: 800, fontVariantNumeric: "tabular-nums", lineHeight: 1.1 }}>
          {fmt(now)}
        </div>
        {dataTimeMs != null && (
          <div style={{ fontSize: 11, opacity: 0.65, fontVariantNumeric: "tabular-nums" }}>
            データ {fmt(dataTimeMs)}
          </div>
        )}
      </Glass>
    </div>
  );
}
