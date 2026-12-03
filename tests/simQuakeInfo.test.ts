import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SIM_INFO_RULES, advanceSimInfo, buildObservedSnapshot, buildSimInfoCard,
  createSimInfoState, publishedHypo, simInfoSignature,
} from "../src/app/simQuakeInfo.js";

// 細分区域のダミーGeoJSON: A= lat 34.9〜35.1 / lon 138.9〜139.1、B= lat 35.9〜36.1 / lon 139.9〜140.1
function square(name: string, lat0: number, lat1: number, lon0: number, lon1: number) {
  return {
    type: "Feature", properties: { name },
    geometry: { type: "Polygon", coordinates: [[[lon0, lat0], [lon1, lat0], [lon1, lat1], [lon0, lat1], [lon0, lat0]]] },
  };
}
const AREAS: any = { type: "FeatureCollection", features: [square("地域A", 34.9, 35.1, 138.9, 139.1), square("地域B", 35.9, 36.1, 139.9, 140.1)] };
const NAMES = new Map([[1, "観測点1"], [2, "観測点2"], [3, "観測点3"]]);
const nameOf = (id: number) => NAMES.get(id) ?? null;

test("観測スナップショット: 地域ごとの最大震度・震度速報の対象地域・観測点一覧を集計する", () => {
  const snap = buildObservedSnapshot([
    { id: 1, lat: 35.0, lon: 139.0, intensity: 4.2 },
    { id: 2, lat: 36.0, lon: 140.0, intensity: 2.0 },
    { id: 3, lat: 34.0, lon: 138.0, intensity: 5.2 }, // どの地域にも属さない
  ], AREAS, new Map(), nameOf);
  assert.equal(snap.areaValues.get("地域A"), 4.2);
  assert.equal(snap.areaValues.get("地域B"), 2.0);
  assert.deepEqual(snap.promptAreas.map(a => a.name), ["地域A"]); // 震度3以上は地域Aだけ
  assert.equal(snap.maxKey, "5+"); // 最大は地域外の観測点3(5.2)
  assert.equal(snap.stationPoints.length, 3);
  assert.equal(snap.stationPoints[0].addr, "観測点3"); // 強い順
  assert.equal(snap.stationPoints[0].isArea, false);
  // 地図表示のため、座標と細分区域名も一緒に持つ(気象庁マスタに無い観測点のため)
  assert.equal(snap.stationPoints[0].latitude, 34.0);
  assert.equal(snap.stationPoints[0].longitude, 138.0);
  assert.equal(snap.stationPoints[0].areaName, null); // 地域外の観測点
  const pA = snap.stationPoints.find(p => p.addr === "観測点1")!;
  assert.equal(pA.areaName, "地域A");
});

const ORIGIN = 1_000_000;
function ctxFor(snap: any, over: any = {}) {
  return {
    now: ORIGIN + 100_000, originMs: ORIGIN, snapshot: snap,
    est: { lat: 35.0, lon: 139.0, depthKm: 20, magnitude: 5.0, confirmed: false },
    place: "テスト湾", ended: false, correctionSignature: null, ...over,
  };
}
const snapOf = (dets: any[]) => buildObservedSnapshot(dets, AREAS, new Map(), nameOf);
const DETS_STRONG = [{ id: 1, lat: 35.0, lon: 139.0, intensity: 4.2 }];

test("震度速報: 発生から一定時間(PROMPT_DELAY_MS)が過ぎるまでは出さない", () => {
  const st = createSimInfoState();
  const snap = snapOf(DETS_STRONG);
  assert.equal(advanceSimInfo(st, ctxFor(snap, { now: ORIGIN + SIM_INFO_RULES.PROMPT_DELAY_MS - 1 })), null);
  assert.deepEqual(advanceSimInfo(st, ctxFor(snap, { now: ORIGIN + SIM_INFO_RULES.PROMPT_DELAY_MS })), { stage: "prompt", correction: false });
  assert.equal(st.stage, 1);
});

test("震度速報の続報: 震度3以上の地域が増えたら出し直し、増えなければ出さない", () => {
  const st = createSimInfoState();
  advanceSimInfo(st, ctxFor(snapOf(DETS_STRONG)));
  assert.equal(advanceSimInfo(st, ctxFor(snapOf(DETS_STRONG))), null);
  const grown = snapOf([...DETS_STRONG, { id: 2, lat: 36.0, lon: 140.0, intensity: 3.4 }]);
  const tNext = ORIGIN + 100_000 + SIM_INFO_RULES.PROMPT_MIN_INTERVAL_MS; // 続報は最低間隔を空けてから
  assert.deepEqual(advanceSimInfo(st, ctxFor(grown, { now: tNext })), { stage: "prompt", correction: false });
});

