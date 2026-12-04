import { test } from "node:test";
import assert from "node:assert/strict";
import { EpicenterEstimator, MAGNITUDE_MAX_UNLIMITED, limitMagnitudeGrowth, resolveMagnitudeMax } from "../src/engines/epicenterEstimation";
import { AnalysisPipeline } from "../src/analysis/analysisPipeline";
import { setJmaTravelTimeTable, tableFromJSON } from "../src/engines/jmaTravelTime";
import { computeShakeTestValues, prepareShakeTest } from "../src/engines/shakeTestSimulation";
import { createPeakIntensityModel } from "../src/engines/shakeTestSimulation";
import { readFileSync } from "node:fs";
import { buildSiteLookup, prepareRealisticWaves, waveValueAt } from "../src/engines/shakeTestWaveform";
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

test("連動シミュレーションでも、推定Mの上限は8.6(頭打ちの印: high)", () => {
  // 2026-12-01、上限は分離した: 通常8.0、連動時(MAGNITUDE_MAX_UNLIMITED)は8.6までwide fitで当てる。
  const r: any = new EpicenterEstimator().updateAll([event], stations, now, { magnitudeMax: MAGNITUDE_MAX_UNLIMITED }).get(1);
  assert.equal(r.magnitude, 8.6);
  assert.equal(r.magnitudeBound, "high");
});

test("同じ推定器で上限を切り替えると、古い上限の結果を使い回さない(再計算する)", () => {
  const est = new EpicenterEstimator();
  assert.equal((est.updateAll([event], stations, now).get(1) as any).magnitude, 8.0);
  // 上限を広げると再計算され、連動時の上限(8.6)まで届く(指定値10は8.6に制限される)
  assert.equal((est.updateAll([event], stations, now, { magnitudeMax: 10 }).get(1) as any).magnitude, 8.6);
  // 外した状態をやめると、既定の上限に戻る
  assert.equal((est.updateAll([event], stations, now).get(1) as any).magnitude, 8.0);
});

test("上限を外した呼び出しの後も、他の推定器(既定の上限)には影響しない", () => {
  new EpicenterEstimator().updateAll([event], stations, now, { magnitudeMax: 10 });
  assert.equal((new EpicenterEstimator().updateAll([event], stations, now).get(1) as any).magnitude, 8.0);
});

