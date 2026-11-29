import { test } from "node:test";
import assert from "node:assert/strict";
import { EpicenterEstimator, MAGNITUDE_MAX_UNLIMITED, resolveMagnitudeMax } from "../src/engines/epicenterEstimation";
import { createPeakIntensityModel } from "../src/engines/shakeTestSimulation";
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
  assert.ok(Math.abs(r.magnitude - 9.0) <= 0.2, `M${r.magnitude}`);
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
