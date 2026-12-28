/* デバッグ表示（検知・統合・震源推定インスペクタ）の純粋な整形処理。
   表示側（debugInspector.jsx）から切り離し、テストできる形にしておく。
   ここでは検知・推定の再計算は一切しない。既存の結果を読むだけ。 */

export const DEBUG_LINE_CAP = 120;
export const DEBUG_LOG_CAP = 200;

// 線を引く観測点を上限まで間引く。検知時刻順に等間隔で選ぶことで、
// 震源近傍だけ・遠方だけに偏らず、広がり全体が見えるようにする。
export function selectDebugLineDetections(detections, cap = DEBUG_LINE_CAP) {
  if (!Array.isArray(detections) || detections.length === 0) return [];
  const sorted = [...detections]
    .filter(d => d && Number.isFinite(d.lat) && Number.isFinite(d.lon))
    .sort((a, b) => (a.detectedAt ?? 0) - (b.detectedAt ?? 0));
  if (sorted.length <= cap) return sorted;
  const out = [];
  for (let i = 0; i < cap; i++) {
    out.push(sorted[Math.round(i * (sorted.length - 1) / (cap - 1))]);
  }
  return out;
}

// イベント一覧の増減から時系列ログの行を作る。
// 消えたイベントは「統合・取消・終了のいずれか」までしか分からないため、
// 理由を断定せず「終了」として残す（理由の表示は統合判定側の記録が要る）。
export function diffDebugEventLog(prevIds, events, nowMs) {
  const prev = new Set(prevIds ?? []);
  const nextIds = (events ?? []).map(e => e.id);
  const next = new Set(nextIds);
  const entries = [];
  for (const e of events ?? []) {
    if (!prev.has(e.id)) entries.push({ at: nowMs, eventId: e.id, text: "検知開始" });
  }
  for (const id of prev) {
    if (!next.has(id)) entries.push({ at: nowMs, eventId: id, text: "終了（統合・取消・期限切れ）" });
  }
  return { entries, nextIds };
}

export function appendDebugLog(log, entries, cap = DEBUG_LOG_CAP) {
  if (!entries || entries.length === 0) return log ?? [];
  const next = [...(log ?? []), ...entries];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

// 選択中イベントの表示用サマリー。欠けた値はnullのまま返し、表示側で「—」にする。
export function summarizeDebugEvent(event, estimate) {
  if (!event) return null;
  const detections = Array.isArray(event.detections) ? event.detections : [];
  let firstDetectedAt = null;
  for (const d of detections) {
    if (d?.detectedAt != null && (firstDetectedAt == null || d.detectedAt < firstDetectedAt)) {
      firstDetectedAt = d.detectedAt;
    }
  }
  return {
    id: event.id,
    pointCount: event.pointCount ?? detections.length,
    confirmed: !!event.confirmed,
    peakIntensity: event.peakIntensity ?? null,
    centerLat: event.centerLat ?? null,
    centerLon: event.centerLon ?? null,
    createdAt: event.createdAt ?? null,
    firstDetectedAt,
    estimate: estimate ? {
      lat: estimate.lat ?? null,
      lon: estimate.lon ?? null,
      depthKm: estimate.depthKm ?? null,
      magnitude: estimate.magnitude ?? null,
      magnitudeBound: estimate.magnitudeBound ?? null,
      confidence: estimate.confidence ?? null,
      confirmed: !!estimate.confirmed,
      uniquenessConfirmed: !!estimate.uniquenessConfirmed,
      azimuthalGapDeg: estimate.azimuthalGapDeg ?? null,
      estimationPointCount: estimate.estimationPointCount ?? null,
      timeRmsMs: estimate.timeRmsMs ?? null,
      errorLevel: estimate.errorLevel ?? null,
      originTime: estimate.originTime ?? null,
      widePass: !!estimate.widePass,
      globalPass: !!estimate.globalPass,
      stableForMs: estimate.stableForMs ?? null,
    } : null,
  };
}

// 選択中イベントを決める。明示選択が生きていればそれ、無ければ点数が最多のもの。
export function pickSelectedDebugEvent(events, selectedId) {
  if (!Array.isArray(events) || events.length === 0) return null;
  return events.find(e => e.id === selectedId)
    ?? [...events].sort((a, b) => (b.pointCount ?? 0) - (a.pointCount ?? 0))[0];
}