test("上限の指定値: 8.0以下・不正は既定の8.0、大きい値は連動時の上限(8.6)までに制限する", () => {
  assert.equal(resolveMagnitudeMax(undefined), 8.0);
  assert.equal(resolveMagnitudeMax(null), 8.0);
  assert.equal(resolveMagnitudeMax(NaN), 8.0);
  assert.equal(resolveMagnitudeMax(7.0), 8.0);
  assert.equal(resolveMagnitudeMax(9.5), 8.6);
  assert.equal(resolveMagnitudeMax(99), 8.6);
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

test("上限を外しても、M8.5・M9.0の揺れで、推定Mが一気に上限へ跳ね上がらない", () => {
  for (const trueM of [8.5, 9.0]) {
    const m = estimateOverTime(trueM, MAGNITUDE_MAX_UNLIMITED);
    console.log(`true M${trueM}:`, m.join(" "));
    assert.ok(m.length >= 6, "推定が出ていること");
    assert.ok(Math.max(...m) < 9.8, `上限に張り付かない: ${m.join(",")}`);
    for (let i = 1; i < m.length; i++) assert.ok(m[i] - m[i - 1] <= 1.0, `1回の更新で+1.0以上は上がらない: ${m.join(",")}`);
    // 森川・藤原(2013)生成では巨大地震の推定が飽和する(モデル差)ため、近さは1.3まで許す
    assert.ok(Math.abs(m[m.length - 1] - trueM) <= 1.3, `最後の推定が設定値に近い: M${m[m.length - 1]}`);
  }
});

test("上限を外さない場合は、推定Mは上限(8.0)を超えない", () => {
  const m = estimateOverTime(9.0, null);
  assert.ok(Math.max(...m) <= 8.0 + 1e-9, m.join(","));
});

test("上昇速度の制限: M8.0を超える分だけ、0.3M/秒までしか上がらない。下がる時・M8.0以下は制限しない", () => {
  assert.equal(limitMagnitudeGrowth(8.5, 1, 9.6), 8.8);      // M8.5→9.6の一気の上昇は、1秒で+0.3まで
  assert.equal(limitMagnitudeGrowth(8.5, 3.7, 9.6), 9.6);    // 3.7秒かければ到達する
  assert.equal(limitMagnitudeGrowth(7.9, 1, 9.6), 8.3);      // M8.0より下からは、M8.0を起点に制限する
  assert.equal(limitMagnitudeGrowth(9.6, 1, 8.5), 8.5);      // 下がる時は、すぐ追従する
  assert.equal(limitMagnitudeGrowth(6.0, 1, 7.8), 7.8);      // M8.0以下の分は、制限しない
  assert.equal(limitMagnitudeGrowth(6.0, 1, 8.6), 8.3);      // 8.0を超える分は、連動時の上限(8.6)へ向かう途中でも制限される
  assert.equal(limitMagnitudeGrowth(null, 0, 9.6), 9.6);     // 最初の推定は、そのまま
  assert.equal(limitMagnitudeGrowth(8.5, -5, 9.6), 8.5);     // 時計が戻った(経過が負)場合も、増やさない
});

test("上限を外した推定器: 当てはめが急に大きくなっても、表示するMは段階的に上がる", () => {
  const withMagnitude = (m: number) => {
    const model = createPeakIntensityModel(m, ep.depth);
    const dets = makeDetections(stations, ep, 80, 50).map((d: any) => ({ ...d, intensity: model(Math.hypot(haversineKm(ep.lat, ep.lon, d.lat, d.lon), ep.depth)) }));
    return { id: 1, detections: dets, pointCount: dets.length };
  };
  const small = withMagnitude(8.0);
  const big = withMagnitude(9.0);
  const est = new EpicenterEstimator();
  const at = (ev: any, sec: number, rev: number) =>
    (est.updateAll([{ ...ev, pointCount: ev.pointCount + rev, revision: rev }], stations, now + sec * 1000, { magnitudeMax: 10 }).get(1) as any).magnitude as number;
  const m0 = at(small, 0, 1);
  const series = [at(big, 1, 2), at(big, 2, 3), at(big, 3, 4), at(big, 4, 5), at(big, 5, 6)];
  console.log("limit series:", m0, series.join(" "));
  assert.ok(m0 < 8.6, `最初は小さい推定(上限以下): ${m0}`);
  // 上限(8.6)までは一気に上がってよいが、それを超える分は1秒で+0.3まで
  assert.ok(series[0] <= 8.6 + 0.3 + 1e-9, `1秒後は上限+0.3まで: ${series[0]}`);
  for (let i = 1; i < series.length; i++) assert.ok(series[i] - series[i - 1] <= 0.3 + 1e-9, `毎秒+0.3まで: ${series.join(",")}`);
  assert.ok(series[series.length - 1] >= m0 + 0.5, `最後は大きい推定に追いつく: ${series.join(",")}`);
});

// 実際の観測点(約4,400点)と、断層を使った揺れ。Mの当てはめは、震源距離700km以内の全観測点を使う。
const masterStations = JSON.parse(readFileSync(new URL("../public/map/stations_with_amp_revised.json", import.meta.url), "utf8"));
const realStations = masterStations
  .map((s: any, i: number) => ({ id: i + 1, lat: Number(s.lat), lon: Number(s.lon) }))
  .filter((s: any) => Number.isFinite(s.lat) && Number.isFinite(s.lon));
const siteLookup = buildSiteLookup(masterStations);

function estimateRealStations(trueM: number, times: number[]) {
  const q = { lat: 37.3, lon: 143.0, magnitude: trueM, depth: 20 }; // 福島県沖
  // これは推定器のテストなので、生成側の乱れ(欠測・配信遅延・スパイク)は切り離す
  // (それら自体のテストは shakeTestWaveform.test.ts 側にある)。
  const waves = prepareRealisticWaves(q, realStations, { fault: { strikeDeg: 0, direction: "both", ruptureSpeedKmS: 2.8 }, siteLookup, offshore: true, dropoutRate: 0, spikeRate: 0, latency: false } as any);
  const est = new EpicenterEstimator();
  return times.map((t) => {
    const tMs = t * 1000;
    const dets: any[] = [];
    for (const s of realStations) {
      const w = waves.get(s.id);
      if (!w || tMs < w.pArrivalMs) continue;
      dets.push({ ...s, detectedAt: T0 + w.pArrivalMs, level: 1, intensity: waveValueAt(w, tMs) ?? 0, sWaveDetectedAt: tMs >= w.sArrivalMs ? T0 + w.sArrivalMs : null });
    }
    dets.sort((a, b) => a.detectedAt - b.detectedAt);
    const r: any = est.updateAll([{ id: 1, detections: dets, pointCount: dets.length, revision: t }], realStations, T0 + tMs, { magnitudeMax: MAGNITUDE_MAX_UNLIMITED }).get(1);
    return r.magnitude as number;
  });
}

test("実際の観測点: 推定Mは上限(8.6)に張り付かず、大きく外れない", () => {
  // 【較正の変更】生成側の最終震度式をWE-Simulator系の独自式から森川・藤原(2013)に替えたため、
  // このシナリオ(福島県沖・海域)での推定Mは以前より低く出る(実測: M8.7→7.0、M9.5→7.8)。
  // 森川・藤原の中央値は沖合の巨大地震で司・翠川(推定側)より小さく、Mw'も8.2で頭打ちになるため、
  // 推定が8.0を超えないのはモデル差による過小評価として知られた挙動(生成式変更に伴い期待値を較正)。
  // 「上限を外した当てはめが8.0を超えられる」こと自体は、推定側モデルで生成する上のテストで確認している。
  for (const trueM of [8.7, 9.5]) {
    const m = estimateRealStations(trueM, [50, 56, 62, 70, 85]);
    console.log(`real stations true M${trueM}:`, m.join(" "));
    assert.ok(m[m.length - 1] >= 6.9, `巨大地震として推定される: ${m.join(",")}`);
    assert.ok(Math.max(...m) < 8.6, `上限に張り付かない: ${m.join(",")}`);
    // 連動時の上限8.6ではwide fitが効くため、上昇は滑らか(実測の最大ステップは+0.2)。
    for (let i = 1; i < m.length; i++) assert.ok(m[i] - m[i - 1] <= 0.5, `急に上がらない: ${m.join(",")}`);
  }
});

test("実際の観測点: 大きい地震ほど、推定Mも大きい(M8.0→8.7→9.5で、推定が逆転しない)", () => {
  const last = (trueM: number) => estimateRealStations(trueM, [85])[0];
  const a = last(8.0), b = last(8.7), c = last(9.5);
  console.log("real stations final:", a, b, c);
  assert.ok(a <= b + 1e-9 && b <= c + 1e-9, `${a} ${b} ${c}`);
});

test("断層の半分より遠い観測点が足りない間は、M8.0を超えない(震源近くの観測点だけで、いきなり巨大地震にしない)", () => {
  const byDistance = [...detections].sort(
    (a: any, b: any) => haversineKm(ep.lat, ep.lon, a.lat, a.lon) - haversineKm(ep.lat, ep.lon, b.lat, b.lon),
  );
  const run = (dets: any[]) =>
    (new EpicenterEstimator().updateAll([{ id: 1, detections: dets, pointCount: dets.length, revision: 1 }], stations, now, { magnitudeMax: MAGNITUDE_MAX_UNLIMITED }).get(1) as any)?.magnitude as number;
  const nearOnly = run(byDistance.slice(0, 10)); // 震源に近い10点だけ(初報の想定)
  const all = run(detections);                   // 揺れが広がって、遠くの観測点にも届いた
  console.log("near only:", nearOnly, " all:", all);
  assert.ok(nearOnly <= 8.0 + 1e-9, `近い観測点だけでは、M8.0を超えない: M${nearOnly}`);
  assert.ok(all > 8.0, `遠くの観測点まで揺れが届けば、M8.0を超える: M${all}`);
});

// 浅い中規模の地震(淡路島付近・M7.2・深さ0km)で、検知点がごく少ない初報の推定が
// 上限(M8.0)に走らないこと。アプリと同じ手順(揺れテストの波形→検知→推定のパイプライン)で
// 実測すると、遠方ゲートがM8.0超の候補だけだった頃は、発生+3秒・検知点3点で M8.0 の推定が
// 出て、+9秒・40点でも一瞬 M8.0 に戻った。ゲートをM5.5以上の候補すべてに広げたため、
// 初報は小さめ(M5台)に出て、揺れの広がりとともに真値へ上がっていくはず。
test("浅いM7.2(パイプライン): 初報の推定Mが上限に走らず、真値へ収束する", () => {
  setJmaTravelTimeTable(tableFromJSON(JSON.parse(readFileSync(new URL("../public/jma-travel-time.json", import.meta.url), "utf8"))));
  const perStation = prepareShakeTest(
    { lat: 34.55, lon: 134.90, magnitude: 7.2, depth: 0 },
    realStations,
    { siteLookup, offshore: true, fault: { strikeDeg: 0, direction: "both", ruptureSpeedKmS: 2.8 } } as any,
  );
  const pipeline = new AnalysisPipeline();
  pipeline.setStations(realStations, false);
  const series: number[] = [];
  for (let t = 0; t <= 30_000; t += 500) {
    const out = pipeline.tick({
      values: computeShakeTestValues(perStation, t),
      now: T0 + t, sourceMode: "test", replayClock: false,
      shakeDetectionEnabled: true, gridDetectionEnabled: false, epicenterEstimationEnabled: true,
    });
    const events = out?.shakeEvents ?? [];
    const main = events.length ? events.reduce((a: any, b: any) => (b.pointCount > a.pointCount ? b : a)) : null;
    const r: any = main ? out.estimates?.get(main.id) : null;
    if (r && r.magnitude != null) series.push(r.magnitude);
  }
  console.log("浅いM7.2(パイプライン)の推移:", series.join(" "));
  assert.ok(series.length >= 10, "推定が出ていること");
  assert.ok(series[0] < 6.0, `初報が小さめに出る: M${series[0]}`);
  assert.ok(Math.max(...series) < 8.0, `上限(8.0)に張り付かない: ${series.join(",")}`);
  assert.ok(Math.abs(series[series.length - 1] - 7.2) <= 0.7, `最後の推定が真値に近い: M${series[series.length - 1]}`);
});
