// 観測点の計測震度・最大加速度(PGA)の表示用変換(純粋関数)。
// 地震月報ナビ由来の詳細カード(resolvedPointsのinstrumentalIntensity / pgaGal)を
// 地図の色・一覧の並びに使うためのもの。Reactに依存しないので単体テストできる。

// 計測震度(連続値)→震度階級キー。気象庁の計測震度→震度階級の換算表
// (colorSchemes.jsのintensityValueToKeyと同じ境界)。値が無い/数でない場合はnull。
export function instrumentalToIntensityKey(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0.5) return "0";
  if (value < 1.5) return "1";
  if (value < 2.5) return "2";
  if (value < 3.5) return "3";
  if (value < 4.5) return "4";
  if (value < 5.0) return "5-";
  if (value < 5.5) return "5+";
  if (value < 6.0) return "6-";
  if (value < 6.5) return "6+";
  return "7";
}

// 最大加速度(PGA, gal)の色分け。桁が広い(0.1〜数千gal)ので対数スケールの
// 区間に分ける。震度配色(青→緑→黄→橙→赤の多色)と混同しないよう、
// 紫→マゼンタ→暗赤の単系統グラデーションにする。
// 各区間は [下限(含む), 色]。最後の区間は上限なし。
export const PGA_COLOR_BINS = [
  [0, "#D7CCE8"],     // 1gal未満
  [1, "#B39DDB"],     // 1〜3
  [3, "#9575CD"],     // 3〜10
  [10, "#7E57C2"],    // 10〜30
  [30, "#5E35B1"],    // 30〜100
  [100, "#8E24AA"],   // 100〜300
  [300, "#C2185B"],   // 300〜1000
  [1000, "#B71C1C"],  // 1000以上
];

// PGAが属する区間の番号(0始まり)。値が無い/負/数でない場合は-1。
export function pgaBinIndex(pgaGal) {
  if (typeof pgaGal !== "number" || !Number.isFinite(pgaGal) || pgaGal < 0) return -1;
  let idx = 0;
  for (let i = 0; i < PGA_COLOR_BINS.length; i++) {
    if (pgaGal >= PGA_COLOR_BINS[i][0]) idx = i;
  }
  return idx;
}

// PGAの表示色。値が無い場合はnull(呼び出し側で「データなし」の扱いにする)。
export function pgaColor(pgaGal) {
  const idx = pgaBinIndex(pgaGal);
  return idx < 0 ? null : PGA_COLOR_BINS[idx][1];
}

// 凡例の目盛り(gal)。対数スケールの代表値。
export const PGA_LEGEND_TICKS = [1, 10, 100, 1000];

// 計測震度の表示文字列(小数1桁)。値が無ければnull。
export function formatInstrumental(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value.toFixed(1);
}

