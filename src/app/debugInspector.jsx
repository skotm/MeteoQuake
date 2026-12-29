import { useEffect, useMemo, useRef, useState } from "react";
import {
  appendDebugLog,
  compareWithFinalQuake,
  computeDebugCandidates,
  computeDebugResiduals,
  diffDebugEventLog,
  pickSelectedDebugEvent,
  selectDebugLineDetections,
  summarizeDebugEvent,
} from "./debugInspectorModel";
import { explainMergeDecision, pAndSTravelSec } from "../engines/shakeDetection";
import { findEpicenterNameByPoint } from "./geo";
import { loadEpicenterNamesData } from "./mapDataLoaders";

const pTravelSec = (epiKm, depthKm) => pAndSTravelSec(epiKm, depthKm)[0];

/* ─────────────────────────────────────────────────────
   検知・統合・震源推定デバッグ表示（実験的機能）
   - パネルはフローティング（BottomDock）内に置く。通常は最小表示
     （選択中イベントの要約＋直近ログ1行）で、タップで詳細へ展開する。
   - 地図側は選択中イベントの線だけを重ねる（DebugLinesOverlay）。
   - 検知・推定の再計算はしない。App側が既に持っている
     shakeEvents / epicenterEstimates を読むだけ。
   - 数値の更新は最大4回/秒に間引く。線は選択中イベントのみ・上限120本。
   - EEW表示中はパネルを1行に畳み、警報情報を隠さない。
   ───────────────────────────────────────────────────── */

function fmt(value, digits = 1, suffix = "") {
  return value == null || !Number.isFinite(value) ? "—" : `${value.toFixed(digits)}${suffix}`;
}

