import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PGA_COLOR_BINS, PGA_GROUP_LABELS, PGA_LEGEND_TICKS, balanceChipLines,
  formatInstrumental, formatPga, groupStationMetricPoints, hasStationMetric,
  instrumentalToIntensityKey, pgaBinIndex, pgaColor,
} from "../src/app/stationMetric.js";

test("計測震度→震度階級キー: 気象庁の換算境界", () => {
  assert.equal(instrumentalToIntensityKey(-0.3), "0");
  assert.equal(instrumentalToIntensityKey(0.4), "0");
  assert.equal(instrumentalToIntensityKey(0.5), "1");
  assert.equal(instrumentalToIntensityKey(1.4), "1");
  assert.equal(instrumentalToIntensityKey(1.5), "2");
  assert.equal(instrumentalToIntensityKey(2.5), "3");
  assert.equal(instrumentalToIntensityKey(3.5), "4");
  assert.equal(instrumentalToIntensityKey(4.4), "4");
  assert.equal(instrumentalToIntensityKey(4.5), "5-");
  assert.equal(instrumentalToIntensityKey(4.9), "5-");
  assert.equal(instrumentalToIntensityKey(5.0), "5+");
  assert.equal(instrumentalToIntensityKey(5.4), "5+");
  assert.equal(instrumentalToIntensityKey(5.5), "6-");
  assert.equal(instrumentalToIntensityKey(5.9), "6-");
  assert.equal(instrumentalToIntensityKey(6.0), "6+");
  assert.equal(instrumentalToIntensityKey(6.4), "6+");
  assert.equal(instrumentalToIntensityKey(6.5), "7");
  assert.equal(instrumentalToIntensityKey(6.6), "7"); // 2024年能登・志賀町香能
});

test("計測震度→震度階級キー: 値が無い場合はnull", () => {
  assert.equal(instrumentalToIntensityKey(null), null);
  assert.equal(instrumentalToIntensityKey(undefined), null);
  assert.equal(instrumentalToIntensityKey(NaN), null);
  assert.equal(instrumentalToIntensityKey("5.0"), null);
});

test("PGA色スケール: 対数区間の境界", () => {
  assert.equal(pgaBinIndex(0), 0);
  assert.equal(pgaBinIndex(0.9), 0);
  assert.equal(pgaBinIndex(1), 1);
  assert.equal(pgaBinIndex(2.9), 1);
  assert.equal(pgaBinIndex(3), 2);
  assert.equal(pgaBinIndex(10), 3);
  assert.equal(pgaBinIndex(30), 4);
  assert.equal(pgaBinIndex(100), 5);
  assert.equal(pgaBinIndex(300), 6);
  assert.equal(pgaBinIndex(999.9), 6);
  assert.equal(pgaBinIndex(1000), 7);
  assert.equal(pgaBinIndex(2825.8), 7); // 2024年能登・志賀町香能
});

test("PGA色スケール: 値が無い/不正な場合は色なし", () => {
  assert.equal(pgaBinIndex(null), -1);
  assert.equal(pgaBinIndex(undefined), -1);
  assert.equal(pgaBinIndex(NaN), -1);
  assert.equal(pgaBinIndex(-1), -1);
  assert.equal(pgaColor(null), null);
  assert.equal(pgaColor(2825.8), PGA_COLOR_BINS[7][1]);
  assert.deepEqual(PGA_LEGEND_TICKS, [1, 10, 100, 1000]);
  // 区間の下限は単調増加で、色は全て異なる
  const limits = PGA_COLOR_BINS.map(b => b[0]);
  assert.deepEqual(limits, [...limits].sort((a, b) => a - b));
  assert.equal(new Set(PGA_COLOR_BINS.map(b => b[1])).size, PGA_COLOR_BINS.length);
});

test("数値の表示形式", () => {
  assert.equal(formatInstrumental(6.6), "6.6");
  assert.equal(formatInstrumental(5), "5.0");
  assert.equal(formatInstrumental(null), null);
  assert.equal(formatPga(2825.8), "2826");
  assert.equal(formatPga(100), "100");
  assert.equal(formatPga(99.94), "99.9");
  assert.equal(formatPga(12.34), "12.3");
  assert.equal(formatPga(5), "5");
  assert.equal(formatPga(0.4), "0.4");
  assert.equal(formatPga(null), null);
  assert.equal(formatPga(-3), null);
});

