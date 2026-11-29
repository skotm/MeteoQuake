import { test } from "node:test";
import assert from "node:assert/strict";
import { EpicenterEstimator, MAGNITUDE_MAX_UNLIMITED, resolveMagnitudeMax } from "../src/engines/epicenterEstimation";
import { createPeakIntensityModel } from "../src/engines/shakeTestSimulation";
import { prepareRealisticWaves, waveValueAt } from "../src/engines/shakeTestWaveform";
import { haversineKm, makeDetections, stationGrid, T0 } from "./helpers";

// M9.0・深さ20kmの地震を、推定が使うのと同じ震度の予測式で作った検知(各観測点の震度つき)。
const stations = stationGrid(38, 142, 10, 0.5);
const ep = { lat: 38.1, lon: 141.9, depth: 20 };
const detections = makeDetections(stations, ep, 80, 50);
const peak = createPeakIntensityModel(9.0, ep.depth);
for (const d of detections as Array<{ lat: number; lon: number; intensity: number }>) {
  d.intensity = peak(Math.hypot(haversineKm(ep.lat, ep.lon, d.lat, d.lon), ep.depth));
}
const event = { id: 1, detections, pointCount: detections.length, revision: 1 };
const now = T0 + 10_000;

test("既定では、推定Mは8.0で頭打ち(上限に張り付いた印: high)", () => {
  const r: any = new EpicenterEstimator().updateAll([event], stations, now).get(1);
  assert.equal(r.magnitude, 8.0);
  assert.equal(r.magnitudeBound, "high");
});

test("上限を外すと(連動シミュレーション)、M8.0より大きい推定ができる(上限の印も付かない)", () => {
  const r: any = new EpicenterEstimator().updateAll([event], stations, now, { magnitudeMax: MAGNITUDE_MAX_UNLIMITED }).get(1);
  assert.ok(r.magnitude > 8.0, `M${r.magnitude}`);
  assert.ok(Math.abs(r.magnitude - 9.0) <= 0.5, `M${r.magnitude}`); // 改善が頭打ちになるMで止まるため、設定値より少し小さくなりうる
  assert.equal(r.magnitudeBound, null);
});

test("同じ推定器で上限を切り替えると、古い上限の結果を使い回さない(再計算する)", () => {
  const est = new EpicenterEstimator();
  assert.equal((est.updateAll([event], stations, now).get(1) as any).magnitude, 8.0);
  assert.ok((est.updateAll([event], stations, now, { magnitudeMax: 10 }).get(1) as any).magnitude > 8.0);
  // 外した状態をやめると、既定の上限に戻る
  assert.equal((est.updateAll([event], stations, now).get(1) as any).magnitude, 8.0);
});

test("上限を外した呼び出しの後も、他の推定器(既定の上限)には影響しない", () => {
  new EpicenterEstimator().updateAll([event], stations, now, { magnitudeMax: 10 });
  assert.equal((new EpicenterEstimator().updateAll([event], stations, now).get(1) as any).magnitude, 8.0);
});

test("上限の指定値: 8.0以下・不正は既定の8.0、大きい値は10.0までに制限する", () => {
  assert.equal(resolveMagnitudeMax(undefined), 8.0);
  assert.equal(resolveMagnitudeMax(null), 8.0);
  assert.equal(resolveMagnitudeMax(NaN), 8.0);
  assert.equal(resolveMagnitudeMax(7.0), 8.0);
  assert.equal(resolveMagnitudeMax(9.5), 9.5);
  assert.equal(resolveMagnitudeMax(99), 10.0);
});

// 連動シミュレーション(検知テスト)と同じ、有限断層の揺れの時間変化で、推定Mが時間とともにどう動くかを見る。
function estimateOverTime(trueM: number, limit: number | null) {
  const grid: Array<{ id: number; lat: number; lon: number }> = [];
  let id = 1;
  for (let la = 31; la <= 45; la += 0.35) for (let lo = 129; lo <= 146; lo += 0.35) grid.push({ id: id++, lat: la, lon: lo });
  const q = { lat: 38.1, lon: 143.9, magnitude: trueM, depth: 20 };
  const waves = prepareRealisticWaves(q, grid, { fault: { strikeDeg: 0, direction: "both", ruptureSpeedKmS: 2.8 } } as any);
  const est = new EpicenterEstimator();
  const out: number[] = [];
  for (let t = 26; t <= 56; t += 3) {
    const tMs = t * 1000;
    const dets: any[] = [];
    for (const s of grid) {
      const w = waves.get(s.id);
      if (!w || tMs < w.pArrivalMs) continue;
      dets.push({ ...s, detectedAt: T0 + w.pArrivalMs, level: 1, intensity: waveValueAt(w, tMs) ?? 0, sWaveDetectedAt: tMs >= w.sArrivalMs ? T0 + w.sArrivalMs : null });
    }
    dets.sort((a, b) => a.detectedAt - b.detectedAt);
    const r: any = est.updateAll([{ id: 1, detections: dets, pointCount: dets.length, revision: t }], grid, T0 + tMs, { magnitudeMax: limit }).get(1);
    if (r) out.push(r.magnitude);
  }
  return out;
}

test("上限を外しても、M8.5・M9.0の揺れで、推定Mが一気に上限(M10)へ跳ね上がらない", () => {
  for (const trueM of [8.5, 9.0]) {
    const m = estimateOverTime(trueM, MAGNITUDE_MAX_UNLIMITED);
    console.log(`true M${trueM}:`, m.join(" "));
    assert.ok(m.length >= 6, "推定が出ていること");
    assert.ok(Math.max(...m) < 9.8, `上限に張り付かない: ${m.join(",")}`);
    for (let i = 1; i < m.length; i++) assert.ok(m[i] - m[i - 1] <= 1.0, `1回の更新で+1.0以上は上がらない: ${m.join(",")}`);
    assert.ok(Math.abs(m[m.length - 1] - trueM) <= 1.0, `最後の推定が設定値に近い: M${m[m.length - 1]}`);
  }
});

test("M8.0の揺れ・上限を外さない場合は、これまでどおり(M8.0を超えない)", () => {
  const m = estimateOverTime(9.0, null);
  assert.ok(Math.max(...m) <= 8.0 + 1e-9, m.join(","));
});
