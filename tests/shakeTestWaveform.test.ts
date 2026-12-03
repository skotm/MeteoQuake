import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RESIDUAL_EVENT_SIGMA, RESIDUAL_STATION_SIGMA, RESIDUAL_WITHIN_SIGMA,
  WAVE_BASELINE_INTENSITY, buildSiteLookup, faultSamples, peakIntensityAt, prepareRealisticWaves, residualTerms, ruptureLengthKm,
  siteAmplification, stableUnit, stationBaselineIntensity, waveValueAt, buildWaveProfile, DEFAULT_FAULT,
} from "../src/engines/shakeTestWaveform";
import { computeShakeTestValues, isShakeTestFinished, prepareShakeTest } from "../src/engines/shakeTestSimulation";
import { setJmaTravelTimeTable, tableFromJSON } from "../src/engines/jmaTravelTime";
import { stationGrid } from "./helpers";

// 森川・藤原(2013)の計測震度式と、許容±0.01で一致すること(係数は原論文の表から手計算で検算)。
test("最終震度の式: 森川・藤原(2013)の計測震度式と一致(係数は原論文の表から手計算で検算)", () => {
  // I = 2*[ a*(Mw'-16)^2 + b*X + c - log10(X + d*10^(0.5*Mw')) + Gd + Gs ]、Mw = Mj-0.171、Mw'<=8.2
  assert.ok(Math.abs(peakIntensityAt(7.0, 10) - 5.657) < 0.01);
  assert.ok(Math.abs(peakIntensityAt(7.0, 200) - 2.310) < 0.01);
  assert.ok(Math.abs(peakIntensityAt(5.0, 20) - 3.043) < 0.01);
  // Mw'は8.2で頭打ち: M9とM9.5は同じ値になる(巨大地震の飽和)
  assert.equal(peakIntensityAt(9.0, 10), peakIntensityAt(9.5, 10));
  // 上限7(軟らかい地盤+至近距離)
  assert.equal(peakIntensityAt(8.0, 2, { avs30: 100 }), 7);
  // 遠方では0に丸めず、平常値を下回りうる(揺れが届かない観測点を除くため)
  assert.ok(peakIntensityAt(3.0, 600) < WAVE_BASELINE_INTENSITY + 3);
});

test("最終震度の式: AVS30の浅部地盤補正Gsと、地震タイプで係数が変わる", () => {
  // Gs = ps*log10(min(Vsmax, AVS30)/350): 軟らかい(150)ほど大きく、硬い(800)ほど小さい。差は約1.1
  const soft = peakIntensityAt(7.0, 50, { avs30: 150 });
  const hard = peakIntensityAt(7.0, 50, { avs30: 800 });
  assert.ok(Math.abs((soft - hard) - 1.10) < 0.05);
  // プレート内は地殻内より大きく出る(c3が大きい)。プレート間は地殻内とほぼ同じ
  assert.ok(peakIntensityAt(7.0, 50, { eventType: "intraslab" }) > peakIntensityAt(7.0, 50) + 0.5);
  assert.ok(Math.abs(peakIntensityAt(7.0, 50, { eventType: "interplate" }) - peakIntensityAt(7.0, 50)) < 0.1);
});

test("地盤増幅: ARV・AVS30から-0.45〜+0.75。データが無ければ補正なし", () => {
  assert.ok(Math.abs(siteAmplification({ arv: 1.44, avs: 260.2 }) - 0.366) < 0.01);
  assert.equal(siteAmplification(null), 0);
  assert.equal(siteAmplification({}), 0);
  assert.ok(siteAmplification({ arv: 100, avs: 80 }) <= 0.75);
  assert.ok(siteAmplification({ arv: 0.2, avs: 900 }) >= -0.45);
  assert.ok(siteAmplification({ arv: 2.0, avs: 150 }) > siteAmplification({ arv: 1.0, avs: 400 }));
});

test("断層長: M6.6未満は点震源(0)。M7で約49km、巨大地震は520kmで頭打ち", () => {
  assert.equal(ruptureLengthKm(6.5), 0);
  assert.ok(Math.abs(ruptureLengthKm(7.0) - 48.98) < 0.1);
  assert.equal(ruptureLengthKm(9.0), 520);
});