function clockLabel(ms) {
  if (ms == null || !Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// 最大4回/秒の間引きスナップショットと、イベント増減の時系列ログ。
function useDebugSnapshot(events, estimates, withLog) {
  const [snapshot, setSnapshot] = useState({ events: [], estimates: new Map() });
  const [log, setLog] = useState([]);
  const latestRef = useRef({ events, estimates });
  latestRef.current = { events, estimates };
  const prevIdsRef = useRef([]);
  useEffect(() => {
    const take = () => {
      const { events: evs, estimates: ests } = latestRef.current;
      if (withLog) {
        const { entries, nextIds } = diffDebugEventLog(prevIdsRef.current, evs, Date.now());
        prevIdsRef.current = nextIds;
        if (entries.length > 0) setLog(prev => appendDebugLog(prev, entries));
      }
      setSnapshot({ events: evs ?? [], estimates: ests ?? new Map() });
    };
    take();
    const timer = setInterval(take, 250);
    return () => clearInterval(timer);
  }, [withLog]);
  return { snapshot, log };
}

// 地図側の線と候補点。SVGで重ねると地図移動に1フレーム遅れてズレるため、
// MapLibreのGeoJSONレイヤーとして描き、移動には地図側で追従させる。
// 震源マーカー自体は通常表示（円＋十字）が担うので、ここでは描かない。
export function DebugLinesOverlay({ events, estimates, map, selectedId }) {
  const { snapshot } = useDebugSnapshot(events, estimates, false);
  const selected = pickSelectedDebugEvent(snapshot.events, selectedId);
  const est = selected ? snapshot.estimates.get(selected.id) : null;
  const candidates = useMemo(
    () => computeDebugCandidates(selected, est, pTravelSec),
    [selected, est],
  );

  useEffect(() => {
    if (!map || typeof map.addSource !== "function") return undefined;
    const ensure = () => {
      try {
        if (!map.getSource("debug-lines")) {
          map.addSource("debug-lines", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
          // 明るい地図でも暗い地図でも見えるよう、暗い下地＋白い線の二重描き
          // 推定マーカーとラベルの下に敷く（線がマーカーを隠さないように）
          const beforeId = map.getLayer("epicenter-estimates-layer") ? "epicenter-estimates-layer" : undefined;
          map.addLayer({
            id: "debug-lines-under", type: "line", source: "debug-lines",
            filter: ["==", ["get", "kind"], "line"],
            paint: { "line-color": "#000000", "line-opacity": 0.38, "line-width": 2.2 },
          }, beforeId);
          map.addLayer({
            id: "debug-lines-main", type: "line", source: "debug-lines",
            filter: ["==", ["get", "kind"], "line"],
            paint: { "line-color": "#ffffff", "line-opacity": 0.75, "line-width": 1.1 },
          }, beforeId);
          // 使用観測点のふちを重みで色分けする(青=小さい、黄=中、赤=大きい)。
          map.addLayer({
            id: "debug-weights", type: "circle", source: "debug-lines",
            filter: ["==", ["get", "kind"], "weight"],
            paint: {
              "circle-radius": 7, "circle-color": "rgba(0,0,0,0)",
              "circle-stroke-color": [
                "interpolate", ["linear"], ["get", "weight"],
                0, "#3B82F6", 0.25, "#22C55E", 0.6, "#FACC15", 1, "#EF4444",
              ],
              "circle-stroke-width": 2,
            },
          }, beforeId);
          map.addLayer({
            id: "debug-candidates", type: "circle", source: "debug-lines",
            filter: ["==", ["get", "kind"], "candidate"],
            paint: {
              "circle-radius": 3, "circle-color": "#ffffff",
              "circle-opacity": ["get", "opacity"],
              "circle-stroke-color": "#000000", "circle-stroke-opacity": 0.4, "circle-stroke-width": 0.8,
            },
          }, beforeId);
        }
      } catch { /* スタイル未読込時は次のtickで再試行する */ }
    };
    ensure();
    const timer = setInterval(ensure, 1000);
    return () => {
      clearInterval(timer);
      try {
        for (const id of ["debug-candidates", "debug-weights", "debug-lines-main", "debug-lines-under"]) {
          if (map.getLayer(id)) map.removeLayer(id);
        }
        if (map.getSource("debug-lines")) map.removeSource("debug-lines");
      } catch { /* 地図が既に破棄されている場合は何もしない */ }
    };
  }, [map]);

  useEffect(() => {
    if (!map || typeof map.getSource !== "function") return;
    const source = map.getSource("debug-lines");
    if (!source || typeof source.setData !== "function") return;
    const features = [];
    const withEst = snapshot.events.filter(ev => {
      const e = snapshot.estimates.get(ev.id);
      return e && e.lat != null;
    });
    const perEventCap = Math.max(10, Math.floor(120 / Math.max(1, withEst.length)));
    for (const ev of withEst) {
      const e = snapshot.estimates.get(ev.id);
      // 線は実際に推定に使った観測点だけに引く(使っていない検知点には引かない)。
      const usedIds = e?.estimationDetectionIds ? new Set(e.estimationDetectionIds) : null;
      const lineDetections = usedIds ? (ev.detections || []).filter(d => usedIds.has(d.id)) : ev.detections;
      for (const d of selectDebugLineDetections(lineDetections, perEventCap)) {
        features.push({
          type: "Feature",
          geometry: { type: "LineString", coordinates: [[e.lon, e.lat], [d.lon, d.lat]] },
          properties: { kind: "line" },
        });
        const w = e.estimationDetectionWeights?.[d.id];
        if (w != null) {
          features.push({
            type: "Feature",
            geometry: { type: "Point", coordinates: [d.lon, d.lat] },
            properties: { kind: "weight", weight: Math.max(0, Math.min(1, w)) },
          });
        }
      }
    }
    if (selected && est && est.lat != null) {
      candidates.forEach((c, i) => {
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [c.lon, c.lat] },
          properties: { kind: "candidate", opacity: Math.max(0.2, 0.9 - i * 0.07) },
        });
      });
    }
    try { source.setData({ type: "FeatureCollection", features }); } catch { /* noop */ }
  }, [map, snapshot, selected, est, candidates]);

  return null;
}


