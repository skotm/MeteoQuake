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