test("気象庁観測点の地盤値: 最寄りを返す。40kmより遠ければ補正なし(null)", () => {
  const master = [
    { lat: "35.00", lon: "139.00", ARV: "1.5", AVS30: "250" },
    { lat: "35.30", lon: "139.00", ARV: "0.8", AVS30: "600" },
  ];
  const look = buildSiteLookup(master);
  assert.equal(look(35.01, 139.0)!.arv, 1.5);
  assert.equal(look(35.28, 139.0)!.arv, 0.8);
  assert.equal(look(38.0, 142.0), null);
  assert.equal(buildSiteLookup([])(35, 139), null);
});

test("有限断層: M6.6未満は震源1点。M7.5(両側)は震源を中心に左右対称で、遅れは震源から遠いほど大きい", () => {
  assert.equal(faultSamples({ lat: 35, lon: 139, magnitude: 6.0 }, DEFAULT_FAULT).length, 1);
  assert.equal(faultSamples({ lat: 35, lon: 139, magnitude: 7.5 }, null).length, 1);
  const both = faultSamples({ lat: 35, lon: 139, magnitude: 7.5 }, { strikeDeg: 0, direction: "both", ruptureSpeedKmS: 2.8 });
  assert.ok(both.length >= 3 && both.length <= 17);
  assert.ok(both.some(s => s.delaySec === 0 && s.lat === 35));
  const lats = both.map(s => s.lat);
  assert.ok(Math.min(...lats) < 35 && Math.max(...lats) > 35);
  const far = both.reduce((a, b) => (Math.abs(b.lat - 35) > Math.abs(a.lat - 35) ? b : a));
  assert.ok(far.delaySec > 15 && far.delaySec < 20); // 断層長約97kmの片側約48km ÷ 2.8km/s ≒ 17秒
  const fwd = faultSamples({ lat: 35, lon: 139, magnitude: 7.5 }, { strikeDeg: 90, direction: "forward", ruptureSpeedKmS: 2.8 });
  assert.ok(fwd.every(s => s.lon >= 139 - 1e-9)); // 走向90度(東)へ進む
  const bwd = faultSamples({ lat: 35, lon: 139, magnitude: 7.5 }, { strikeDeg: 90, direction: "backward", ruptureSpeedKmS: 2.8 });
  assert.ok(bwd.every(s => s.lon <= 139 + 1e-9));
});

const quake = { lat: 36.0, lon: 139.7, magnitude: 6.3, depth: 20 };
const stations = stationGrid(36.0, 139.7, 9, 0.12);

test("波形: 同じ入力なら毎回同じ(観測点ごとの揺らぎは固定)", () => {
  const a = prepareRealisticWaves(quake, stations);
  const b = prepareRealisticWaves(quake, stations);
  for (const [id, st] of a) {
    assert.deepEqual(st, b.get(id));
    assert.equal(waveValueAt(st, 12345), waveValueAt(b.get(id)!, 12345));
  }
  assert.equal(stableUnit("x"), stableUnit("x"));
  assert.notEqual(stableUnit("x"), stableUnit("y"));
});

test("波形: P波の前は平常値(基線+揺らぎ)。P波の段階は弱く、S波の後にピークへ立ち上がり、その後は平常値近くまで減衰する", () => {
  const waves = prepareRealisticWaves(quake, stations);
  const st = [...waves.values()].find(w => w.peak > 3)!;
  assert.ok(st);
  const beforeP = waveValueAt(st, st.pArrivalMs - 1)!;
  assert.ok(Math.abs(beforeP - st.baseline) <= st.noiseAmp + 1e-9, "到達前は基線±揺らぎの範囲");
  const justBeforeS = waveValueAt(st, st.sArrivalMs - 1)!;
  assert.ok(justBeforeS < st.peak - 0.5, "P波の段階はピークより十分に弱い");
  assert.ok(justBeforeS < 3.2, "P波の段階の震度は約2.4〜3.0までに収まる(ノイズ込み)");
  const atPeak = waveValueAt(st, st.sArrivalMs + st.riseMs)!;
  assert.ok(Math.abs(atPeak - st.peak) < 0.1, `立ち上がりの終わりでピークに達する(${atPeak} vs ${st.peak})`);
  const late = waveValueAt(st, st.endMs)!;
  assert.ok(late < WAVE_BASELINE_INTENSITY + 0.6, `終了時刻には平常値近くに戻る(${late})`);
  // 観測全体で、ピーク(+ノイズ)を大きくは超えない
  let max = -Infinity;
  for (let t = st.pArrivalMs; t <= st.endMs; t += 100) max = Math.max(max, waveValueAt(st, t)!);
  assert.ok(max <= st.peak + st.noiseAmp + 0.01);
  assert.ok(max >= st.peak - 0.1);
});