test("hasStationMetric: データがあるときだけtrue", () => {
  const pts = [{ instrumentalIntensity: null, pgaGal: null }, { instrumentalIntensity: 5.1, pgaGal: null }];
  assert.equal(hasStationMetric(pts, "instrumental"), true);
  assert.equal(hasStationMetric(pts, "pga"), false);
  assert.equal(hasStationMetric([], "pga"), false);
  assert.equal(hasStationMetric(null, "pga"), false);
  assert.equal(hasStationMetric([{ pgaGal: 0 }], "pga"), true);
});

test("階層グループ分け: 計測震度は階級相当の大きい順・都道府県は最大値順", () => {
  const pts = [
    { pref: "石川県", addr: "香能", instrumentalIntensity: 6.6, pgaGal: 2825.8 },
    { pref: "石川県", addr: "門前町走出", instrumentalIntensity: 6.5, pgaGal: 787 },
    { pref: "新潟県", addr: "長岡市", instrumentalIntensity: 5.2, pgaGal: 120 },
    { pref: "石川県", addr: "大町", instrumentalIntensity: 6.3, pgaGal: 1001 },
    { pref: "富山県", addr: "富山市", instrumentalIntensity: 5.4, pgaGal: 90 },
    { pref: "東京都", addr: "千代田区", instrumentalIntensity: 2.1, pgaGal: 4 },
    { pref: "石川県", addr: "値なし", instrumentalIntensity: null, pgaGal: null },
  ];
  const { groups, missing, total } = groupStationMetricPoints(pts, "instrumental");
  assert.equal(total, 6);
  assert.equal(missing.length, 1);
  assert.deepEqual(groups.map(g => g.key), ["7", "6+", "5+", "2"]);
  assert.deepEqual(groups.map(g => g.count), [2, 1, 2, 1]);
  // 震度7相当グループ内は値の大きい順
  assert.deepEqual(groups[0].prefs[0].points.map(p => p.addr), ["香能", "門前町走出"]);
  // 5強相当: 富山県(5.4)が新潟県(5.2)より先
  assert.deepEqual(groups[2].prefs.map(p => p.pref), ["富山県", "新潟県"]);
});

test("階層グループ分け: 最大加速度は対数区間の大きい順", () => {
  const pts = [
    { pref: "石川県", addr: "香能", instrumentalIntensity: 6.6, pgaGal: 2825.8 },
    { pref: "石川県", addr: "大町", instrumentalIntensity: 6.3, pgaGal: 1001 },
    { pref: "石川県", addr: "門前町走出", instrumentalIntensity: 6.5, pgaGal: 787 },
    { pref: "新潟県", addr: "長岡市", instrumentalIntensity: 5.2, pgaGal: 120 },
    { pref: "東京都", addr: "千代田区", instrumentalIntensity: 2.1, pgaGal: 0.4 },
    { pref: "石川県", addr: "値なし", instrumentalIntensity: 5.0, pgaGal: null },
    { pref: "石川県", addr: "負値", instrumentalIntensity: 5.0, pgaGal: -1 },
  ];
  const { groups, missing, total } = groupStationMetricPoints(pts, "pga");
  assert.equal(total, 5);
  assert.equal(missing.length, 2);
  assert.deepEqual(groups.map(g => g.key), [7, 6, 5, 0]);
  assert.deepEqual(groups.map(g => PGA_GROUP_LABELS[g.key]),
    ["1000 gal以上", "300〜1000 gal", "100〜300 gal", "1 gal未満"]);
  assert.deepEqual(groups[0].prefs[0].points.map(p => p.addr), ["香能", "大町"]);
  assert.equal(groupStationMetricPoints([], "pga").total, 0);
  assert.equal(groupStationMetricPoints(null, "instrumental").groups.length, 0);
});

test("チップ行分け: 収まる場合は1行、幅は内容そのまま", () => {
  assert.deepEqual(balanceChipLines([50, 80], 300, 4), { lines: [[0, 1]], width: 134 });
  assert.deepEqual(balanceChipLines([], 300), { lines: [], width: 0 });
});

test("チップ行分け: 最小行数で最長行が最小になる分け方(左右余白を無くす)", () => {
  // 香能チップ相当: 合計が上限を超えるので2行。貪欲法([0,1,2],[3])より
  // [0,1],[2,3] の方が最長行が短い
  const r = balanceChipLines([45, 95, 85, 110], 300, 4);
  assert.deepEqual(r.lines, [[0, 1], [2, 3]]);
  assert.equal(r.width, 199);
  // 断片1つが上限を超える場合はその行だけ上限で頭打ち
  const r2 = balanceChipLines([400, 50], 300, 4);
  assert.deepEqual(r2.lines, [[0], [1]]);
  assert.equal(r2.width, 300);
});
