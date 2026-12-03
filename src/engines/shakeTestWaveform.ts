/**
 * shakeTestWaveform.ts
 * ------------------------------------------------------------
 * 「地震検知テスト」用の、より現実的な地震動(最終震度・地盤増幅・走時・時間波形)のモデル。
 *
 * 【出典】
 *  - 最終震度の式は、森川・藤原(2013)の地震動予測式(計測震度の式、M9まで適用可)を用いる
 *    (peakIntensityAt)。係数は原論文の表どおりで、地震タイプ(地殻内/プレート間/プレート内)で
 *    切り替える。以前使っていたWE-Simulator系の独自式(検証されていない簡易式)は廃止した。
 *  - 走時は、アプリに読み込み済みのJMA2001走時表(jmaTravelTime.ts)があればそれを使い、
 *    無ければ従来の定速(P6.5/S3.8 km/s)にフォールバックする。
 *  - 有限断層の考え方はWE-Simulator(https://github.com/itachi-kun-itc/WE-Simulator)を参考にした。
 *    コードは転記せず、式と考え方をこのリポジトリ用に書き直している(WE-Simulatorにライセンス表記が無いため)。
 *  - 揺れが収まる過程(減衰)と、平常時の揺らぎは、WE-Simulatorにはない部分で、MeteoQuake独自の暫定モデル。
 *  - 実況に寄せた要素として、観測点の欠測・配信遅延・非地震性のスパイクノイズも生成する
 *    (prepareRealisticWavesのimpairments相当オプション)。
 *
 * 【震源推定側のモデルとは別】
 * 震源推定(epicenterEstimation.ts)が使う距離減衰式・走時(shakeTestSimulation.tsのcalcPeakIntensity、
 * P_WAVE_SPEED_KM_S/S_WAVE_SPEED_KM_S)は変更しない。テスト波形だけを現実的にすることで、推定が
 * 「実際とは少し違うモデル」で解くことになり、実際の運用に近い誤差が出る(これが狙い)。
 *
 * 【残差とノイズ基線(実データに寄せた追加)】
 *  - 最終震度の残差は、GMPEの残差分解にならって3成分に分ける(イベント項=その地震全体の
 *    一様な偏り、観測点項=地盤補正で説明できない観測点ごとの癖(地震が変わっても固定)、
 *    都度項=地震×観測点ごとの揺らぎ)。合計σは計測震度で約0.52(下の定数参照)。
 *    以前は観測点固定の±0.1一様分布だけで、実運用よりはるかに綺麗に決まって見えていた。
 *  - 平常時の値(ノイズ基線)は観測点ごとに違う。実況スナップショット(静穏時、全1,727点)では
 *    床(-3.0)に張り付くのは63%だけで、18%は-2以上・最大0.4まで上がる。S-netは静かで
 *    89%が床付近。この分布に合わせて観測点ごとに基線を持たせる(stationBaselineIntensity)。
 */

import { getJmaTravelTimeTable, lookupJmaTravelTime } from "./jmaTravelTime";

// ── 走時のフォールバック速度(JMA2001走時表が読み込まれていない環境用) ──
export const WAVE_P_KM_S = 6.5;
export const WAVE_S_KM_S = 3.8;
const FINITE_FAULT_MIN_M = 6.6;        // このM以上は有限断層(小震源に分割)で扱う
const FAULT_SAMPLE_MAX_INTERVALS = 16;
const FAULT_SAMPLE_MIN_SPACING_KM = 12;
export const DEFAULT_RUPTURE_SPEED_KM_S = 2.8;
const SITE_SEARCH_MAX_KM = 40; // 観測点から、これより遠い気象庁観測点の地盤値は使わない

// 減衰は2成分(速い成分と、遅い成分)の和。遅い成分の重みと、時間スケールの倍率。
const TAIL_SLOW_WEIGHT = 0.4;
const TAIL_SLOW_SCALE = 3.5;

// 揺れが届く前の平常値(shindoColorScale.tsの配色スケール下限に合わせる)
export const WAVE_BASELINE_INTENSITY = -3.0;

// ── 残差の3成分(計測震度単位のσ) ──
// GMPE(司・翠川、森川・藤原など)の残差分解で典型的な大きさを、log10(PGV)のσから
// 計測震度へ換算(震度 ≒ 1.72 × log10(PGV) の傾き)して丸めた値。
// 合計σ = sqrt(0.25² + 0.30² + 0.35²) ≒ 0.52。
export const RESIDUAL_EVENT_SIGMA = 0.25;   // イベント項: その地震の全観測点に共通の偏り
export const RESIDUAL_STATION_SIGMA = 0.30; // 観測点項: 観測点ごとに固定の癖
export const RESIDUAL_WITHIN_SIGMA = 0.35;  // 都度項: 地震×観測点ごとの揺らぎ
// 残差は±3σで頭打ちにする(外れ値で震度が跳ねすぎないように)。
const RESIDUAL_CLAMP_SIGMA = 3;