test("波形: 強い揺れの間の強弱(揺らぎ)は小さい。ピーク付近では、ピークから大きく外れない", () => {
  const waves = prepareRealisticWaves(quake, stations);
  const st = [...waves.values()].find(w => w.peak > 3)!;
  const t0 = st.sArrivalMs + st.riseMs;
  const samples: number[] = [];
  for (let t = t0; t <= t0 + st.strongMs; t += 250) samples.push(waveValueAt(st, t)!);
  const range = Math.max(...samples) - Math.min(...samples);
  assert.ok(range > 0.02, `強弱はある(幅${range.toFixed(2)})`);
  assert.ok(range < 0.45, `強弱は小さい(幅${range.toFixed(2)})`);
  assert.ok(st.fluctAmp <= 0.06);
  assert.ok(st.noiseAmp <= 0.03);
});

test("波形: 最終震度が大きい観測点ほど、強い揺れが長く続き、収まるまでの減衰も長い", () => {
  const waves = prepareRealisticWaves(quake, stations);
  const list = [...waves.values()].filter(w => w.peak > 0.5).sort((a, b) => a.peak - b.peak);
  const weak = list[0], strong = list[list.length - 1];
  assert.ok(strong.peak > weak.peak + 1.5);
  assert.ok(strong.strongMs > weak.strongMs, "強い揺れの継続");
  assert.ok(strong.tailMs > weak.tailMs, "減衰の時間スケール");
  assert.ok(strong.endMs - strong.sArrivalMs > weak.endMs - weak.sArrivalMs, "収まるまでの全体");
});

test("波形: 大きな揺れは、収まるまでが十分に長い(M6.3の震度4程度で1分以上、M7.5の震度6程度で数分)", () => {
  const sec = (q: any, minPeak: number, maxPeak: number, opt = {}) => {
    const w = [...prepareRealisticWaves(q, stations, opt).values()].find(x => x.peak >= minPeak && x.peak < maxPeak)!;
    // 最大値の半分(平常値からの差)まで下がる時刻と、ほぼ平常値に戻る時刻
    let tHalf = 0;
    for (let t = w.sArrivalMs + w.riseMs; t <= w.endMs; t += 250) {
      if (waveValueAt(w, t)! < WAVE_BASELINE_INTENSITY + (w.peak - WAVE_BASELINE_INTENSITY) / 2) { tHalf = t; break; }
    }
    return { fromPeakToHalf: (tHalf - (w.sArrivalMs + w.riseMs)) / 1000, total: (w.endMs - w.sArrivalMs) / 1000 };
  };
  const m63 = sec({ ...quake, magnitude: 6.3 }, 3.8, 4.6);
  assert.ok(m63.total > 90, `M6.3・震度4程度の全体(${m63.total.toFixed(0)}秒)`);
  assert.ok(m63.fromPeakToHalf > 15, `M6.3・ピークから半分まで(${m63.fromPeakToHalf.toFixed(0)}秒)`);
  const m75 = sec({ ...quake, magnitude: 7.5 }, 5.5, 6.5, { fault: { strikeDeg: 0, direction: "both", ruptureSpeedKmS: 2.8 } });
  assert.ok(m75.total > 240, `M7.5・震度6程度の全体(${m75.total.toFixed(0)}秒)`);
});

test("波形: 遠い観測点ほどS波の立ち上がりが長く、Mが大きいほど揺れが長く続く", () => {
  const near = prepareRealisticWaves(quake, stations);
  const arr = [...near.entries()].map(([id, w]) => ({ id, w })).filter(x => x.w.peak > 1);
  const sorted = arr.sort((a, b) => a.w.sArrivalMs - b.w.sArrivalMs);
  assert.ok(sorted[sorted.length - 1].w.riseMs > sorted[0].w.riseMs);
  const bigger = prepareRealisticWaves({ ...quake, magnitude: 7.3 }, stations);
  const id = sorted[0].id;
  const dur = (w: any) => w.endMs - w.sArrivalMs;
  assert.ok(dur(bigger.get(id)) > dur(near.get(id)!));
});

