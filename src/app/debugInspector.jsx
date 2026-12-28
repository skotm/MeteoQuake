import { useEffect, useMemo, useRef, useState } from "react";
import {
  appendDebugLog,
  diffDebugEventLog,
  pickSelectedDebugEvent,
  selectDebugLineDetections,
  summarizeDebugEvent,
} from "./debugInspectorModel";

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

export function DebugLinesOverlay({ events, estimates, map, selectedId }) {
  const { snapshot } = useDebugSnapshot(events, estimates, false);
  const [mapTick, setMapTick] = useState(0);
  useEffect(() => {
    if (!map || typeof map.on !== "function") return undefined;
    const onMove = () => setMapTick(t => t + 1);
    map.on("move", onMove);
    return () => { if (typeof map.off === "function") map.off("move", onMove); };
  }, [map]);

  const selected = pickSelectedDebugEvent(snapshot.events, selectedId);
  const est = selected ? snapshot.estimates.get(selected.id) : null;
  const linePoints = useMemo(() => {
    void mapTick;
    if (!map || typeof map.project !== "function" || !selected || !est || est.lat == null) return null;
    try {
      const origin = map.project([est.lon, est.lat]);
      const dets = selectDebugLineDetections(selected.detections);
      return { origin, points: dets.map(d => map.project([d.lon, d.lat])) };
    } catch {
      return null;
    }
  }, [map, mapTick, selected, est]);

  if (!linePoints) return null;
  const lines = (stroke, width) => (
    <g stroke={stroke} strokeWidth={width}>
      {linePoints.points.map((p, i) => (
        <line key={i} x1={linePoints.origin.x} y1={linePoints.origin.y} x2={p.x} y2={p.y} />
      ))}
    </g>
  );
  return (
    <svg
      aria-hidden="true"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", zIndex: 20, pointerEvents: "none" }}
    >
      {/* 明るい地図でも暗い地図でも見えるよう、暗い下地＋白い線の二重描き */}
      {lines("rgba(0,0,0,0.38)", 2.2)}
      {lines("rgba(255,255,255,0.75)", 1.1)}
      <g transform={`translate(${linePoints.origin.x},${linePoints.origin.y})`} fill="none">
        <circle r="9" stroke="rgba(0,0,0,0.45)" strokeWidth="3" />
        <circle r="9" stroke="#fff" strokeWidth="1.8" />
        <path d="M-6,0H6M0,-6V6" stroke="#fff" strokeWidth="1.8" />
      </g>
    </svg>
  );
}

