import { useEffect, useMemo, useRef, useState } from "react";
import {
  appendDebugLog,
  diffDebugEventLog,
  selectDebugLineDetections,
  summarizeDebugEvent,
} from "./debugInspectorModel";

/* ─────────────────────────────────────────────────────
   検知・統合・震源推定デバッグ表示（実験的機能）
   - 通常は最小表示（選択中イベントの要約＋直近ログ1行）だけを出し、
     タップで詳細シートへ展開する。
   - 検知・推定の再計算はしない。App側が既に持っている
     shakeEvents / epicenterEstimates を読むだけ。
   - 数値の更新は最大4回/秒に間引く。線は選択中イベントのみ・上限120本。
   - EEW表示中はバッジだけに畳み、警報情報を隠さない。
   ───────────────────────────────────────────────────── */

const PANEL_BG = "rgba(26,26,30,0.92)";
const PANEL_BORDER = "1px solid rgba(255,255,255,0.14)";
const DIM = "#a9a9b1";
const FAINT = "#7c7c85";

function fmt(value, digits = 1, suffix = "") {
  return value == null || !Number.isFinite(value) ? "—" : `${value.toFixed(digits)}${suffix}`;
}

function clockLabel(ms) {
  if (ms == null || !Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export default function DebugInspector({ events, estimates, map, modeLabel, eewActive, isWide }) {
  const [expanded, setExpanded] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [snapshot, setSnapshot] = useState({ events: [], estimates: new Map(), at: null });
  const [log, setLog] = useState([]);
  const [mapTick, setMapTick] = useState(0);
  const latestRef = useRef({ events, estimates });
  latestRef.current = { events, estimates };
  const prevIdsRef = useRef([]);

  // 最大4回/秒の間引き。tickごとの再描画をパネルへ流さない。
  useEffect(() => {
    const take = () => {
      const { events: evs, estimates: ests } = latestRef.current;
      const at = Date.now();
      const { entries, nextIds } = diffDebugEventLog(prevIdsRef.current, evs, at);
      prevIdsRef.current = nextIds;
      if (entries.length > 0) setLog(prev => appendDebugLog(prev, entries));
      setSnapshot({ events: evs ?? [], estimates: ests ?? new Map(), at });
    };
    take();
    const timer = setInterval(take, 250);
    return () => clearInterval(timer);
  }, []);

  // 地図が動いたときだけ線を引き直す。
  useEffect(() => {
    if (!map || typeof map.on !== "function") return undefined;
    const onMove = () => setMapTick(t => t + 1);
    map.on("move", onMove);
    return () => { if (typeof map.off === "function") map.off("move", onMove); };
  }, [map]);

  const selected = useMemo(() => {
    const evs = snapshot.events;
    if (evs.length === 0) return null;
    return evs.find(e => e.id === selectedId)
      ?? [...evs].sort((a, b) => (b.pointCount ?? 0) - (a.pointCount ?? 0))[0];
  }, [snapshot.events, selectedId]);
  const summary = selected ? summarizeDebugEvent(selected, snapshot.estimates.get(selected.id)) : null;
  const est = summary?.estimate ?? null;

  const linePoints = useMemo(() => {
    void mapTick;
    if (!map || typeof map.project !== "function" || !selected || !est || est.lat == null) return null;
    try {
      const origin = map.project([est.lon, est.lat]);
      const dets = selectDebugLineDetections(selected.detections);
      return {
        origin,
        points: dets.map(d => map.project([d.lon, d.lat])),
      };
    } catch {
      return null;
    }
  }, [map, mapTick, selected, est]);

  const wrapStyle = {
    position: "absolute",
    top: "calc(64px + env(safe-area-inset-top))",
    left: isWide ? "min(44vw, 420px)" : 12,
    right: 12,
    maxWidth: 440,
    zIndex: 45,
    color: "#f2f2f4",
    pointerEvents: "none",
  };
  const cardStyle = {
    background: PANEL_BG,
    border: PANEL_BORDER,
    borderRadius: 14,
    backdropFilter: "blur(18px)",
    WebkitBackdropFilter: "blur(18px)",
    pointerEvents: "auto",
    boxShadow: "0 10px 32px rgba(0,0,0,0.35)",
  };

  if (eewActive) {
    return (
      <div style={wrapStyle}>
        <div style={{ ...cardStyle, display: "inline-block", padding: "6px 10px", borderRadius: 8, fontSize: 12, fontWeight: 700 }}>
          <span style={{ color: "#ffb224" }}>●</span> デバッグ（EEW中は最小表示）
        </div>
      </div>
    );
  }

  const lastLog = log.length > 0 ? log[log.length - 1] : null;
  const otherCount = Math.max(0, snapshot.events.length - 1);

  return (
    <>
      {linePoints && (
        <svg
          aria-hidden="true"
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", zIndex: 20, pointerEvents: "none" }}
        >
          <g stroke="rgba(255,255,255,0.22)" strokeWidth="0.7">
            {linePoints.points.map((p, i) => (
              <line key={i} x1={linePoints.origin.x} y1={linePoints.origin.y} x2={p.x} y2={p.y} />
            ))}
          </g>
          <g transform={`translate(${linePoints.origin.x},${linePoints.origin.y})`} stroke="#fff" strokeWidth="1.6" fill="none">
            <circle r="9" />
            <path d="M-6,0H6M0,-6V6" />
          </g>
        </svg>
      )}
      <div style={wrapStyle}>
        <div style={cardStyle}>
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
                <span style={{ color: "#ffb224" }}>●</span> デバッグ
                <span style={{ color: DIM, fontWeight: 500 }}>　{modeLabel}</span>
              </span>
              <span style={{ fontSize: 12, color: FAINT }}>{expanded ? "閉じる ∧" : "詳細 ∨"}</span>
            </div>
            {summary ? (
              <>
                <div style={{ marginTop: 6, fontSize: 13, color: "#d8d8dc" }}>
                  <b style={{ color: "#fff" }}>イベント{summary.id}</b>
                  {"　"}{summary.confirmed ? "検知中" : "未確定"} {summary.pointCount}点
                  {otherCount > 0 ? `　他${otherCount}イベント` : ""}
                </div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 14, marginTop: 2, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 27, fontWeight: 800 }}>
                    {est?.magnitude != null ? `M${est.magnitude.toFixed(1)}${est.magnitudeBound === "high" ? "+" : est.magnitudeBound === "low" ? "−" : ""}` : "M—"}
                  </span>
                  <span style={{ fontSize: 13, color: DIM }}>
                    深さ <b style={{ color: "#fff", fontSize: 15 }}>{fmt(est?.depthKm, 0, "km")}</b>
                  </span>
                  <span style={{ fontSize: 13, color: DIM }}>
                    信頼度 <b style={{ color: "#fff", fontSize: 15 }}>{fmt(est?.confidence, 2)}</b>
                  </span>
                </div>
                {!expanded && (
                  <div style={{ display: "flex", gap: 16, marginTop: 5, fontSize: 12.5, color: DIM, flexWrap: "wrap" }}>
                    <span>RMS <b style={{ color: "#fff" }}>{est?.timeRmsMs != null ? `${(est.timeRmsMs / 1000).toFixed(2)}秒` : "—"}</b></span>
                    <span>一意性 <b style={{ color: est?.uniquenessConfirmed ? "#fff" : "#ffb224" }}>{est ? (est.uniquenessConfirmed ? "確定" : "未確定") : "—"}</b></span>
                    <span>収束 <b style={{ color: "#fff" }}>{est ? (est.confirmed ? "済" : "前") : "—"}</b></span>
                  </div>
                )}
              </>
            ) : (
              <div style={{ marginTop: 6, fontSize: 13, color: DIM }}>検知イベントなし</div>
            )}
            {!expanded && lastLog && (
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.09)", fontSize: 12, color: DIM }}>
                {clockLabel(lastLog.at)}　<b style={{ color: "#e8e8ea" }}>イベント{lastLog.eventId}</b> {lastLog.text}
              </div>
            )}
          </button>

          {expanded && (
            <div style={{ maxHeight: "62dvh", overflowY: "auto", padding: "0 14px 14px" }}>
              {snapshot.events.length > 0 && (
                <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 4 }}>
                  {snapshot.events.map(ev => {
                    const isSel = selected && ev.id === selected.id;
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => setSelectedId(ev.id)}
                        style={{
                          flex: "0 0 auto", textAlign: "left", cursor: "pointer",
                          borderRadius: 8, padding: "7px 9px", fontSize: 12, lineHeight: 1.35,
                          border: isSel ? "1px solid #f2f2f4" : PANEL_BORDER,
                          background: isSel ? "#f2f2f4" : "transparent",
                          color: isSel ? "#17171a" : "#c9c9cf",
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
                  <Section title="推定">
                    <Rows rows={[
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
                  <Section title="検知">
                    <Rows rows={[
                      ["点数", `${summary.pointCount}点`],
                      ["最大震度（連続値）", fmt(summary.peakIntensity, 1)],
                      ["中心", summary.centerLat != null ? `${summary.centerLat.toFixed(2)}, ${summary.centerLon.toFixed(2)}` : "—"],
                      ["最初の検知", summary.firstDetectedAt != null ? clockLabel(summary.firstDetectedAt) : "—"],
                      ["イベント作成", summary.createdAt != null ? clockLabel(summary.createdAt) : "—"],
                    ]} />
                  </Section>
                </>
              )}

              <Section title="時系列ログ">
                {log.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: DIM }}>まだ記録なし</div>
                ) : (
                  <div style={{ fontSize: 12, color: DIM, lineHeight: 1.75, fontVariantNumeric: "tabular-nums" }}>
                    {[...log].slice(-30).reverse().map((entry, i) => (
                      <div key={`${entry.at}-${entry.eventId}-${i}`}>
                        <span style={{ color: FAINT, marginRight: 8 }}>{clockLabel(entry.at)}</span>
                        <b style={{ color: "#e8e8ea" }}>イベント{entry.eventId}</b> {entry.text}
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ marginTop: 8, fontSize: 11.5, color: FAINT, lineHeight: 1.6 }}>
                  統合・取消の理由、候補点、観測点ごとの残差は次の段階で追加予定。
                </div>
              </Section>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Section({ title, children }) {
  return (
    <div style={{ paddingTop: 12 }}>
      <h3 style={{ margin: "0 0 7px", fontSize: 12, color: FAINT, fontWeight: 700, letterSpacing: "0.08em" }}>{title}</h3>
      {children}
    </div>
  );
}

function Rows({ rows }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 18px", fontSize: 13 }}>
      {rows.map(([label, value]) => (
        <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "4px 0", borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
          <span style={{ color: FAINT }}>{label}</span>
          <b style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{value}</b>
        </div>
      ))}
    </div>
  );
}