test("地盤: 柔らかく増幅の大きい地盤の観測点は、同じ距離でも震度が大きい", () => {
  // 同じ観測点idで比べ、残差・基線の影響を揃えたうえで地盤だけの差を見る
  const st = { id: 1, lat: 36.5, lon: 139.7 };
  const soft = prepareRealisticWaves(quake, [st], { siteLookup: () => ({ arv: 2.0, avs: 150, distKm: 1 }) });
  const hard = prepareRealisticWaves(quake, [st], { siteLookup: () => ({ arv: 0.7, avs: 700, distKm: 1 }) });
  assert.ok(soft.get(1)!.peak > hard.get(1)!.peak + 0.4);
});

test("揺れが届かない観測点は、解析には出ず、地図表示でのみ平常値が出る。弱い地震で全国に広がらない", () => {
  const far = [{ id: 1, lat: 43.0, lon: 141.3 }];
  const waves = prepareRealisticWaves({ lat: 33.0, lon: 130.0, magnitude: 2.5, depth: 10 }, far);
  assert.equal(waves.size, 1); // 平常値表示用のプロフィールは残る
  assert.equal(computeShakeTestValues(waves, 60_000).size, 0); // 解析(検知・推定)には出ない
  const display = computeShakeTestValues(waves, 60_000, { includePreArrival: true });
  assert.equal(display.size, 1);
  assert.ok(Math.abs(display.get(1)! - WAVE_BASELINE_INTENSITY) <= 0.1);
});

test("波形: 値は平常値の床(-3.0)を下回らない(到達前・減衰後も点滅しない)", () => {
  const waves = prepareRealisticWaves(quake, stations, { dropoutRate: 0, spikeRate: 0, latency: false });
  for (const st of waves.values()) {
    for (let t = 0; t <= st.endMs; t += 997) {
      const v = waveValueAt(st, t)!;
      assert.ok(v >= WAVE_BASELINE_INTENSITY - 1e-9, `t=${t}で床を下回った: ${v}`);
    }
  }
});

test("computeShakeTestValues: 到達前の観測点は既定では含めず、includePreArrivalで平常値が入る", () => {
  const waves = prepareRealisticWaves(quake, stations, { dropoutRate: 0, spikeRate: 0, latency: false });
  const analysis = computeShakeTestValues(waves, 0);
  assert.equal(analysis.size, 0); // 開始直後はまだどこにも届いていない
  const display = computeShakeTestValues(waves, 0, { includePreArrival: true });
  assert.equal(display.size, waves.size); // 表示用は全観測点に平常値
  for (const v of display.values()) assert.ok(v < 1, "平常値は検知・判定の閾値より十分低い");
});

test("継続時間: 小〜中規模(M4.5)でも震源近くでは揺れがすぐには収まらない", () => {
  // 以前の式では継続時間が10秒足らずで、ピークから数秒で半分以下まで落ちていた。
  const w = buildWaveProfile({
    stationId: 42, magnitude: 4.5, hypoKm: 25,
    pSec: 25 / 6.8, sSec: 25 / 3.9, sLastSec: 25 / 3.9,
    site: { avs: 400 }, offshore: false, baseline: -3,
    residual: { event: 0, station: 0, within: 0 },
  })!;
  assert.ok(w.strongMs >= 5000, `強い揺れの継続 ${w.strongMs}ms`);
  assert.ok(w.endMs - w.sArrivalMs >= 30000, `収まるまで ${(w.endMs - w.sArrivalMs) / 1000}秒`);
});

test("有限断層(M7.5): 断層の延長上にある観測点では、小震源が時間差で着くため揺れの継続が長くなる", () => {
  const q = { lat: 35.0, lon: 139.0, magnitude: 7.5, depth: 20 };
  const st = [{ id: 7, lat: 35.8, lon: 139.0 }]; // 走向0度(北)の延長上。断層の北端(約35.43度)から約41km
  const point = prepareRealisticWaves(q, st);
  const fault = prepareRealisticWaves(q, st, { fault: { strikeDeg: 0, direction: "both", ruptureSpeedKmS: 2.8 } });
  assert.ok(fault.get(7)!.endMs - fault.get(7)!.sArrivalMs > point.get(7)!.endMs - point.get(7)!.sArrivalMs);
  assert.ok(fault.get(7)!.sArrivalMs < point.get(7)!.sArrivalMs + 1000); // 近い小震源が先に着く
  assert.ok(fault.get(7)!.peak >= point.get(7)!.peak - 0.01); // 断層上では、点震源より近い距離で評価される
});