export default function DebugPanel({ events, estimates, modeLabel, eewActive, selectedId, onSelect, tokens }) {
  const [expanded, setExpanded] = useState(false);
  const { snapshot, log } = useDebugSnapshot(events, estimates, true);
  const ink = tokens?.ink ?? "255,255,255";
  const text = tokens?.text ?? "#ffffff";
  const dim = `rgba(${ink},0.62)`;
  const faint = `rgba(${ink},0.45)`;
  const border = `1px solid rgba(${ink},0.16)`;

  const selected = pickSelectedDebugEvent(snapshot.events, selectedId);
  const summary = selected ? summarizeDebugEvent(selected, snapshot.estimates.get(selected.id)) : null;
  const est = summary?.estimate ?? null;
  const lastLog = log.length > 0 ? log[log.length - 1] : null;
  const otherCount = Math.max(0, snapshot.events.length - 1);

  return (
    <div style={{
      margin: "6px 16px 8px",
      background: `rgba(${ink},0.06)`,
      border,
      borderRadius: 14,
      color: text,
    }}>
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        aria-expanded={expanded}
        style={{
          display: "block", width: "100%", textAlign: "left", background: "none",
          border: "none", color: "inherit", padding: "11px 14px 10px", cursor: "pointer",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
          <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em" }}>
            <span style={{ color: "#e8930c" }}>●</span> デバッグ
            <span style={{ color: dim, fontWeight: 500 }}>　{modeLabel}</span>
          </span>
          <span style={{ fontSize: 12, color: faint }}>{eewActive ? "EEW中は最小表示" : expanded ? "閉じる ∧" : "詳細 ∨"}</span>
        </div>
        {summary ? (
          <>
            <div style={{ marginTop: 6, fontSize: 13, color: dim }}>
              <b style={{ color: text }}>イベント{summary.id}</b>
              {"　"}{summary.confirmed ? "検知中" : "未確定"} {summary.pointCount}点
              {otherCount > 0 ? `　他${otherCount}イベント` : ""}
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 14, marginTop: 2, flexWrap: "wrap" }}>
              <span style={{ fontSize: 27, fontWeight: 800 }}>
                {est?.magnitude != null ? `M${est.magnitude.toFixed(1)}${est.magnitudeBound === "high" ? "+" : est.magnitudeBound === "low" ? "−" : ""}` : "M—"}
              </span>
              <span style={{ fontSize: 13, color: dim }}>
                深さ <b style={{ color: text, fontSize: 15 }}>{fmt(est?.depthKm, 0, "km")}</b>
              </span>
              <span style={{ fontSize: 13, color: dim }}>
                信頼度 <b style={{ color: text, fontSize: 15 }}>{fmt(est?.confidence, 2)}</b>
              </span>
            </div>
            {!expanded && !eewActive && (
              <div style={{ display: "flex", gap: 16, marginTop: 5, fontSize: 12.5, color: dim, flexWrap: "wrap" }}>
                <span>RMS <b style={{ color: text }}>{est?.timeRmsMs != null ? `${(est.timeRmsMs / 1000).toFixed(2)}秒` : "—"}</b></span>
                <span>一意性 <b style={{ color: est?.uniquenessConfirmed ? text : "#e8930c" }}>{est ? (est.uniquenessConfirmed ? "確定" : "未確定") : "—"}</b></span>
                <span>収束 <b style={{ color: text }}>{est ? (est.confirmed ? "済" : "前") : "—"}</b></span>
              </div>
            )}
          </>
        ) : (
          <div style={{ marginTop: 6, fontSize: 13, color: dim }}>検知イベントなし</div>
        )}
        {!expanded && !eewActive && lastLog && (
          <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid rgba(${ink},0.1)`, fontSize: 12, color: dim }}>
            {clockLabel(lastLog.at)}　<b style={{ color: text }}>イベント{lastLog.eventId}</b> {lastLog.text}
          </div>
        )}
      </button>

      {expanded && !eewActive && (
        <div style={{ padding: "0 14px 14px" }}>
          {snapshot.events.length > 0 && (
            <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 4 }}>
              {snapshot.events.map(ev => {
                const isSel = selected && ev.id === selected.id;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onSelect?.(ev.id)}
                    style={{
                      flex: "0 0 auto", textAlign: "left", cursor: "pointer",
                      borderRadius: 8, padding: "7px 9px", fontSize: 12, lineHeight: 1.35,
                      border: isSel ? `1px solid ${text}` : border,
                      background: isSel ? text : "transparent",
                      color: isSel ? (tokens?.pageBg ?? "#17171a") : dim,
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
                <Rows ink={ink} faint={faint} rows={[
                  ["緯度・経度", est?.lat != null ? `${est.lat.toFixed(2)}, ${est.lon.toFixed(2)}` : "—"],
                  ["使用点数", est?.estimationPointCount != null ? `${est.estimationPointCount} / ${summary.pointCount}点` : "—"],
                  ["到達時刻RMS", est?.timeRmsMs != null ? `${(est.timeRmsMs / 1000).toFixed(2)}秒` : "—"],
                  ["誤差レベル", fmt(est?.errorLevel, 2)],
                  ["方位角ギャップ", fmt(est?.azimuthalGapDeg, 0, "°")],
                  ["安定時間", est?.stableForMs != null ? `${(est.stableForMs / 1000).toFixed(1)}秒` : "—"],
                  ["採用パス", est ? (est.globalPass ? "全体" : est.widePass ? "広域" : "通常") : "—"],
                  ["発生時刻", est?.originTime != null ? clockLabel(est.originTime) : "—"],
                ]} />
              </Section>
              <Section title="検知" faint={faint}>
                <Rows ink={ink} faint={faint} rows={[
                  ["点数", `${summary.pointCount}点`],
                  ["最大震度（連続値）", fmt(summary.peakIntensity, 1)],
                  ["中心", summary.centerLat != null ? `${summary.centerLat.toFixed(2)}, ${summary.centerLon.toFixed(2)}` : "—"],
                  ["最初の検知", summary.firstDetectedAt != null ? clockLabel(summary.firstDetectedAt) : "—"],
                  ["イベント作成", summary.createdAt != null ? clockLabel(summary.createdAt) : "—"],
                ]} />
              </Section>
            </>
          )}

          <Section title="時系列ログ" faint={faint}>
            {log.length === 0 ? (
              <div style={{ fontSize: 12.5, color: dim }}>まだ記録なし</div>
            ) : (
              <div style={{ fontSize: 12, color: dim, lineHeight: 1.75, fontVariantNumeric: "tabular-nums" }}>
                {[...log].slice(-30).reverse().map((entry, i) => (
                  <div key={`${entry.at}-${entry.eventId}-${i}`}>
                    <span style={{ color: faint, marginRight: 8 }}>{clockLabel(entry.at)}</span>
                    <b style={{ color: text }}>イベント{entry.eventId}</b> {entry.text}
                  </div>
                ))}
              </div>
            )}
            <div style={{ marginTop: 8, fontSize: 11.5, color: faint, lineHeight: 1.6 }}>
              統合・取消の理由、候補点、観測点ごとの残差は次の段階で追加予定。
            </div>
          </Section>
        </div>
      )}
    </div>
  );
}

function Section({ title, faint, children }) {
  return (
    <div style={{ paddingTop: 12 }}>
      <h3 style={{ margin: "0 0 7px", fontSize: 12, color: faint, fontWeight: 700, letterSpacing: "0.08em" }}>{title}</h3>
      {children}
    </div>
  );
}

function Rows({ rows, ink, faint }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 18px", fontSize: 13 }}>
      {rows.map(([label, value]) => (
        <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "4px 0", borderBottom: `1px solid rgba(${ink},0.08)` }}>
          <span style={{ color: faint }}>{label}</span>
          <b style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{value}</b>
        </div>
      ))}
    </div>
  );
}