// ── ノイズ基線の分布(実況スナップショット静穏時1,727点の実測に合わせた値) ──
// 床(-3.0)に張り付く割合と、床から浮く場合の浮き幅(指数分布の平均・上限)。
const BASELINE_FLOOR_FRACTION = 0.61;        // 強震モニタ: 実測0.607
const BASELINE_OFFSET_MEAN = 1.05;           // 強震モニタ: 実測平均1.05
const BASELINE_OFFSET_MAX = 3.4;             // 強震モニタ: 実測最大3.4(基線の最大は0.4)
const BASELINE_FLOOR_FRACTION_SNET = 0.89;   // S-net: 実測0.887(海底は静か)
const BASELINE_OFFSET_MEAN_SNET = 0.4;       // S-net: 実測平均0.37
const BASELINE_OFFSET_MAX_SNET = 1.5;        // S-net: 実測最大1.5

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

// 文字列から安定した[0,1)の値を作る(FNV-1a)。同じ観測点なら、毎回同じ揺らぎになる。
export function stableUnit(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

// 2つの[0,1)から標準正規分布の値を1つ作る(Box-Muller)。±3で頭打ち。
function stableGaussian(keyA: string, keyB: string): number {
  const u1 = Math.max(stableUnit(keyA), 1e-9);
  const u2 = stableUnit(keyB);
  const g = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return clamp(g, -RESIDUAL_CLAMP_SIGMA, RESIDUAL_CLAMP_SIGMA);
}

/** 残差の3成分。prepareRealisticWavesが地震・観測点ごとに決める(同じ入力なら毎回同じ)。 */
export interface ResidualTerms { event: number; station: number; within: number }

/**
 * 残差の3成分を求める。
 *  - event: seed(地震)だけで決まる。全観測点に同じ値が乗り、その地震全体が強め/弱めに出る。
 *  - station: 観測点だけで決まる。地震が変わっても同じ観測点には同じ癖が残る。
 *  - within: seed×観測点で決まる。その組み合わせ限りの揺らぎ。
 * sigmasで各σ(計測震度単位)を差し替えられる(0にすればその成分は消える)。
 */
export function residualTerms(
  seed: string, stationId: number | string,
  sigmas: { event?: number; station?: number; within?: number } = {},
): ResidualTerms {
  const id = String(stationId);
  const term = (g: number, sigma: number | undefined, fallback: number) => {
    const v = g * (sigma ?? fallback);
    return v === 0 ? 0 : v; // -0を0にそろえる
  };
  return {
    event: term(stableGaussian(`${seed}:ev1`, `${seed}:ev2`), sigmas.event, RESIDUAL_EVENT_SIGMA),
    station: term(stableGaussian(`${id}:s2s1`, `${id}:s2s2`), sigmas.station, RESIDUAL_STATION_SIGMA),
    within: term(stableGaussian(`${seed}:${id}:w1`, `${seed}:${id}:w2`), sigmas.within, RESIDUAL_WITHIN_SIGMA),
  };
}

/**
 * 観測点のノイズ基線(平常時の震度相当値)。実況スナップショットの静穏時分布に合わせ、
 * 多くの観測点は床(-3.0)だが、一部は恒常的に浮いている。観測点ごとに固定(毎回同じ)。
 * source が "snet" の観測点は海底で静かなため、浮く割合・幅ともに小さい。
 */
export function stationBaselineIntensity(stationId: number | string, source?: string | null): number {
  const id = String(stationId);
  const snet = source === "snet";
  const floorFraction = snet ? BASELINE_FLOOR_FRACTION_SNET : BASELINE_FLOOR_FRACTION;
  if (stableUnit(`${id}:base`) < floorFraction) return WAVE_BASELINE_INTENSITY;
  const mean = snet ? BASELINE_OFFSET_MEAN_SNET : BASELINE_OFFSET_MEAN;
  const max = snet ? BASELINE_OFFSET_MAX_SNET : BASELINE_OFFSET_MAX;
  const offset = Math.min(-Math.log(1 - stableUnit(`${id}:baseOff`)) * mean, max);
  return WAVE_BASELINE_INTENSITY + offset;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function destinationPoint(lat: number, lon: number, bearingDeg: number, distKm: number) {
  const d = distKm / 6371;
  const br = bearingDeg * Math.PI / 180;
  const la1 = lat * Math.PI / 180;
  const lo1 = lon * Math.PI / 180;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(br));
  const lo2 = lo1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return { lat: la2 * 180 / Math.PI, lon: ((lo2 * 180 / Math.PI + 540) % 360) - 180 };
}

/* ───────── 地盤増幅 ───────── */

// ARV(最大速度の増幅度)とAVS30(地表から30mまでの平均S波速度)から、計測震度への補正値(-0.45〜+0.75)を求める。
// ARVは対数で効かせ(控えめに)、AVS30が小さい(柔らかい)ほど上乗せする。深部の厚さのデータは無いため含めない。
// ※最終震度の計算は森川・藤原(2013)に移行し、地盤は式内のGs項(AVS30)で扱うため、
// この関数はピーク計算には使わなくなった。互換のため残している。
export function siteAmplification(site: { arv?: number; avs?: number } | null | undefined): number {
  if (!site) return 0;
  const arv = site.arv;
  const avs = site.avs;
  const velocity = Number.isFinite(arv) && (arv as number) > 0 ? clamp(1.05 * Math.log10(arv as number), -0.35, 0.62) : 0;
  const soft = Number.isFinite(avs) && (avs as number) > 0 ? clamp((420 - (avs as number)) / 360, -0.28, 0.45) : 0;
  return clamp(velocity + soft * 0.45, -0.45, 0.75);
}

export interface SiteValue { arv: number; avs: number; distKm: number }

// 気象庁観測点マスタ(stations_with_amp_revised.json)から、最寄りの観測点の地盤値を引く関数を作る。
// 40km以内に観測点が無ければnull(補正なし)。
export function buildSiteLookup(master: any[] | null | undefined): (lat: number, lon: number) => SiteValue | null {
  const CELL = 0.25; // 度
  const grid = new Map<string, { lat: number; lon: number; arv: number; avs: number }[]>();
  for (const s of master || []) {
    const lat = Number(s.lat), lon = Number(s.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const key = `${Math.floor(lat / CELL)},${Math.floor(lon / CELL)}`;
    const arr = grid.get(key) || [];
    arr.push({ lat, lon, arv: Number(s.ARV), avs: Number(s.AVS30) });
    grid.set(key, arr);
  }
  return (lat, lon) => {
    const ci = Math.floor(lat / CELL), cj = Math.floor(lon / CELL);
    let best: { arv: number; avs: number; distKm: number } | null = null;
    for (let di = -2; di <= 2; di++) {
      for (let dj = -2; dj <= 2; dj++) {
        for (const s of grid.get(`${ci + di},${cj + dj}`) || []) {
          const km = haversineKm(lat, lon, s.lat, s.lon);
          if (km <= SITE_SEARCH_MAX_KM && (!best || km < best.distKm)) best = { arv: s.arv, avs: s.avs, distKm: km };
        }
      }
    }
    return best;
  };
}

/* ───────── 最終震度(ピーク値): 森川・藤原(2013) ───────── */

// 断層長(km)。M6.6未満は点震源として扱う(0)。
export function ruptureLengthKm(magnitude: number): number {
  if (magnitude < FINITE_FAULT_MIN_M) return 0;
  return clamp(Math.pow(10, -2.44 + 0.59 * magnitude), 0, 520);
}

/** 地震タイプ。森川・藤原(2013)は地殻内/プレート間/プレート内で係数(b・c)が変わる。 */
export type RealisticEventType = "crustal" | "interplate" | "intraslab";

// 森川・藤原(2013)の計測震度式の係数(原論文の表どおり)。
//   I/2 = a*(Mw'-16)^2 + b_k*X + c_k - log10(X + d*10^(0.5*Mw')) + Gd + Gs
//   Mw' = min(Mw, 8.2)、X = 断層最短距離(km)、k = 地震タイプ
//   Gd = pd * log10(max(Dlmin, D1400) / 300)   … 深部地盤(Vs=1400m/s層の深さD1400[m])
//   Gs = ps * log10(min(Vsmax, AVS30) / 350)   … 浅部地盤(AVS30)
// 異常震域項(火山フロントからの距離が必要)と、フィリピン海プレート内浅部の補正項(PH)は、
// 必要な地理データが無いため省略している。
const MF2013 = {
  a: -0.0321, d: 0.005078,
  b: { crustal: -0.003736, interplate: -0.003320, intraslab: -0.004195 },
  c: { crustal: 6.9301, interplate: 6.9042, intraslab: 7.2975 },
  pd: 0.032214, dlMinM: 320, d0M: 300,
  ps: -0.756496, vsMax: 1200, v0: 350,
} as const;

export interface PeakIntensityOptions {
  avs30?: number | null;            // 観測点のAVS30(m/s)。あれば浅部地盤補正Gsを入れる
  eventType?: RealisticEventType;   // 省略時は地殻内
  d1400m?: number | null;           // Vs=1400m/s層上面の深さ(m)。省略時はDlmin扱い(Gd≒0)
}

/**
 * 断層最短距離(km)・Mから、その観測点の最終的な計測震度(ピーク値)を森川・藤原(2013)で求める。
 * Mは気象庁マグニチュードとして受け、宇津(1982)でMwへ換算してから式に入れる(推定側の
 * 司・翠川モデルと同じ換算)。断層最短距離Xは、最寄りの小震源までの震源距離で代用している
 * (断層面の形状を持たないため。深さ方向の分だけ大きめに出る近似)。
 * 下限は0に丸めない(遠方で平常値を下回る観測点を、「揺れが届かない」として除くため)。上限は7。
 */
export function peakIntensityAt(magnitude: number, faultDistKm: number, opts: PeakIntensityOptions = {}): number {
  const mw = Math.min(magnitude - 0.171, 8.2); // 宇津(1982): Mj→Mw。Mw'の上限8.2も同時に適用
  const type = opts.eventType ?? "crustal";
  const x = Math.max(0, faultDistKm);
  const half = MF2013.a * (mw - 16) ** 2
    + MF2013.b[type] * x + MF2013.c[type]
    - Math.log10(x + MF2013.d * Math.pow(10, 0.5 * mw));
  const gd = MF2013.pd * Math.log10(Math.max(MF2013.dlMinM, opts.d1400m ?? MF2013.dlMinM) / MF2013.d0M);
  const avs = opts.avs30;
  const gs = Number.isFinite(avs) && (avs as number) > 0
    ? MF2013.ps * Math.log10(Math.min(MF2013.vsMax, Math.max(10, avs as number)) / MF2013.v0)
    : 0;
  return Math.min(2 * (half + gd + gs), 7);
}

/* ───────── 有限断層 ───────── */

export interface FaultSpec {
  strikeDeg: number;                            // 断層の走向(北から時計回り、度)
  direction: "forward" | "backward" | "both";  // 破壊の進む向き(震源=破壊開始点)
  ruptureSpeedKmS: number;                      // 破壊伝播速度
}
export const DEFAULT_FAULT: FaultSpec = { strikeDeg: 0, direction: "both", ruptureSpeedKmS: DEFAULT_RUPTURE_SPEED_KM_S };

export interface SourceSample { lat: number; lon: number; delaySec: number }

// 震源(破壊開始点)を通る走向の線上に、小震源を並べる。破壊の遅れ = 開始点からの距離 ÷ 破壊速度。
// M6.6未満、または断層指定なしの場合は、震源1点(遅れ0)。
export function faultSamples(quake: { lat: number; lon: number; magnitude: number }, fault?: FaultSpec | null): SourceSample[] {
  const origin: SourceSample = { lat: quake.lat, lon: quake.lon, delaySec: 0 };
  const length = ruptureLengthKm(quake.magnitude);
  if (!fault || length <= 0) return [origin];
  const speed = clamp(fault.ruptureSpeedKmS || DEFAULT_RUPTURE_SPEED_KM_S, 0.5, 4);
  let intervals = clamp(Math.round(length / FAULT_SAMPLE_MIN_SPACING_KM), 1, FAULT_SAMPLE_MAX_INTERVALS);
  let from = 0, to = length;
  if (fault.direction === "backward") { from = -length; to = 0; }
  if (fault.direction === "both") { from = -length / 2; to = length / 2; if (intervals % 2 === 1) intervals += 1; }
  const out: SourceSample[] = [];
  for (let i = 0; i <= intervals; i++) {
    const along = from + ((to - from) * i) / intervals;
    const p = along === 0 ? { lat: quake.lat, lon: quake.lon } : destinationPoint(quake.lat, quake.lon, along > 0 ? fault.strikeDeg : fault.strikeDeg + 180, Math.abs(along));
    out.push({ lat: p.lat, lon: p.lon, delaySec: Math.abs(along) / speed });
  }
  return out;
}

/* ───────── 観測点ごとの時間波形 ───────── */

export interface WaveProfile {
  model: "realistic";
  peak: number;          // 最終震度(その観測点の最高値)
  pLevel: number;        // P波の段階(初期微動)で到達する震度
  pArrivalMs: number;
  sArrivalMs: number;
  riseMs: number;        // S波到達から、ピークまでの立ち上がり時間
  strongMs: number;      // ピーク付近(強い揺れ)が続く時間
  tailMs: number;        // 強い揺れの後、減衰の時間スケール
  endMs: number;         // ほぼ平常値に戻る時刻(テスト開始からの経過)
  surge: number;         // 主動の急な立ち上がりで、先に届く割合(0.84〜0.97)
  fluctAmp: number;      // ピーク後の揺れの強弱(複数ピーク)の深さ
  fluctPeriodMs: number;
  noiseAmp: number;      // 観測点ごとの小さな揺らぎ
  noisePhase1: number; noisePhase2: number; noisePeriod1Ms: number; noisePeriod2Ms: number;
  baseline: number;      // この観測点のノイズ基線(平常時の値。既定はWAVE_BASELINE_INTENSITY)
  residual: ResidualTerms; // 最終震度に乗った残差の内訳(検証・表示用)
  spike?: NoiseSpike;    // 非地震性のスパイクノイズ(あれば。P波到達前にも現れる)
}

/** 非地震性の単発ノイズ(機器の瞬間的な跳ねなど)。基線からampだけ、durationMsの間盛り上がる。 */
export interface NoiseSpike { startMs: number; durationMs: number; amp: number }

export interface WaveInput {
  stationId: number | string;
  magnitude: number;
  hypoKm: number;          // 最も近い小震源までの震源距離
  pSec: number;            // P波到達(最も早い小震源から)
  sSec: number;            // S波到達(最も早い小震源から)
  sLastSec: number;        // 最も遅い小震源のS波到達(有限断層の継続時間の延長に使う)
  site: { arv?: number; avs?: number } | null;
  offshore: boolean;
  baseline?: number;        // ノイズ基線の上書き(省略時はstationBaselineIntensityで決める)
  source?: string | null;   // 観測点の種別("snet"等。基線の分布を変える)
  residual?: ResidualTerms; // 残差(省略時は残差なし。prepareRealisticWavesは必ず計算して渡す)
  eventType?: RealisticEventType; // 地震タイプ(森川・藤原2013の係数切替。省略時は地殻内)
}

// 観測点1つ分の波形パラメータを作る。揺れが届かない観測点(最終震度が平常値以下)はnull。
export function buildWaveProfile(input: WaveInput): WaveProfile | null {
  const { stationId, magnitude: M, hypoKm, site } = input;
  const u = (k: string) => stableUnit(`${stationId}:${k}`);
  // 式では説明できない揺れのばらつきは、残差の3成分(イベント項+観測点項+都度項)で与える。
  // 以前の「観測点固定の±0.1一様分布」は観測点項の一部でしかなく、実測の残差(σ≒0.52)より大幅に小さかった。
  const residual: ResidualTerms = input.residual ?? { event: 0, station: 0, within: 0 };
  const baseline = input.baseline ?? stationBaselineIntensity(stationId, input.source);
  const peak = Math.min(
    peakIntensityAt(M, hypoKm, { avs30: site?.avs, eventType: input.eventType })
    + residual.event + residual.station + residual.within, 7);
  // 届かない観測点の判定は、その観測点自身の基線と比べる(基線が高い観測点では弱い揺れはノイズに埋もれる)。
  if (peak <= baseline) return null;

  const avs = site?.avs;
  const soft = Number.isFinite(avs) && (avs as number) > 0 ? clamp((420 - (avs as number)) / 360, -0.28, 0.45) : 0;
  const soft01 = clamp(soft / 0.45, 0, 1);

  // P波の段階: 最終震度に対する割合(大きいM・柔らかい地盤ほど大きい)。上限は約2.4(震源が近いと約3.0)。
  // 最低でも0.5(記録に残る程度)。ただし、最終震度を超えない。
  const share = clamp(0.30 + 0.035 * (M - 5) + 0.08 * soft, 0.22, 0.52);
  const cap = 2.4 + 0.6 * clamp(1 - hypoKm / 60, 0, 1);
  const pLevel = peak < 0 ? peak : Math.max(Math.min(peak * share, cap), Math.min(peak, 0.5));

  // 到達時刻(観測点ごとの小さなずれを加える)
  let pArrivalMs = input.pSec * 1000 + (u("p") - 0.5) * 300;
  let sArrivalMs = input.sSec * 1000 + (u("s") - 0.5) * 400;
  pArrivalMs = Math.max(0, pArrivalMs);
  sArrivalMs = Math.max(pArrivalMs + 200, sArrivalMs);

  // S波の立ち上がり: 遠いほど・柔らかいほど・大きなMほど長い。
  const riseMs = clamp(1100 + 13 * hypoKm + 500 * soft01 + 150 * Math.max(M - 6, 0), 1000, 5500);
  // 揺れの継続時間(秒): Mが大きいほど長く、最終震度が大きいほど長い(大きな揺れほど長く続き、収まるまでも長くかかる)。
  // 有限断層では、小震源のS波が着く時間差の分だけ延びる。沖合は長め。距離そのものの影響は小さい。
  // Mへの依存は緩やかにしてある: 小〜中規模でも、震源近くの揺れは散乱(コーダ)のため
  // ある程度の時間続く。以前の式(14+15*(M-5), 下限8秒)では、M4〜5級だと継続時間が
  // 10秒足らずになり、ピークから数秒で半分以下まで落ちて「減衰が速すぎる」見え方だった。
  const spreadSec = clamp((input.sLastSec - input.sSec) * 0.5, 0, 60);
  const intensityFactor = 0.65 + 0.19 * clamp(peak, 0, 7); // 最終震度0で0.65倍、2.6で約1.15倍、5で1.6倍、7で約2.0倍
  const durationSec = (clamp(22 + 11 * (M - 5), 14, 120) + clamp(0.05 * hypoKm, 0, 12) + spreadSec)
    * intensityFactor * (input.offshore ? 1.2 : 1);
  const strongMs = durationSec * 1000 * 0.3;   // ピーク付近の強い揺れが続く時間
  const tailMs = (durationSec * 1000) / 2.9;   // その後の減衰の時間スケール(大きな揺れほど、収まるまでが長い)
  // 終了: 自分の基線との差が約0.4まで戻った時(2成分のうち遅い成分で見積もる)。揺れが大きいほど、そこまで戻るのに長くかかる。
  const endEnv = clamp(0.4 / (peak - baseline), 0.005, 0.1);
  const endMs = sArrivalMs + riseMs + strongMs + tailMs * TAIL_SLOW_SCALE * Math.log(TAIL_SLOW_WEIGHT / endEnv);

  return {
    model: "realistic",
    peak, pLevel, pArrivalMs, sArrivalMs, riseMs, strongMs, tailMs, endMs,
    surge: 0.84 + 0.13 * u("surge"),
    fluctAmp: 0.025 + 0.008 * clamp(M - 5, 0, 3) + (input.offshore ? 0.01 : 0),
    fluctPeriodMs: 2500 + 3500 * u("fp"),
    // 平常時の揺らぎは、基線が高い(=普段からうるさい)観測点ほど大きい。
    noiseAmp: 0.03 + 0.05 * Math.max(0, baseline - WAVE_BASELINE_INTENSITY),
    noisePhase1: u("n1") * 2 * Math.PI, noisePhase2: u("n2") * 2 * Math.PI,
    noisePeriod1Ms: 3000 + 4000 * u("np1"), noisePeriod2Ms: 900 + 1400 * u("np2"),
    baseline,
    residual,
  };
}

// 経過時間(ms)での観測点の値。P波がまだ届いていなければundefined(=データなし)。
// ただしスパイクノイズは地震とは無関係に現れるため、P波到達前でも値を返す(誤検知の材料になる)。
export function waveValueAt(st: WaveProfile, elapsedMs: number): number | undefined {
  let spikeValue: number | undefined;
  if (st.spike) {
    const t = elapsedMs - st.spike.startMs;
    if (t >= 0 && t <= st.spike.durationMs) {
      const bump = Math.sin(Math.PI * (t / st.spike.durationMs)) ** 2;
      spikeValue = (st.baseline ?? WAVE_BASELINE_INTENSITY) + st.spike.amp * bump;
    }
  }
  const base = st.baseline ?? WAVE_BASELINE_INTENSITY;
  const noise = st.noiseAmp * (
    0.6 * Math.sin((2 * Math.PI * elapsedMs) / st.noisePeriod1Ms + st.noisePhase1) +
    0.4 * Math.sin((2 * Math.PI * elapsedMs) / st.noisePeriod2Ms + st.noisePhase2)
  );
  let level: number; // 平常値からの絶対値(ノイズを加える前)
  if (elapsedMs < st.pArrivalMs) {
    // P波到達前: データなしではなく、その観測点の平常値(基線)を返す。
    // 地図上で全観測点が常時表示され、波が届いた点から色が変わっていく(実際の強震モニタと同じ)。
    level = base;
  } else if (elapsedMs < st.sArrivalMs) {
    // P波〜S波: 素早い立ち上がり(約0.7秒)と、S波前の緩やかな上昇の合成
    const gap = Math.max(1, st.sArrivalMs - st.pArrivalMs);
    const u = (elapsedMs - st.pArrivalMs) / gap;
    const onset = clamp(700 / gap, 0.03, 0.3);
    const frac = 0.6 * smooth(u / onset) + 0.4 * Math.pow(u, 1.6);
    level = base + (st.pLevel - base) * frac;
  } else {
    const tau = elapsedMs - st.sArrivalMs;
    if (tau < st.riseMs) {
      // S波の立ち上がり: 主動の急な立ち上がり(surgeまで)のあと、ゆるやかにピークへ
      const r = tau / st.riseMs;
      const shape = r < 0.4 ? st.surge * Math.sin((Math.PI / 2) * (r / 0.4)) : st.surge + (1 - st.surge) * smooth((r - 0.4) / 0.6);
      level = st.pLevel + (st.peak - st.pLevel) * shape;
    } else {
      const tc = tau - st.riseMs;
      // 強い揺れの間は包絡が1。その後、2成分(速い・遅い)で減衰して平常値へ。
      let env = 1;
      if (tc > st.strongMs) {
        const x = (tc - st.strongMs) / st.tailMs;
        env = (1 - TAIL_SLOW_WEIGHT) * Math.exp(-x) + TAIL_SLOW_WEIGHT * Math.exp(-x / TAIL_SLOW_SCALE);
      }
      // 複数のピーク(揺れの強弱)。ピークの瞬間(tc=0)は強弱の谷でなく、最大。
      // 周期の異なる2つの強弱を重ねて、規則的になりすぎないようにする(tc=0では両方0 → ピークの瞬間は最大)
      const w = 0.5 - 0.5 * (0.6 * Math.cos((2 * Math.PI * tc) / st.fluctPeriodMs) + 0.4 * Math.cos((2 * Math.PI * tc) / (st.fluctPeriodMs * 0.62)));
      level = base + (st.peak - base) * env * (1 - st.fluctAmp * w);
    }
  }
  // 平常値の床(-3.0)を下回らないようにする。基線が床ちょうどの観測点では、揺らぎで
  // 値が床を出入りし、地図の表示しきい値(-3.0)をまたいで点が点滅してしまうため。
  // 実際の強震モニタの値も、この尺度では-3.0が下限になる。
  const value = Math.max(level + noise, WAVE_BASELINE_INTENSITY);
  return spikeValue != null ? Math.max(value, spikeValue) : value;
}

/* ───────── 観測点一覧への適用 ───────── */

export interface RealisticOptions {
  fault?: FaultSpec | null;                                         // M6.6以上で有効
  siteLookup?: ((lat: number, lon: number) => SiteValue | null) | null; // 観測点の地盤値
  offshore?: boolean;                                               // 震央が海域か(継続時間を延ばす)
  seed?: string;                                                    // 地震の種(残差のイベント項・都度項を決める。省略時は震源情報から作る)
  residualSigmas?: { event?: number; station?: number; within?: number }; // 残差σの差し替え(全て0で残差なし)
  baselineByStation?: Map<number | string, number> | null;          // 観測点ごとのノイズ基線の実値(あれば優先)
  noiseBaseline?: boolean;                                          // falseで基線を全点一律-3.0に戻す(較正・回帰テスト用)
  eventType?: RealisticEventType;                                   // 地震タイプ(省略時は地殻内)
  // ── 実況の乱れ(欠測・遅延・ノイズ)。いずれもseedと観測点で決定的に決まる ──
  dropoutRate?: number;                                             // 欠測する観測点の割合(既定0.02。0で無効)
  latency?: { baseMs?: number; meanMs?: number; maxMs?: number } | false; // 観測点ごとの配信遅延(既定 base400ms+指数分布 平均600ms、上限3000ms。falseで無効)
  spikeRate?: number;                                               // イベント中にスパイクノイズが出る観測点の割合(既定0.0007。0で無効)
}

export const DEFAULT_DROPOUT_RATE = 0.02;
export const DEFAULT_SPIKE_RATE = 0.0007; // 0.07%: 地図上で跳ねる点が目立たない頻度に調整

// 揺れが届かない観測点に、平常値だけのプロフィールを付けるための最小プロフィール。
// 到達時刻は無限大にしてあるため、検知・推定に渡す値には決して含まれず、
// 地図表示(includePreArrival)でのみ平常値として出る。終了時刻は0で、テストの
// 終了判定(isShakeTestFinished)を引き延ばさない。
function baselineOnlyProfile(stationId: number | string, baseline: number, residual: ResidualTerms): WaveProfile {
  const u = (k: string) => stableUnit(`${stationId}:${k}`);
  return {
    model: "realistic",
    peak: baseline, pLevel: baseline,
    pArrivalMs: Infinity, sArrivalMs: Infinity,
    riseMs: 1, strongMs: 0, tailMs: 800,
    endMs: 0,
    surge: 0.9, fluctAmp: 0, fluctPeriodMs: 3000,
    noiseAmp: 0.03 + 0.05 * Math.max(0, baseline - WAVE_BASELINE_INTENSITY),
    noisePhase1: u("n1") * 2 * Math.PI, noisePhase2: u("n2") * 2 * Math.PI,
    noisePeriod1Ms: 3000 + 4000 * u("np1"), noisePeriod2Ms: 900 + 1400 * u("np2"),
    baseline, residual,
  };
}

// 揺れが届かない観測点に、スパイクだけのプロフィールを付けるための最小プロフィール。
// 本体の揺れは基線のまま(peak=baseline)で、スパイクの時間帯だけ値が盛り上がる。
function spikeOnlyProfile(stationId: number | string, baseline: number, residual: ResidualTerms, spike: NoiseSpike): WaveProfile {
  const u = (k: string) => stableUnit(`${stationId}:${k}`);
  return {
    model: "realistic",
    peak: baseline, pLevel: baseline,
    pArrivalMs: spike.startMs, sArrivalMs: spike.startMs,
    riseMs: 1, strongMs: 0, tailMs: 800,
    endMs: spike.startMs + spike.durationMs + 5000,
    surge: 0.9, fluctAmp: 0, fluctPeriodMs: 3000,
    noiseAmp: 0.03 + 0.05 * Math.max(0, baseline - WAVE_BASELINE_INTENSITY),
    noisePhase1: u("n1") * 2 * Math.PI, noisePhase2: u("n2") * 2 * Math.PI,
    noisePeriod1Ms: 3000 + 4000 * u("np1"), noisePeriod2Ms: 900 + 1400 * u("np2"),
    baseline, residual, spike,
  };
}

export function prepareRealisticWaves(
  quake: { lat: number; lon: number; magnitude: number; depth: number },
  stations: { id: number | string; lat: number; lon: number; source?: string | null }[],
  options: RealisticOptions = {},
): Map<number | string, WaveProfile> {
  const samples = faultSamples(quake, options.fault ?? null);
  // 地震の種: 同じ震源情報なら同じ残差(再現性)、震源が変わればイベント項・都度項も変わる。
  const seed = options.seed ?? `q:${quake.lat.toFixed(4)},${quake.lon.toFixed(4)},${quake.magnitude},${quake.depth}`;
  // 走時: JMA2001走時表が読み込まれていればそちらを優先し、引けない地点だけ定速に落とす。
  const travelTable = getJmaTravelTimeTable();
  const dropoutRate = clamp(options.dropoutRate ?? DEFAULT_DROPOUT_RATE, 0, 1);
  const spikeRate = clamp(options.spikeRate ?? DEFAULT_SPIKE_RATE, 0, 1);
  const latencyOpt = options.latency === false ? null : {
    baseMs: options.latency?.baseMs ?? 400,
    meanMs: options.latency?.meanMs ?? 600,
    maxMs: options.latency?.maxMs ?? 3000,
  };
  const out = new Map<number | string, WaveProfile>();
  for (const s of stations) {
    const su = (k: string) => stableUnit(`${seed}:${s.id}:${k}`);
    // 欠測: その観測点はイベント中ずっとデータが来ない。
    if (su("drop") < dropoutRate) continue;
    // 配信遅延: 観測点ごとに固定(伝送路の差)。指数分布で、まれに大きく遅れる点がある。
    const latencyMs = latencyOpt == null ? 0
      : Math.min(latencyOpt.maxMs, latencyOpt.baseMs + (-Math.log(1 - su("lat"))) * latencyOpt.meanMs);
    // スパイクノイズ: 地震と無関係な単発の跳ね。遅延の分だけ観測も遅れて届く。
    let spike: NoiseSpike | undefined;
    if (su("spike") < spikeRate) {
      spike = {
        startMs: 3000 + su("spikeT") * 150000 + latencyMs,
        durationMs: 1500 + su("spikeD") * 2500,
        amp: 0.8 + su("spikeA") * 2.0,
      };
    }
    let hypoMin = Infinity, pMin = Infinity, sMin = Infinity, sMax = -Infinity;
    for (const src of samples) {
      const d = haversineKm(src.lat, src.lon, s.lat, s.lon);
      const hypo = Math.sqrt(d * d + quake.depth * quake.depth);
      hypoMin = Math.min(hypoMin, hypo);
      let pSec = src.delaySec + hypo / WAVE_P_KM_S;
      let sSec = src.delaySec + hypo / WAVE_S_KM_S;
      if (travelTable) {
        const tt = lookupJmaTravelTime(travelTable, d, quake.depth);
        if (tt) {
          pSec = src.delaySec + tt.pTimeSec;
          if (tt.sTimeSec != null) sSec = src.delaySec + tt.sTimeSec;
        }
      }
      pMin = Math.min(pMin, pSec);
      sMin = Math.min(sMin, sSec);
      sMax = Math.max(sMax, sSec);
    }
    const site = options.siteLookup ? options.siteLookup(s.lat, s.lon) : null;
    const baselineOverride = options.baselineByStation?.get(s.id);
    const baseline = baselineOverride != null
      ? clamp(baselineOverride, WAVE_BASELINE_INTENSITY, 1)
      : options.noiseBaseline === false ? WAVE_BASELINE_INTENSITY : stationBaselineIntensity(s.id, s.source ?? null);
    const residual = residualTerms(seed, s.id, options.residualSigmas ?? {});
    const profile = buildWaveProfile({
      stationId: s.id, magnitude: quake.magnitude, hypoKm: hypoMin,
      pSec: pMin, sSec: sMin, sLastSec: sMax, site, offshore: options.offshore === true,
      residual, baseline,
      source: s.source ?? null,
      eventType: options.eventType,
    });
    if (profile) {
      if (latencyMs > 0) {
        profile.pArrivalMs += latencyMs;
        profile.sArrivalMs += latencyMs;
        profile.endMs += latencyMs;
      }
      if (spike) profile.spike = spike;
      out.set(s.id, profile);
    } else if (spike) {
      // 揺れが届かない観測点でも、スパイクだけは観測される。
      out.set(s.id, spikeOnlyProfile(s.id, baseline, residual, spike));
    } else {
      // 揺れが届かない観測点: 観測自体は続いているので、平常値表示用に残す。
      out.set(s.id, baselineOnlyProfile(s.id, baseline, residual));
    }
  }
  return out;
}