test("残差: 3成分の役割(イベント項は全点共通・観測点項は地震が変わっても固定・都度項は組み合わせ限り)", () => {
  const a = residualTerms("seed-A", 42);
  const b = residualTerms("seed-A", 43);
  assert.equal(a.event, b.event, "イベント項は同じ地震の全観測点で共通");
  const c = residualTerms("seed-B", 42);
  assert.equal(a.station, c.station, "観測点項は地震が変わっても同じ観測点で固定");
  assert.notEqual(a.event, c.event, "イベント項は地震ごとに変わる");
  assert.notEqual(a.within, c.within, "都度項は地震×観測点の組み合わせで変わる");
  const zero = residualTerms("seed-A", 42, { event: 0, station: 0, within: 0 });
  assert.deepEqual(zero, { event: 0, station: 0, within: 0 });
});

test("残差: 大量サンプルでの各成分のばらつきが、設定したσと合う(合計σ≒0.52)", () => {
  const sd = (xs: number[]) => { const m = xs.reduce((p, q) => p + q, 0) / xs.length; return Math.sqrt(xs.reduce((p, q) => p + (q - m) ** 2, 0) / xs.length); };
  const N = 2000;
  const ev: number[] = [], st: number[] = [], wi: number[] = [];
  for (let i = 0; i < N; i++) {
    ev.push(residualTerms(`seed-${i}`, 1).event);
    const r = residualTerms("seed-fixed", i + 1);
    st.push(r.station); wi.push(r.within);
  }
  assert.ok(Math.abs(sd(ev) - RESIDUAL_EVENT_SIGMA) < 0.05, `イベント項σ=${sd(ev).toFixed(2)}`);
  assert.ok(Math.abs(sd(st) - RESIDUAL_STATION_SIGMA) < 0.05, `観測点項σ=${sd(st).toFixed(2)}`);
  assert.ok(Math.abs(sd(wi) - RESIDUAL_WITHIN_SIGMA) < 0.05, `都度項σ=${sd(wi).toFixed(2)}`);
});

test("残差: イベント項だけを効かせると、地震ごとのピークのずれが全観測点で同じ量になる", () => {
  const opt = (seed: string) => ({ seed, residualSigmas: { event: RESIDUAL_EVENT_SIGMA, station: 0, within: 0 }, noiseBaseline: false });
  const a = prepareRealisticWaves(quake, stations, opt("event-A"));
  const b = prepareRealisticWaves(quake, stations, opt("event-B"));
  const diffs = [...a.keys()].filter(id => b.has(id)).map(id => a.get(id)!.peak - b.get(id)!.peak);
  assert.ok(diffs.length > 10);
  assert.ok(Math.max(...diffs) - Math.min(...diffs) < 1e-9, "ずれは全点で一様");
});

test("残差: 全成分0+基線一律なら、ピークは式の値そのもの(較正・回帰用)", () => {
  const clean = prepareRealisticWaves(quake, stations, { residualSigmas: { event: 0, station: 0, within: 0 }, noiseBaseline: false });
  for (const [, w] of clean) assert.equal(w.baseline, WAVE_BASELINE_INTENSITY);
  assert.ok(clean.size > 0);
});

test("ノイズ基線: 実況スナップショットの静穏時分布と合う(床の割合・最大・S-netは静か)", () => {
  const N = 2000;
  const land: number[] = [], snet: number[] = [];
  for (let i = 1; i <= N; i++) { land.push(stationBaselineIntensity(i)); snet.push(stationBaselineIntensity(i, "snet")); }
  const floor = (xs: number[]) => xs.filter(v => v === WAVE_BASELINE_INTENSITY).length / xs.length;
  assert.ok(Math.abs(floor(land) - 0.61) < 0.05, `陸の床割合=${floor(land).toFixed(2)}(実測0.607)`);
  assert.ok(Math.abs(floor(snet) - 0.89) < 0.05, `S-netの床割合=${floor(snet).toFixed(2)}(実測0.887)`);
  assert.ok(Math.max(...land) <= 0.4 + 1e-9, "陸の基線の最大は実測どおり0.4");
  assert.ok(Math.max(...snet) <= -1.5 + 1e-9, "S-netの基線の最大は実測どおり-1.5");
  // 同じ観測点なら毎回同じ基線
  assert.equal(stationBaselineIntensity(7), stationBaselineIntensity(7));
});

