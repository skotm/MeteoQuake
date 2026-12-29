import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appendDebugLog,
  diffDebugEventLog,
  selectDebugLineDetections,
  summarizeDebugEvent,
} from "../src/app/debugInspectorModel.js";

test("線を引く観測点は上限まで検知時刻順に等間隔で間引く", () => {
  const dets = Array.from({ length: 300 }, (_, i) => ({
    id: i, lat: 35 + i / 1000, lon: 139, detectedAt: 300 - i,
  }));
  const picked = selectDebugLineDetections(dets, 120);
  assert.equal(picked.length, 120);
  assert.equal(picked[0].detectedAt, 1);
  assert.equal(picked[picked.length - 1].detectedAt, 300);
  for (let i = 1; i < picked.length; i++) {
    assert.ok(picked[i].detectedAt > picked[i - 1].detectedAt);
  }
});

test("観測点が上限以下ならそのまま、空なら空を返す", () => {
  assert.deepEqual(selectDebugLineDetections([], 120), []);
  assert.equal(selectDebugLineDetections([{ lat: 35, lon: 139, detectedAt: 1 }], 120).length, 1);
});

test("イベントの増減をログ行にし、消えた理由は断定しない", () => {
  const { entries, nextIds } = diffDebugEventLog([1, 2], [{ id: 2 }, { id: 3 }], 1000);
  assert.deepEqual(nextIds, [2, 3]);
  assert.deepEqual(entries, [
    { at: 1000, eventId: 3, text: "検知開始" },
    { at: 1000, eventId: 1, text: "終了（統合・取消・期限切れ）" },
  ]);
});

test("ログは上限件数で古いものから捨てる", () => {
  const log = appendDebugLog(
    Array.from({ length: 200 }, (_, i) => ({ at: i, eventId: 1, text: "x" })),
    [{ at: 999, eventId: 2, text: "検知開始" }],
    200,
  );
  assert.equal(log.length, 200);
  assert.equal(log[log.length - 1].at, 999);
});

test("サマリーは推定の欠けた値をnullのまま返す", () => {
  const s = summarizeDebugEvent(
    { id: 5, pointCount: 12, confirmed: true, detections: [{ detectedAt: 50 }, { detectedAt: 30 }] },
    null,
  );
  assert.equal(s.firstDetectedAt, 30);
  assert.equal(s.estimate, null);
});

test("選択中イベントは明示選択を優先し、消えたら点数最多へ戻る", async () => {
  const { pickSelectedDebugEvent } = await import("../src/app/debugInspectorModel.js");
  const evs = [{ id: 1, pointCount: 10 }, { id: 2, pointCount: 50 }];
  assert.equal(pickSelectedDebugEvent(evs, 1).id, 1);
  assert.equal(pickSelectedDebugEvent(evs, 99).id, 2);
  assert.equal(pickSelectedDebugEvent([], null), null);
});

test("統合判定の理由は近接イベントで統合、遠方で非統合を返す", async () => {
  const { explainMergeDecision } = await import("../src/engines/shakeDetection.ts");
  const mk = (id: number, lat: number, lon: number, t: number) => ({
    id, pointCount: 10, centerLat: lat, centerLon: lon,
    minLat: lat - 0.1, maxLat: lat + 0.1, minLon: lon - 0.1, maxLon: lon + 0.1,
    originLat: lat, originLon: lon, originDetectedAt: t, peakIntensity: 3,
    detections: Array.from({ length: 10 }, (_, i) => ({
      id: id * 100 + i, lat: lat + i * 0.01, lon, detectedAt: t + i * 1000, intensity: 3,
    })),
  });
  const near = explainMergeDecision(mk(1, 35, 139, 0), mk(2, 35.05, 139.05, 2000), null);
  assert.equal(near.merge, true);
  assert.ok(near.text.includes("統合する"));
  const far = explainMergeDecision(mk(1, 35, 139, 0), mk(2, 43, 141, 2000), null);
  assert.equal(far.merge, false);
  assert.ok(far.text.includes("統合しない"));
});