test("震度速報の続報: 前回から最低10秒空ける(連続では出ない)", () => {
  const st = createSimInfoState();
  const t0 = ORIGIN + SIM_INFO_RULES.PROMPT_DELAY_MS;
  advanceSimInfo(st, ctxFor(snapOf(DETS_STRONG), { now: t0 })); // 第1報
  const grown = snapOf([...DETS_STRONG, { id: 2, lat: 36.0, lon: 140.0, intensity: 3.4 }]);
  // 広がっても、間隔が空くまでは出ない
  assert.equal(advanceSimInfo(st, ctxFor(grown, { now: t0 + SIM_INFO_RULES.PROMPT_MIN_INTERVAL_MS - 1 })), null);
  // 間隔が過ぎれば出る(広がりの判定は保持されている)
  assert.deepEqual(advanceSimInfo(st, ctxFor(grown, { now: t0 + SIM_INFO_RULES.PROMPT_MIN_INTERVAL_MS })), { stage: "prompt", correction: false });
});

test("震源に関する情報: 推定が安定(confirmed)してから。②の後も確定までは震度速報の続報が続く", () => {
  const st = createSimInfoState();
  const snap = snapOf(DETS_STRONG);
  advanceSimInfo(st, ctxFor(snap));
  assert.equal(advanceSimInfo(st, ctxFor(snap)), null); // confirmedでない
  // confirmedでも、震度速報から30秒経つまでは②は出ない
  assert.equal(advanceSimInfo(st, ctxFor(snap, { est: { lat: 35.0, lon: 139.0, depthKm: 20, magnitude: 5.0, confirmed: true } })), null);
  const tDest = ORIGIN + 100_000 + SIM_INFO_RULES.DESTINATION_MIN_AFTER_PROMPT_MS;
  assert.deepEqual(advanceSimInfo(st, ctxFor(snap, { now: tDest, est: { lat: 35.0, lon: 139.0, depthKm: 20, magnitude: 5.0, confirmed: true } })), { stage: "destination", correction: false });
  // ②の後も、震度3以上の地域が増えたら震度速報の続報が出る(③が出るまで)
  const grown = snapOf([...DETS_STRONG, { id: 2, lat: 36.0, lon: 140.0, intensity: 3.4 }]);
  const tNext = tDest + SIM_INFO_RULES.PROMPT_MIN_INTERVAL_MS;
  assert.deepEqual(advanceSimInfo(st, ctxFor(grown, { now: tNext })), { stage: "prompt", correction: false });
  assert.equal(st.stage, 2); // 段階は②のまま(速報の続報で戻らない)
});

test("震源に関する情報は震度速報から最短30秒後: それまでは②も、②を飛ばした③も出ない", () => {
  const st = createSimInfoState();
  const snap = snapOf(DETS_STRONG);
  advanceSimInfo(st, ctxFor(snap, { ended: true })); // 震度速報(発生+100秒)
  assert.equal(advanceSimInfo(st, ctxFor(snap, { now: ORIGIN + 100_000 + 29_999, ended: true })), null);
  assert.equal(st.stage, 1);
  assert.deepEqual(advanceSimInfo(st, ctxFor(snap, { now: ORIGIN + 100_000 + 30_000, ended: true })), { stage: "destination", correction: false });
});

test("確定と訂正: 終了時に震源・震度に関する情報を出し、その後の変化は訂正になる", () => {
  const st = createSimInfoState();
  const snap = snapOf(DETS_STRONG);
  const pub = publishedHypo({ lat: 35.0, lon: 139.0, depthKm: 20, magnitude: 5.0 }, "テスト湾");
  const sig = simInfoSignature(snap, pub);
  advanceSimInfo(st, ctxFor(snap, { ended: true, correctionSignature: sig })); // 震度速報
  // ②は震度速報から30秒空けてから
  const tDest = ORIGIN + 100_000 + SIM_INFO_RULES.DESTINATION_MIN_AFTER_PROMPT_MS;
  advanceSimInfo(st, ctxFor(snap, { now: tDest, ended: true, correctionSignature: sig })); // 震源に関する情報
  // ②と同時には出ないため、間隔を空けてから確定
  const tDetail = tDest + SIM_INFO_RULES.DESTINATION_DETAIL_GAP_MS;
  assert.deepEqual(advanceSimInfo(st, ctxFor(snap, { now: tDetail, ended: true, correctionSignature: sig })), { stage: "detail", correction: false });
  // 変化なし: 訂正は出ない
  assert.equal(advanceSimInfo(st, ctxFor(snap, { ended: true, correctionSignature: sig })), null);
  // 観測が増えた: 訂正
  const snap2 = snapOf([...DETS_STRONG, { id: 2, lat: 36.0, lon: 140.0, intensity: 2.4 }]);
  const sig2 = simInfoSignature(snap2, pub);
  assert.notEqual(sig2, sig);
  assert.deepEqual(advanceSimInfo(st, ctxFor(snap2, { ended: true, correctionSignature: sig2 })), { stage: "detail", correction: true });
});