test("ノイズ基線: 実値の上書き(baselineByStation)が効き、波形は自分の基線へ戻る", () => {
  const sts = [{ id: 5, lat: 36.02, lon: 139.72 }];
  const waves = prepareRealisticWaves(quake, sts, { baselineByStation: new Map([[5, -1.2]]) });
  const w = waves.get(5)!;
  assert.equal(w.baseline, -1.2);
  const late = waveValueAt(w, w.endMs)!;
  assert.ok(Math.abs(late - (-1.2)) < 0.6, `終了時は自分の基線近くに戻る(${late})`);
  assert.ok(w.noiseAmp > 0.03, "基線が高い観測点ほど平常時の揺らぎが大きい");
});

test("生成器: 既定は現実的なモデル。終了判定は、全観測点が平常値に戻るまで。簡易モデルも選べる", () => {
  const per = prepareShakeTest(quake, stations);
  const any = [...per.values()][0];
  assert.equal(any.model, "realistic");
  const values = computeShakeTestValues(per, 20000);
  assert.ok(values.size > 0);
  assert.equal(isShakeTestFinished(per, 5000), false);
  const lastEnd = Math.max(...[...per.values()].map((w: any) => w.endMs));
  assert.equal(isShakeTestFinished(per, lastEnd + 3001), true);
  const simple = prepareShakeTest(quake, stations, { model: "simple" });
  assert.equal([...simple.values()][0].model, undefined);
  assert.ok(computeShakeTestValues(simple, 20000).size > 0);
});

test("走時: JMA2001走時表が読み込まれていればそちらを使い、無ければ定速に落ちる", () => {
  const quake = { lat: 35, lon: 138, magnitude: 7, depth: 0 };
  const stations = [{ id: 1, lat: 35, lon: 138.9 }]; // 震央距離 約82km
  const clean = { dropoutRate: 0, spikeRate: 0, latency: false as const, residualSigmas: { event: 0, station: 0, within: 0 } };
  try {
    // 偽の走時表: P = 震央距離/10 + 深さ*0.1 秒(深さ0なので82km→8.2秒)。定速(震源距離/6.5=12.6秒)と明確に違う値にする
    setJmaTravelTimeTable(tableFromJSON({
      distances: [0, 200], depths: [0, 100],
      pTimesSec: [0, 20, 10, 30], sTimesSec: [0, 36, 18, 54],
    }));
    const withTable = prepareRealisticWaves(quake, stations, clean).get(1)!;
    assert.ok(Math.abs(withTable.pArrivalMs - 8200) < 300, `走時表のP到達を使う: ${withTable.pArrivalMs}`);
  } finally {
    setJmaTravelTimeTable(null);
  }
  const without = prepareRealisticWaves(quake, stations, clean).get(1)!;
  assert.ok(Math.abs(without.pArrivalMs - (82.05 / 6.5) * 1000) < 600, `定速にフォールバック: ${without.pArrivalMs}`);
});

test("欠測・遅延: dropoutRate=1で全点欠測、遅延は到達を後ろへずらす", () => {
  const quake = { lat: 35, lon: 138, magnitude: 7, depth: 10 };
  const stations = stationGrid(35, 138, 3, 0.3);
  const dropped = prepareRealisticWaves(quake, stations, { dropoutRate: 1, spikeRate: 0 });
  assert.equal(dropped.size, 0);
  const noLatency = prepareRealisticWaves(quake, stations, { dropoutRate: 0, spikeRate: 0, latency: false });
  const withLatency = prepareRealisticWaves(quake, stations, { dropoutRate: 0, spikeRate: 0 });
  assert.equal(withLatency.size, noLatency.size);
  for (const [id, p] of withLatency) {
    const diff = p.pArrivalMs - noLatency.get(id)!.pArrivalMs;
    assert.ok(diff >= 400 && diff <= 3400, `遅延はbase400ms〜上限3000ms+揺らぎの範囲: ${diff}`);
  }
});

