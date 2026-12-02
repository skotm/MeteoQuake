import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveStationPoints } from "../src/app/stations.js";

// 細分区域のダミー(コード付き)
const AREAS: any = {
  type: "FeatureCollection",
  features: [{
    type: "Feature", properties: { name: "地域A", code: 123 },
    geometry: { type: "Polygon", coordinates: [[[138.9, 34.9], [139.1, 34.9], [139.1, 35.1], [138.9, 35.1], [138.9, 34.9]]] },
  }],
};

test("resolveStationPoints: 座標を持つ点(シミュレーション観測点)はマスタを引かずに地図へ出せる", () => {
  const [r] = resolveStationPoints(
    [{ pref: "", addr: "シミュレーション観測点", scale: 45, isArea: false, latitude: 35.0, longitude: 139.0, areaName: "地域A" }],
    [], AREAS,
  );
  assert.equal(r.latitude, 35.0);
  assert.equal(r.longitude, 139.0);
  assert.equal(r.areaCode, 123); // 細分区域名から区域コードも引ける(区域の塗り分け用)
  assert.equal(r.isArea, false);
});

test("resolveStationPoints: 座標の無い点は従来どおりマスタと突き合わせ、無ければnullのまま", () => {
  const stations: any = [{ name: "実在観測点", pref: { name: "東京都" }, lat: "35.5", lon: "139.5", area: { code: 999 }, city: { name: "千代田区", code: 1310100 } }];
  const [hit, miss] = resolveStationPoints(
    [
      { pref: "東京都", addr: "実在観測点", scale: 40, isArea: false },
      { pref: "東京都", addr: "マスタに無い点", scale: 40, isArea: false },
    ],
    stations, AREAS,
  );
  assert.equal(hit.latitude, 35.5);
  assert.equal(miss.latitude, null);
});