test("震源に関する情報と確定は同時に出ない: ②から一定時間(DESTINATION_DETAIL_GAP_MS)空ける", () => {
  const st = createSimInfoState();
  const snap = snapOf(DETS_STRONG);
  const t0 = ORIGIN + 200_000;
  // 終了時に初めて②が出るケース(推定が安定する前に終わった)
  advanceSimInfo(st, ctxFor(snap, { now: t0, ended: true })); // 震度速報
  const tDest = t0 + SIM_INFO_RULES.DESTINATION_MIN_AFTER_PROMPT_MS;
  assert.deepEqual(advanceSimInfo(st, ctxFor(snap, { now: tDest, ended: true })), { stage: "destination", correction: false });
  // 同じ時刻では③は出ない
  assert.equal(advanceSimInfo(st, ctxFor(snap, { now: tDest, ended: true })), null);
  assert.equal(advanceSimInfo(st, ctxFor(snap, { now: tDest + SIM_INFO_RULES.DESTINATION_DETAIL_GAP_MS - 1, ended: true })), null);
  // 間隔が過ぎれば出る
  assert.deepEqual(advanceSimInfo(st, ctxFor(snap, { now: tDest + SIM_INFO_RULES.DESTINATION_DETAIL_GAP_MS, ended: true })), { stage: "detail", correction: false });
});

test("小さい地震: 震度3未満なら震度速報・震源情報は出ず、終了時に確定だけ。震度1未満なら何も出ない", () => {
  const small = createSimInfoState();
  const snapSmall = snapOf([{ id: 2, lat: 36.0, lon: 140.0, intensity: 2.0 }]);
  assert.equal(advanceSimInfo(small, ctxFor(snapSmall)), null);
  assert.deepEqual(advanceSimInfo(small, ctxFor(snapSmall, { ended: true })), { stage: "detail", correction: false });
  const tiny = createSimInfoState();
  const snapTiny = snapOf([{ id: 2, lat: 36.0, lon: 140.0, intensity: 0.3 }]);
  assert.equal(advanceSimInfo(tiny, ctxFor(snapTiny, { ended: true })), null);
  assert.equal(tiny.done, true);
});

test("最大震度: 海底観測点(S-net等)を除いて集計する。一覧と地域集計には残る", () => {
  const snap = buildObservedSnapshot([
    { id: 9, lat: 35.5, lon: 141.0, intensity: 5.6 }, // 海底の想定(除外対象)
    { id: 1, lat: 35.0, lon: 139.0, intensity: 3.2 },
  ], AREAS, new Map(), nameOf, { excludeFromMax: d => d.id === 9 });
  assert.equal(snap.maxKey, "3"); // 陸の最大(3.2)が最大震度
  assert.equal(snap.stationPoints.length, 2); // 一覧には海底も残る
});

test("カード: 段階ごとの形(震度速報は震源調査中・地域単位、震源情報は震度分布なし、確定は観測点一覧)", () => {
  const snap = snapOf(DETS_STRONG);
  const pub = publishedHypo({ lat: 35.0, lon: 139.0, depthKm: 24, magnitude: 5.04 }, "テスト湾");
  const prompt = buildSimInfoCard({ stage: "prompt", eventId: 7, originMs: ORIGIN, issueMs: ORIGIN + 90000, snapshot: snap, hypo: pub, place: "テスト湾" });
  assert.equal(prompt.place, "震源調査中");
  assert.equal(prompt.magnitude, null);
  assert.equal(prompt.points[0].isArea, true);
  assert.equal(prompt.points[0].addr, "地域A");
  assert.equal(prompt.isSimInfo, true);
  const dest = buildSimInfoCard({ stage: "destination", eventId: 7, originMs: ORIGIN, issueMs: ORIGIN + 120000, snapshot: snap, hypo: pub, place: "テスト湾" });
  assert.equal(dest.maxIntensity, "?");
  assert.equal(dest.magnitude, 5.0); // 発表値(0.1刻み)
  assert.equal(dest.depth, 20); // 発表値(10km刻み)
  assert.deepEqual(dest.points, []);
  const detail = buildSimInfoCard({ stage: "detail", eventId: 7, originMs: ORIGIN, issueMs: ORIGIN + 200000, snapshot: snap, hypo: pub, place: "テスト湾" });
  assert.equal(detail.domesticTsunami, null); // 確定では津波情報を表示しない
  assert.equal(prompt.domesticTsunami, "Checking"); // 震度速報は調査中のまま
  assert.equal(dest.domesticTsunami, null); // 震源に関する情報では津波情報を表示しない
  assert.equal(detail.points[0].isArea, false);
  assert.equal(detail.points[0].addr, "観測点1");
  assert.equal(detail.time, prompt.time); // 発生時刻は段階を通じて同じ(マージのキー)
  assert.equal(prompt.id, dest.id); // idも段階を通じて同じ(選択中のカードを見失わないため)
  assert.equal(dest.id, detail.id);
});