// 最大加速度の表示文字列。100gal以上は整数、それ未満は小数1桁(末尾の.0は落とす)。
export function formatPga(pgaGal) {
  if (typeof pgaGal !== "number" || !Number.isFinite(pgaGal) || pgaGal < 0) return null;
  if (pgaGal >= 100) return String(Math.round(pgaGal));
  const s = pgaGal.toFixed(1);
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

// 階層表示のグループ定義(大きい順)。
// 計測震度は震度階級相当のキー、最大加速度はPGA_COLOR_BINSの区間番号を
// 大きい順に並べたもの。ラベルは区間の範囲(gal)。
export const INSTRUMENTAL_GROUP_KEYS = ["7", "6+", "6-", "5+", "5-", "4", "3", "2", "1", "0"];
export const PGA_GROUP_LABELS = [
  "1 gal未満",      // 区間0: 0〜1
  "1〜3 gal",       // 区間1
  "3〜10 gal",      // 区間2
  "10〜30 gal",     // 区間3
  "30〜100 gal",    // 区間4
  "100〜300 gal",   // 区間5
  "300〜1000 gal",  // 区間6
  "1000 gal以上",   // 区間7
];

// 観測点を階層表示用にグループ分けする。
// 戻り値: {
//   groups: [{ key, count, prefs: [{ pref, count, points }] }], // 大きい順、空グループは含めない
//   missing: [値が無い観測点],
//   total: 値がある観測点数,
// }
// keyは計測震度なら震度階級キー("7"〜"0")、最大加速度なら区間番号(7〜0の数値)。
// グループ内の都道府県は、その都道府県の最大値が大きい順。観測点は値の大きい順。
export function groupStationMetricPoints(points, mode) {
  const isPga = mode === "pga";
  const field = isPga ? "pgaGal" : "instrumentalIntensity";
  const order = isPga
    ? PGA_COLOR_BINS.map((_, i) => PGA_COLOR_BINS.length - 1 - i)
    : INSTRUMENTAL_GROUP_KEYS;
  const byKey = new Map(order.map(k => [k, []]));
  const missing = [];
  for (const p of points || []) {
    const v = p?.[field];
    if (typeof v !== "number" || !Number.isFinite(v) || (isPga && v < 0)) {
      missing.push(p);
      continue;
    }
    const key = isPga ? pgaBinIndex(v) : instrumentalToIntensityKey(v);
    if (key == null || !byKey.has(key)) missing.push(p);
    else byKey.get(key).push(p);
  }
  const groups = [];
  let total = 0;
  for (const key of order) {
    const pts = byKey.get(key);
    if (!pts || pts.length === 0) continue;
    pts.sort((a, b) => b[field] - a[field]);
    total += pts.length;
    // 都道府県ごとにまとめる。ptsが値の大きい順なので、都道府県の出現順=
    // その都道府県の最大値が大きい順になる。
    const prefs = [];
    const prefIndex = new Map();
    for (const p of pts) {
      const pref = p.pref ?? null;
      if (!prefIndex.has(pref)) {
        prefIndex.set(pref, prefs.length);
        prefs.push({ pref, count: 0, points: [] });
      }
      const entry = prefs[prefIndex.get(pref)];
      entry.points.push(p);
      entry.count++;
    }
    groups.push({ key, count: pts.length, prefs });
  }
  return { groups, missing, total };
}

// 観測点一覧に計測震度/最大加速度のデータが1件でもあるか(切替セグメントの表示条件)。
export function hasStationMetric(points, mode) {
  if (!Array.isArray(points)) return false;
  const field = mode === "pga" ? "pgaGal" : "instrumentalIntensity";
  return points.some(p => typeof p?.[field] === "number" && Number.isFinite(p[field]));
}

// 観測点チップの2行目(区切り「・」単位の断片)を折り返す行分け。
// widths: 各断片の幅(px)、maxWidth: 1行の最大幅、gap: 断片間の余白。
// 戻り値: { lines: [[断片index...], ...], width: 最長行の幅 }
// maxWidthに収まる最小の行数で、最長行が最も短くなる分け方を選ぶ
// (箱の幅を最長行に合わせ、左右の無駄な余白を無くすため)。
// 断片1つがmaxWidthを超える場合はその断片だけの行にし、widthはmaxWidthで頭打ち。
export function balanceChipLines(widths, maxWidth, gap = 4) {
  const n = widths?.length ?? 0;
  if (n === 0) return { lines: [], width: 0 };
  const lineWidth = (from, to) => { // [from, to)
    let w = 0;
    for (let i = from; i < to; i++) w += widths[i] + (i > from ? gap : 0);
    return w;
  };
  // 最小行数(貪欲法で求まる)
  let minLines = 1, cur = widths[0];
  for (let i = 1; i < n; i++) {
    if (cur + gap + widths[i] <= maxWidth) cur += gap + widths[i];
    else { minLines++; cur = widths[i]; }
  }
  // minLines行に分ける全ての分け方から最長行が最小のものを選ぶ(断片は数個なので総当たり)
  let best = null;
  const breaks = [];
  const search = (start, linesLeft) => {
    if (linesLeft === 1) {
      const cand = [...breaks, n];
      let max = 0, from = 0;
      for (const to of cand) { max = Math.max(max, lineWidth(from, to)); from = to; }
      if (!best || max < best.max) best = { max, breaks: cand };
      return;
    }
    // 残りの行に最低1断片ずつ残す
    for (let to = start + 1; to <= n - (linesLeft - 1); to++) {
      breaks.push(to);
      search(to, linesLeft - 1);
      breaks.pop();
    }
  };
  search(0, minLines);
  const lines = [];
  let from = 0;
  for (const to of best.breaks) {
    lines.push(Array.from({ length: to - from }, (_, k) => from + k));
    from = to;
  }
  return { lines, width: Math.min(best.max, maxWidth) };
}