test("残差と候補点は推定震源付近で小さくなる", async () => {
  const { computeDebugResiduals, computeDebugCandidates } = await import("../src/app/debugInspectorModel.js");
  const travel = (epi: number, depth: number) => Math.hypot(epi, depth) / 6.8;
  const origin = 1_000_000;
  const dets = Array.from({ length: 20 }, (_, i) => {
    const lat = 35 + (i % 5) * 0.2, lon = 139 + Math.floor(i / 5) * 0.2;
    const epi = Math.hypot((lat - 35.4) * 111, (lon - 139.3) * 91);
    return { id: i, lat, lon, detectedAt: origin + travel(epi, 30) * 1000, intensity: 3 };
  });
  const ev = { id: 1, pointCount: 20, detections: dets };
  const est = { lat: 35.4, lon: 139.3, depthKm: 30, originTime: origin };
  const res = computeDebugResiduals(ev, est, travel);
  assert.ok(Math.abs(res[0].residualSec) < 1.5);
  const cand = computeDebugCandidates(ev, est, travel);
  assert.ok(cand.length > 0 && cand[0].rmsSec < 1.5);
});

import { selectNearestDetections } from "../src/engines/epicenterEstimation.ts";

test("25点までは距離制限なし、26点目以降は選択済みから20km以内の点を除く", () => {
  const mk = (id, lat, lon) => ({ id, lat, lon, detectedAt: 0 });
  const anchor = mk("a", 35.0, 139.0);
  const dets = [anchor];
  // 近い点を24個足して25点埋める(制限なしで全部入る)
  for (let i = 1; i < 25; i++) dets.push(mk(`near${i}`, 35.0 + i * 0.01, 139.0));
  // 26点目以降: 選択済みの近く(約5km)は除外、遠くは採用
  dets.push(mk("tooNear", 35.29, 139.0));
  dets.push(mk("far", 35.8, 139.0));
  const selected = selectNearestDetections(dets, [{ lat: 35.0, lon: 139.0 }], anchor);
  assert.equal(selected.length, 26);
  assert.ok(selected.some(d => d.id === "near1"));
  assert.ok(!selected.some(d => d.id === "tooNear"));
  assert.ok(selected.some(d => d.id === "far"));
});

test("25点未満では近い点も全部使う", () => {
  const mk = (id, lat) => ({ id, lat, lon: 139.0, detectedAt: 0 });
  const anchor = mk("a", 35.0);
  const dets = [anchor, mk("b", 35.02), mk("c", 35.04), mk("d", 35.06), mk("e", 35.08), mk("f", 35.1), mk("g", 35.12)];
  const selected = selectNearestDetections(dets, [{ lat: 35.0, lon: 139.0 }], anchor);
  assert.equal(selected.length, 7);
  assert.equal(selected[0].id, "a");
});

test("拡張時は選択済みから70km以上離れた点だけ75点まで追加する", () => {
  const mk = (id, lat, lon) => ({ id, lat, lon, detectedAt: 0 });
  const anchor = mk("a", 35.0, 139.0);
  const dets = [anchor];
  // 20km間隔で50点埋める(緯度0.2度≒22km)
  for (let i = 1; i < 50; i++) dets.push(mk(`p${i}`, 35.0 + i * 0.2, 139.0));
  // 選択済みの近く(約33km)にある追加候補は70km未満なので入らない
  dets.push(mk("nearExtra", 35.0 + 49 * 0.2 + 0.3, 139.0));
  // 全選択点から70km以上離れた候補は入る
  dets.push(mk("farExtra", 24.0, 139.0));
  const normal = selectNearestDetections(dets, [{ lat: 35.0, lon: 139.0 }], anchor);
  assert.equal(normal.length, 50);
  const expanded = selectNearestDetections(dets, [{ lat: 35.0, lon: 139.0 }], anchor, { expandForUnconfirmed: true });
  assert.ok(expanded.length > 50 && expanded.length <= 75);
  assert.ok(expanded.some(d => d.id === "farExtra"));
  assert.ok(!expanded.some(d => d.id === "nearExtra"));
});
