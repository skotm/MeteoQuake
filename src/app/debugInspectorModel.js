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

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// 選択中イベントの観測点ごとの到達時刻残差（実測−予測、秒）。
// travelSec(epicentralKm, depthKm) はP波走時を返す関数を外から渡す。
export function computeDebugResiduals(event, estimate, travelSec) {
  if (!event || !estimate || estimate.lat == null || estimate.originTime == null) return [];
  const dets = Array.isArray(event.detections) ? event.detections : [];
  return dets.map(d => {
    const epiKm = haversineKm(estimate.lat, estimate.lon, d.lat, d.lon);
    const predictedMs = estimate.originTime + travelSec(epiKm, estimate.depthKm ?? 10) * 1000;
    return {
      id: d.id, lat: d.lat, lon: d.lon, epiKm,
      residualSec: (d.detectedAt - predictedMs) / 1000,
      intensity: d.intensity ?? null,
    };
  }).sort((a, b) => Math.abs(b.residualSec) - Math.abs(a.residualSec));
}

// 推定震源の周囲を格子評価し、残差RMSの小さい候補点を返す（デバッグ表示専用の
// 簡易評価で、推定本体の探索とは別物）。検知点は最大200点まで間引く。
export function computeDebugCandidates(event, estimate, travelSec) {
  if (!event || !estimate || estimate.lat == null) return [];
  let dets = Array.isArray(event.detections) ? event.detections : [];
  if (dets.length < 4) return [];
  if (dets.length > 200) {
    const step = dets.length / 200;
    dets = Array.from({ length: 200 }, (_, i) => dets[Math.floor(i * step)]);
  }
  const depths = [...new Set([0, 10, 30, 60, 100, 200, 400, estimate.depthKm ?? 10])]
    .filter(d => d >= 0 && d <= 700);
  const out = [];
  for (let dLat = -1.2; dLat <= 1.2 + 1e-9; dLat += 0.3) {
    for (let dLon = -1.2; dLon <= 1.2 + 1e-9; dLon += 0.3) {
      const lat = estimate.lat + dLat, lon = estimate.lon + dLon;
      for (const depthKm of depths) {
        // 発生時刻は残差の下位25%点で合わせる（遅れ側の外れ値に引っ張られないため）
        const origins = dets.map(d => d.detectedAt / 1000 - travelSec(haversineKm(lat, lon, d.lat, d.lon), depthKm))
          .sort((a, b) => a - b);
        const origin = origins[Math.floor((origins.length - 1) * 0.25)];
        let sum = 0;
        for (const o of origins) {
          const dev = o - origin;
          sum += Math.min(dev * dev, 25);
        }
        out.push({ lat, lon, depthKm, rmsSec: Math.sqrt(sum / origins.length) });
      }
    }
  }
  out.sort((a, b) => a.rmsSec - b.rmsSec);
  // 近すぎる候補は間引いて、別解が見えるようにする
  const picked = [];
  for (const c of out) {
    if (picked.length >= 12) break;
    if (picked.some(p => haversineKm(p.lat, p.lon, c.lat, c.lon) < 25 && Math.abs(p.depthKm - c.depthKm) < 40)) continue;
    picked.push(c);
  }
  return picked;
}

// リプレイの確定震源（地震リスト）との差。originTimeに最も近い地震を選ぶ。
export function compareWithFinalQuake(estimate, quakes) {
  if (!estimate || estimate.lat == null || !Array.isArray(quakes)) return null;
  let best = null;
  for (const q of quakes) {
    const t = q.timeMs ?? (q.time ? Date.parse(String(q.time).replaceAll("/", "-").replace(" ", "T") + "+09:00") : null);
    const lat = q.lat ?? q.latitude, lon = q.lon ?? q.longitude;
    if (t == null || lat == null || lon == null) continue;
    const dtMin = Math.abs(t - (estimate.originTime ?? t)) / 60000;
    if (dtMin > 10) continue;
    if (!best || dtMin < best.dtMin) best = { q, dtMin, lat, lon };
  }
  if (!best) return null;
  return {
    place: best.q.place ?? best.q.name ?? "確定震源",
    horizontalKm: haversineKm(estimate.lat, estimate.lon, best.lat, best.lon),
    depthDiffKm: (best.q.depthKm ?? best.q.depth) != null && estimate.depthKm != null
      ? estimate.depthKm - (best.q.depthKm ?? best.q.depth) : null,
    magnitudeDiff: best.q.magnitude != null && estimate.magnitude != null
      ? estimate.magnitude - best.q.magnitude : null,
  };
}