// フローティングが閉じている時、地図左端に項目と数値だけを一行ずつ出す。
export function DebugEdgeList({ events, estimates, selectedId, onSelect = () => {}, tokens, replayPlayer = null, left = 14, top = null, compact = false }) {
  const { snapshot } = useDebugSnapshot(events, estimates, false);
  const selected = pickSelectedDebugEvent(snapshot.events, selectedId);
  const summary = selected ? summarizeDebugEvent(selected, snapshot.estimates.get(selected.id)) : null;
  const est = summary?.estimate ?? null;
  const ink = tokens?.ink ?? "255,255,255";
  const text = tokens?.text ?? "#ffffff";
  const dim = tokens?.textSecondary ?? `rgba(${ink},0.62)`;
  const [epicenterNames, setEpicenterNames] = useState(null);
  useEffect(() => {
    let alive = true;
    loadEpicenterNamesData().then(d => { if (alive) setEpicenterNames(d); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!summary) return null;
  const placeName = epicenterNames && est?.lat != null
    ? findEpicenterNameByPoint(epicenterNames, est.lat, est.lon) : null;
  const lastDetectedAt = selected?.detections?.length
    ? Math.max(...selected.detections.map(d => d.detectedAt ?? 0)) : null;
  const elapsedSec = est?.originTime != null
    ? Math.max(0, ((replayPlayer?.loaded ? (lastDetectedAt ?? est.originTime) : Date.now()) - est.originTime) / 1000)
    : null;
  const confColor = est?.confidence == null ? text
    : est.confidence >= 0.7 ? (ink === "255,255,255" ? "#30D158" : "#248A3D")
    : est.confidence >= 0.4 ? (ink === "255,255,255" ? "#FF9F0A" : "#B25E00")
    : (ink === "255,255,255" ? "#FF453A" : "#D70015");
  const rows = [
    [placeName ?? `イベント${summary.id}`, ""],
    ["M", est?.magnitude != null ? est.magnitude.toFixed(1) : "—"],
    ["深さ", fmt(est?.depthKm, 0, "km")],
    ["信頼度", fmt(est?.confidence, 2)],
    ["点数", `${summary.pointCount}点`],
    ["発生", elapsedSec != null ? `+${elapsedSec.toFixed(0)}秒` : "—"],
    ["RMS", est?.timeRmsMs != null ? `${(est.timeRmsMs / 1000).toFixed(2)}秒` : "—"],
    ["一意性", est ? (est.uniquenessConfirmed ? "確定" : "未確定") : "—"],
    ["収束", est ? (est.confirmed ? "済" : "前") : "—"],
    ["位置", est?.lat != null ? `${est.lat.toFixed(2)}, ${est.lon.toFixed(2)}` : "—"],
    ["使用", est?.estimationPointCount != null ? `${est.estimationPointCount} / ${summary.pointCount}点` : "—"],
    ["誤差", est?.errorLevel == null ? "—" : Math.abs(est.errorLevel) >= 10000 ? est.errorLevel.toExponential(1) : est.errorLevel.toFixed(2)],
    ["方位角", fmt(est?.azimuthalGapDeg, 0, "°")],
    ["安定", est?.stableForMs != null ? `${(est.stableForMs / 1000).toFixed(1)}秒` : "—"],
    ["パス", est ? (est.globalPass ? "全体" : est.widePass ? "広域" : "通常") : "—"],
    ["深さ上限", est?.depthLimitKm != null ? `${est.depthLimitKm}km` : "なし"],
    ["M端", est?.magnitudeBound === "high" ? "上限" : est?.magnitudeBound === "low" ? "下限" : "なし"],
    ["最大震度", fmt(summary.peakIntensity, 1)],
    ["他", `${Math.max(0, snapshot.events.length - 1)}件`],
  ];
  return (
    <div style={{
      position: "fixed", left, top: top ?? "calc(env(safe-area-inset-top, 0px) + 64px)",
      zIndex: 40, pointerEvents: "none", textAlign: "left",
      fontVariantNumeric: "tabular-nums",
      textShadow: ink === "255,255,255" ? "0 1px 3px rgba(0,0,0,0.55)" : "0 1px 3px rgba(255,255,255,0.75)",
      ...(compact ? { display: "grid", gridTemplateColumns: "auto auto", columnGap: 18, alignContent: "start" } : {}),
    }}>
      {rows.map(([label, value], i) => (
        <div key={label} style={{ fontSize: compact ? (i === 0 ? 13 : 11) : (i === 0 ? 15 : 13), lineHeight: compact ? 1.4 : 1.35, color: dim }}>
          {i === 0
            ? <b style={{ color: text, fontWeight: 800 }}>{label}</b>
            : <>{label} <b style={{ color: label === "信頼度" ? confColor : text, fontSize: compact ? 12.5 : 15, fontWeight: 700 }}>{value}</b></>}
        </div>
      ))}
      {snapshot.events.length > 1 && (() => {
        const ordered = [...snapshot.events].sort((a, b) => (b.pointCount ?? 0) - (a.pointCount ?? 0));
        const idx = Math.max(0, ordered.findIndex(e => e.id === selected.id));
        const move = (d) => onSelect(ordered[(idx + d + ordered.length) % ordered.length].id);
        const btn = { pointerEvents: "auto", background: "none", border: "none", padding: "6px 10px", fontSize: 20, fontWeight: 700, color: text, cursor: "pointer", textShadow: "inherit" };
        return (
          <div style={{ display: "flex", alignItems: "center", gap: 2, marginTop: 2 }}>
            <button type="button" aria-label="前のイベント" style={btn} onClick={() => move(-1)}>‹</button>
            <span style={{ fontSize: 13, fontWeight: 700, color: text }}>{idx + 1} / {ordered.length}</span>
            <button type="button" aria-label="次のイベント" style={btn} onClick={() => move(1)}>›</button>
          </div>
        );
      })()}
    </div>
  );
}

export default function DebugPanel({ events, estimates, modeLabel, eewActive, selectedId, onSelect, tokens, replayPlayer = null, quakes = [] }) {
  const [expanded, setExpanded] = useState(false);
  const { snapshot, log } = useDebugSnapshot(events, estimates, true);
  const ink = tokens?.ink ?? "255,255,255";
  const text = tokens?.text ?? "#ffffff";
  const dim = tokens?.textSecondary ?? `rgba(${ink},0.62)`;
  const faint = tokens?.textTertiary ?? `rgba(${ink},0.45)`;
  const divider = tokens?.divider ?? `rgba(${ink},0.1)`;
  const border = `1px solid ${tokens?.cardBorder ?? `rgba(${ink},0.16)`}`;

  const selected = pickSelectedDebugEvent(snapshot.events, selectedId);
  const summary = selected ? summarizeDebugEvent(selected, snapshot.estimates.get(selected.id)) : null;
  const est = summary?.estimate ?? null;
  const lastLog = log.length > 0 ? log[log.length - 1] : null;
  const otherCount = Math.max(0, snapshot.events.length - 1);
  const [epicenterNames, setEpicenterNames] = useState(null);
  useEffect(() => {
    let alive = true;
    loadEpicenterNamesData().then(d => { if (alive) setEpicenterNames(d); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const placeName = epicenterNames && est?.lat != null
    ? findEpicenterNameByPoint(epicenterNames, est.lat, est.lon) : null;
  const lastDetectedAt = selected?.detections?.length
    ? Math.max(...selected.detections.map(d => d.detectedAt ?? 0)) : null;
  const confColor = est?.confidence == null ? text
    : est.confidence >= 0.7 ? (ink === "255,255,255" ? "#30D158" : "#248A3D")
    : est.confidence >= 0.4 ? (ink === "255,255,255" ? "#FF9F0A" : "#B25E00")
    : (ink === "255,255,255" ? "#FF453A" : "#D70015");
  const elapsedSec = est?.originTime != null
    ? Math.max(0, ((replayPlayer?.loaded ? (lastDetectedAt ?? est.originTime) : Date.now()) - est.originTime) / 1000)
    : null;

  // フェーズ2: 統合判定の理由（選択中 vs 他イベント、最大5件）。
  // 展開中だけ、既定パラメータで再判定して表示する。
  const mergeReasons = useMemo(() => {
    if (!expanded || !selected) return [];
    return snapshot.events
      .filter(e => e.id !== selected.id)
      .slice(0, 5)
      .map(other => {
        try { return { other, result: explainMergeDecision(selected, other, snapshot.estimates) }; }
        catch { return { other, result: null }; }
      });
  }, [expanded, selected, snapshot]);
  const residuals = useMemo(
    () => (expanded ? computeDebugResiduals(selected, est, pTravelSec) : []),
    [expanded, selected, est],
  );
  const candidates = useMemo(
    () => (expanded ? computeDebugCandidates(selected, est, pTravelSec) : []),
    [expanded, selected, est],
  );
  const finalCompare = useMemo(
    () => (replayPlayer?.loaded ? compareWithFinalQuake(est, quakes) : null),
    [replayPlayer?.loaded, est, quakes],
  );

  const exportSnapshot = (kind) => {
    const payload = {
      exportedAt: new Date().toISOString(),
      mode: modeLabel,
      selected: summary,
      events: snapshot.events.map(e => summarizeDebugEvent(e, snapshot.estimates.get(e.id))),
      mergeReasons: mergeReasons.map(({ other, result }) => ({ otherId: other.id, ...result })),
      residualsTop: residuals.slice(0, 30),
      candidates,
      log,
    };
    const text = kind === "json"
      ? JSON.stringify(payload, null, 2)
      : ["eventId,pointCount,confirmed,magnitude,depthKm,confidence",
         ...payload.events.map(e => [e.id, e.pointCount, e.confirmed, e.estimate?.magnitude ?? "", e.estimate?.depthKm ?? "", e.estimate?.confidence ?? ""].join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `meteoquake-debug-snapshot.${kind}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ margin: "6px 16px 8px", borderRadius: 14, background: tokens?.cardBg ?? "transparent", color: text, textAlign: "left" }}>
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        aria-expanded={expanded}
        style={{
          display: "block", width: "100%", textAlign: "left", background: "none",
          border: "none", color: "inherit", padding: "10px 12px 9px", cursor: "pointer",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
          <span style={{ fontSize: 11, fontWeight: 600, color: dim }}>
            デバッグ · {modeLabel}
          </span>
          <span style={{ fontSize: 12, color: faint }}>{eewActive ? "EEW中は最小表示" : expanded ? "閉じる ∧" : "詳細 ∨"}</span>
        </div>
        {summary ? (
          <>
            <div style={{ marginTop: 4, fontSize: 13, color: dim, display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
              <b style={{ color: text, fontSize: 17, fontWeight: 800 }}>{placeName ?? `イベント${summary.id}`}</b>
              <span style={{ whiteSpace: "nowrap" }}>
                {summary.pointCount}点
                {elapsedSec != null ? `　発生+${elapsedSec.toFixed(0)}秒` : ""}
                {otherCount > 0 ? `　他${otherCount}件` : ""}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginTop: 1 }}>
              <span style={{ fontSize: 32, fontWeight: 800, lineHeight: 1.15, fontVariantNumeric: "tabular-nums" }}>
                {est?.magnitude != null ? `M${est.magnitude.toFixed(1)}${est.magnitudeBound === "high" ? "+" : est.magnitudeBound === "low" ? "−" : ""}` : "M—"}
              </span>
              <span style={{ fontSize: 13, color: dim }}>
                深さ <b style={{ color: text, fontSize: 17 }}>{fmt(est?.depthKm, 0, "km")}</b>
              </span>
              <span style={{ fontSize: 13, color: dim }}>
                信頼度 <b style={{ color: confColor, fontSize: 17 }}>{fmt(est?.confidence, 2)}</b>
              </span>
            </div>
                      </>
        ) : (
          <div style={{ marginTop: 6, fontSize: 13, color: dim }}>検知イベントなし</div>
        )}
        {!expanded && !eewActive && lastLog && (
          <div style={{ marginTop: 5, fontSize: 12, color: dim }}>
            {clockLabel(lastLog.at)}　<b style={{ color: text }}>イベント{lastLog.eventId}</b> {lastLog.text}
          </div>
        )}
      </button>

      {expanded && !eewActive && (
        <div style={{ padding: "0 12px 12px" }}>
          {snapshot.events.length > 1 && (
            <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2, marginTop: 4 }}>
              {snapshot.events.map(ev => {
                const isSel = selected && ev.id === selected.id;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onSelect?.(ev.id)}
                    style={{
                      flex: "0 0 auto", textAlign: "left", cursor: "pointer",
                      borderRadius: 10, padding: "7px 10px", fontSize: 12, lineHeight: 1.35,
                      border: isSel ? `1px solid ${faint}` : "1px solid transparent",
                      background: tokens?.cardBg ?? "transparent",
                      color: isSel ? text : dim,
                    }}
                  >
                    <b style={{ fontSize: 13 }}>イベント{ev.id}</b><br />
                    {ev.confirmed ? "検知中" : "未確定"} {ev.pointCount ?? 0}点
                  </button>
                );
              })}
            </div>
          )}

          {summary && (
            <>
              <Section title="推定" faint={faint}>
                <Rows divider={divider} faint={faint} rows={[
                  ["位置", est?.lat != null ? `${est.lat.toFixed(2)}, ${est.lon.toFixed(2)}` : "—"],
                  ["使用", est?.estimationPointCount != null ? `${est.estimationPointCount} / ${summary.pointCount}点` : "—"],
                  ["RMS", est?.timeRmsMs != null ? `${(est.timeRmsMs / 1000).toFixed(2)}秒` : "—"],
                  ["誤差", est?.errorLevel == null ? "—" : Math.abs(est.errorLevel) >= 10000 ? est.errorLevel.toExponential(1) : est.errorLevel.toFixed(2)],
                  ["方位角", fmt(est?.azimuthalGapDeg, 0, "°")],
                  ["安定", est?.stableForMs != null ? `${(est.stableForMs / 1000).toFixed(1)}秒` : "—"],
                  ["パス", est ? (est.globalPass ? "全体" : est.widePass ? "広域" : "通常") : "—"],
                  ["発生", est?.originTime != null ? clockLabel(est.originTime) : "—"],
                  ["深さ上限", est?.depthLimitKm != null ? `${est.depthLimitKm}km${est.depthKm >= est.depthLimitKm - 1 ? "（張り付き）" : ""}` : "なし"],
                  ["一意性", est ? (est.uniquenessConfirmed ? "確定" : "未確定") : "—"],
                  ["収束", est ? (est.confirmed ? "済" : "前") : "—"],
                  ["M端", est?.magnitudeBound === "high" ? "上限（以上）" : est?.magnitudeBound === "low" ? "下限（以下）" : "なし"],
                ]} />
              </Section>
            </>
          )}

          {mergeReasons.length > 0 && (
            <Section title="統合判定" faint={faint}>
              <div style={{ fontSize: 12.5, lineHeight: 1.55, color: dim }}>
                {mergeReasons.map(({ other, result }) => (
                  <div key={other.id} style={{ padding: "2px 0" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span>イベント{selected.id} × イベント{other.id}</span>
                      <b style={{ color: text }}>{result ? (result.merge ? "統合" : "統合しない") : "—"}</b>
                    </div>
                    <div>{result ? result.text.replace(/^統合(する|しない)：/, "") : "判定を再現できなかった"}</div>
                  </div>
                ))}
                <div style={{ marginTop: 6, fontSize: 11.5, color: faint }}>
                  既定パラメータでの再判定。設定で検知方式を変えている場合は実際の判定とずれることがある。
                </div>
              </div>
            </Section>
          )}

          {residuals.length > 0 && (
            <Section title="残差" faint={faint}>
              <div style={{ fontSize: 12, color: dim, lineHeight: 1.7, fontVariantNumeric: "tabular-nums" }}>
                {residuals.slice(0, 10).map(r => (
                  <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "1px 0" }}>
                    <span style={{ flex: "0 0 96px", whiteSpace: "nowrap" }}>{r.epiKm.toFixed(0)}km{r.intensity != null ? `・震度${r.intensity.toFixed(1)}` : ""}</span>
                    <span style={{ flex: 1, height: 4, borderRadius: 2, background: `rgba(${ink},0.1)`, overflow: "hidden" }}>
                      <span style={{ display: "block", height: "100%", width: `${Math.min(100, Math.abs(r.residualSec) / 5 * 100)}%`, background: `rgba(${ink},0.45)`, borderRadius: 2 }} />
                    </span>
                    <b style={{ color: text, flex: "0 0 62px", textAlign: "right" }}>
                      {r.residualSec >= 0 ? "+" : ""}{r.residualSec.toFixed(2)}秒
                    </b>
                  </div>
                ))}
                <div style={{ marginTop: 4, fontSize: 11.5, color: faint }}>
                  残差3秒以上 {residuals.filter(r => Math.abs(r.residualSec) >= 3).length}点／全{residuals.length}点。
                  推定使用点数は{est?.estimationPointCount ?? "—"}点で、残りは上限で間引かれている。
                </div>
              </div>
            </Section>
          )}

          {candidates.length > 0 && (
            <Section title="候補点" faint={faint}>
              <div style={{ fontSize: 12, color: dim, lineHeight: 1.7, fontVariantNumeric: "tabular-nums" }}>
                {candidates.slice(0, 5).map((c, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>{c.lat.toFixed(2)}, {c.lon.toFixed(2)}　深さ{c.depthKm}km</span>
                    <b style={{ color: text }}>RMS {c.rmsSec.toFixed(2)}秒</b>
                  </div>
                ))}
                <div style={{ marginTop: 4, fontSize: 11.5, color: faint }}>
                  地図上の白点が候補点。推定本体の探索とは別の簡易評価。
                </div>
              </div>
            </Section>
          )}

          {summary && (
              <Section title="検知" faint={faint}>
                <Rows divider={divider} faint={faint} rows={[
                  ["点数", `${summary.pointCount}点`],
                  ["最大震度", fmt(summary.peakIntensity, 1)],
                  ["中心", summary.centerLat != null ? `${summary.centerLat.toFixed(2)}, ${summary.centerLon.toFixed(2)}` : "—"],
                  ["初検知", summary.firstDetectedAt != null ? clockLabel(summary.firstDetectedAt) : "—"],
                  ["作成", summary.createdAt != null ? clockLabel(summary.createdAt) : "—"],
                ]} />
              </Section>
          )}

          {replayPlayer?.loaded && (
            <Section title="リプレイ" faint={faint}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <DebugButton ink={ink} text={text} onClick={() => replayPlayer.seek(Math.max(0, replayPlayer.currentIndex - 1))}>−1コマ</DebugButton>
                <DebugButton ink={ink} text={text} onClick={() => (replayPlayer.isPlaying ? replayPlayer.pause() : replayPlayer.play())}>
                  {replayPlayer.isPlaying ? "一時停止" : "再生"}
                </DebugButton>
                <DebugButton ink={ink} text={text} onClick={() => replayPlayer.seek(Math.min(replayPlayer.frames.length - 1, replayPlayer.currentIndex + 1))}>+1コマ</DebugButton>
                {[1, 2, 4, 8].map(sp => (
                  <DebugButton key={sp} ink={ink} text={text} active={replayPlayer.speed === sp} onClick={() => replayPlayer.setSpeed(sp)}>{sp}倍</DebugButton>
                ))}
              </div>
              {finalCompare && (
                <div style={{ marginTop: 8, fontSize: 12.5, color: dim, lineHeight: 1.65 }}>
                  確定震源（{finalCompare.place}）との差：水平 {finalCompare.horizontalKm.toFixed(0)}km
                  {finalCompare.depthDiffKm != null ? `、深さ ${finalCompare.depthDiffKm >= 0 ? "+" : ""}${finalCompare.depthDiffKm.toFixed(0)}km` : ""}
                  {finalCompare.magnitudeDiff != null ? `、M ${finalCompare.magnitudeDiff >= 0 ? "+" : ""}${finalCompare.magnitudeDiff.toFixed(1)}` : ""}
                </div>
              )}
            </Section>
          )}

          <Section title="時系列ログ" faint={faint}>
            {log.length === 0 ? (
              <div style={{ fontSize: 12.5, color: dim }}>まだ記録なし</div>
            ) : (
              <div style={{ fontSize: 12, color: dim, lineHeight: 1.6, fontVariantNumeric: "tabular-nums" }}>
                {[...log].slice(-30).reverse().map((entry, i) => (
                  <div key={`${entry.at}-${entry.eventId}-${i}`}>
                    <span style={{ color: faint, marginRight: 8 }}>{clockLabel(entry.at)}</span>
                    <b style={{ color: text }}>イベント{entry.eventId}</b> {entry.text}
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section title="スナップショット" faint={faint}>
            <div style={{ display: "flex", gap: 6 }}>
              <DebugButton ink={ink} text={text} onClick={() => exportSnapshot("json")}>JSONを保存</DebugButton>
              <DebugButton ink={ink} text={text} onClick={() => exportSnapshot("csv")}>CSVを保存</DebugButton>
            </div>
          </Section>

        </div>
      )}
    </div>
  );
}

function DebugButton({ ink, text, active, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        border: active ? `1px solid ${text}` : "1px solid transparent",
        borderRadius: 10, padding: "7px 11px",
        background: `rgba(${ink},0.08)`,
        color: text,
        fontSize: 12.5, fontWeight: 600, cursor: "pointer",
      }}
    >
      {children}
    </button>
  );
}

function Section({ title, faint, children }) {
  return (
    <div style={{ paddingTop: 12 }}>
      <h3 style={{ margin: "0 0 5px", fontSize: 11, color: faint, fontWeight: 700, letterSpacing: "0.06em" }}>{title}</h3>
      {children}
    </div>
  );
}

function Rows({ rows, divider, faint }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 14px", fontSize: 14 }}>
      {rows.map(([label, value]) => (
        <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "5px 0" }}>
          <span style={{ color: faint, whiteSpace: "nowrap" }}>{label}</span>
          <b style={{ fontSize: 15, fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{value}</b>
        </div>
      ))}
    </div>
  );
}