test("スパイク: P波到達前にも現れ、揺れが届かない観測点にもスパイクだけのプロフィールが付く", () => {
  const quake = { lat: 35, lon: 138, magnitude: 7, depth: 10 };
  const near = { id: 1, lat: 35.1, lon: 138 };
  const per = prepareRealisticWaves(quake, [near], { dropoutRate: 0, spikeRate: 0, latency: false });
  const prof = per.get(1)!;
  prof.spike = { startMs: 1000, durationMs: 2000, amp: 2.0 };
  // P波到達(pArrivalは数秒)より前の、スパイクの山の頂点で値が返る
  assert.ok(prof.pArrivalMs > 2000);
  const v = waveValueAt(prof, 2000)!;
  assert.ok(Math.abs(v - (prof.baseline + 2.0)) < 0.01, `スパイク頂点: ${v}`);
  // 遠方の観測点(揺れなし)でもスパイク率100%ならプロフィールが付き、ピークは基線のまま
  const far = { id: 2, lat: 40, lon: 145 };
  const per2 = prepareRealisticWaves(quake, [far], { dropoutRate: 0, spikeRate: 1, latency: false });
  const spikeOnly = per2.get(2)!;
  assert.ok(spikeOnly.spike);
  assert.equal(spikeOnly.peak, spikeOnly.baseline);
  const mid = spikeOnly.spike!.startMs + spikeOnly.spike!.durationMs / 2;
  assert.ok(waveValueAt(spikeOnly, mid)! >= spikeOnly.baseline + spikeOnly.spike!.amp * 0.95);
});

test("S-net基線: 実況フィードのsourceが伝わり、海底観測点は床に張り付く割合が高い", () => {
  const quake = { lat: 35, lon: 138, magnitude: 7, depth: 10 };
  const mk = (source: string) => Array.from({ length: 200 }, (_, i) => ({ id: i + 1, lat: 35 + (i % 20) * 0.05, lon: 138 + Math.floor(i / 20) * 0.05, source }));
  const opts = { dropoutRate: 0, spikeRate: 0, latency: false as const };
  const kmoni = prepareRealisticWaves(quake, mk("kmoni"), opts);
  const snet = prepareRealisticWaves(quake, mk("snet"), opts);
  const floorFrac = (m: ReadonlyMap<unknown, { baseline: number }>) => [...m.values()].filter((p) => p.baseline === WAVE_BASELINE_INTENSITY).length / m.size;
  assert.ok(floorFrac(snet) > 0.8, `S-net床割合: ${floorFrac(snet)}`);
  assert.ok(floorFrac(kmoni) < 0.72, `強震モニタ床割合: ${floorFrac(kmoni)}`);
});

test("走時(簡易モデル): JMA2001走時表が読み込まれていればそちらを使い、無ければ定速に落ちる", () => {
  const quake = { lat: 35, lon: 138, magnitude: 7, depth: 0 };
  const stations = [{ id: 1, lat: 35, lon: 138.9 }]; // 震央距離 約82km
  try {
    // 偽の走時表(realisticの走時テストと同じ): 深さ0では P=震央距離/10秒、S=震央距離*0.18秒
    setJmaTravelTimeTable(tableFromJSON({
      distances: [0, 200], depths: [0, 100],
      pTimesSec: [0, 20, 10, 30], sTimesSec: [0, 36, 18, 54],
    }));
    const withTable = prepareShakeTest(quake, stations, { model: "simple" }).get(1)!;
    assert.ok(Math.abs(withTable.pArrivalMs - 8200) < 300, `走時表のP到達を使う: ${withTable.pArrivalMs}`);
    assert.ok(Math.abs(withTable.sArrivalMs - 14760) < 600, `走時表のS到達を使う: ${withTable.sArrivalMs}`);
  } finally {
    setJmaTravelTimeTable(null);
  }
  const without = prepareShakeTest(quake, stations, { model: "simple" }).get(1)!;
  assert.ok(Math.abs(without.pArrivalMs - (82.05 / 6.8) * 1000) < 600, `定速にフォールバック: ${without.pArrivalMs}`);
});
