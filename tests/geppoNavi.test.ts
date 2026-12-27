import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GEPPO_MIN_INTENSITY_BY_MAX_INT, GEPPO_ORDERBY_BY_SORT,
  buildGeppoQuakeCard, buildGeppoSearchUrl,
  geppoEventToListItem, geppoIntensityToKey, geppoIntensityToScale,
  geppoListItemToEpicenterPoint, geppoListItemToPreview,
  geppoMaxIForEqdbCompat, geppoTimeToDisplay,
} from "../src/app/geppoNavi.js";

test("maxInt→minintensity対応: eqdbの選択肢値を月報ナビの値へ変換する", () => {
  assert.deepEqual(GEPPO_MIN_INTENSITY_BY_MAX_INT, {
    "1": "1", "2": "2", "3": "3", "4": "4",
    "A": "5-", "B": "5+", "C": "6-", "D": "6+", "7": "7",
  });
});

test("sort→orderby対応: 最大震度順(S2)だけサーバーに無くnull", () => {
  assert.equal(GEPPO_ORDERBY_BY_SORT["S0"], "time");
  assert.equal(GEPPO_ORDERBY_BY_SORT["S1"], "time-asc");
  assert.equal(GEPPO_ORDERBY_BY_SORT["S2"], null);
  assert.equal(GEPPO_ORDERBY_BY_SORT["S3"], "magnitude");
});

test("震度キー変換: 5-/5+/6-/6+と旧震度階級・記載なし", () => {
  assert.equal(geppoIntensityToKey("7"), "7");
  assert.equal(geppoIntensityToKey("6+"), "6+");
  assert.equal(geppoIntensityToKey("6-"), "6-");
  assert.equal(geppoIntensityToKey("5+"), "5+");
  assert.equal(geppoIntensityToKey("5-"), "5-");
  assert.equal(geppoIntensityToKey("4"), "4");
  assert.equal(geppoIntensityToKey("1"), "1");
  // 旧震度階級(弱/強の区分なし)はeqdbと同じく"5"/"6"のまま区別する
  assert.equal(geppoIntensityToKey("6"), "6");
  assert.equal(geppoIntensityToKey("5"), "5");
  assert.equal(geppoIntensityToScale("6"), 54);
  assert.equal(geppoIntensityToScale("5"), 44);
  assert.equal(geppoIntensityToKey("記載なし"), "?");
  assert.equal(geppoIntensityToKey(""), "?");
  assert.equal(geppoIntensityToKey(null), "?");
});

test("eqdb互換のmaxI表記: 5-→5弱など", () => {
  assert.equal(geppoMaxIForEqdbCompat("5-"), "5弱");
  assert.equal(geppoMaxIForEqdbCompat("5+"), "5強");
  assert.equal(geppoMaxIForEqdbCompat("6-"), "6弱");
  assert.equal(geppoMaxIForEqdbCompat("6+"), "6強");
  assert.equal(geppoMaxIForEqdbCompat("7"), "7");
  assert.equal(geppoMaxIForEqdbCompat(null), "");
});

test("時刻表示: ISO(JST)をYYYY/MM/DD HH:MM:SSへ", () => {
  assert.equal(geppoTimeToDisplay("2024-01-01T16:10:22.57+09:00"), "2024/01/01 16:10:22");
  assert.equal(geppoTimeToDisplay(""), "");
  assert.equal(geppoTimeToDisplay(null), "");
});

const NOTO_EVENT = {
  id: "20240101161022A", time: "2024-01-01T16:10:22.57+09:00",
  latitude: 37.49617, longitude: 137.2705, depth_km: 15.86,
  mag1: 7.6, max_intensity: "7", max_int_code: "7",
  epicenter_name: "NOTO PENINSULA REGION", catalog: "bulletin",
};

test("一覧項目変換: eqdb互換欄(id/name/mag/maxI/dep)と日本語地名", () => {
  const item = geppoEventToListItem(NOTO_EVENT, "石川県能登地方");
  assert.equal(item.source, "geppo");
  assert.equal(item.id, "20240101161022A");
  assert.equal(item.name, "石川県能登地方");
  assert.equal(item.mag, "7.6");
  assert.equal(item.maxI, "7");
  assert.equal(item.dep, "16km");
  // 日本語地名が判定できなければ英語表記のまま
  const en = geppoEventToListItem({ ...NOTO_EVENT, max_intensity: "5-" });
  assert.equal(en.name, "NOTO PENINSULA REGION");
  assert.equal(en.maxI, "5弱");
});

test("プレビュー変換: eqdbListItemToPreviewと同形", () => {
  const preview = geppoListItemToPreview(geppoEventToListItem(NOTO_EVENT, "石川県能登地方"));
  assert.deepEqual(preview, {
    id: "20240101161022A",
    time: "2024/01/01 16:10:22",
    place: "石川県能登地方",
    maxIntensity: "7",
    isForeign: false,
    magnitude: 7.6,
    depth: 16,
    isEqdb: true,
  });
});

test("震央分布ポイント: 一覧の座標から直接作る", () => {
  const point = geppoListItemToEpicenterPoint(geppoEventToListItem(NOTO_EVENT, "石川県能登地方"))!;
  assert.equal(point.id, "geppo_20240101161022A");
  assert.equal(point.latitude, 37.49617);
  assert.equal(point.longitude, 137.2705);
  assert.equal(point.maxIntensityKey, "7");
  assert.equal(point.place, "石川県能登地方");
  assert.equal(geppoListItemToEpicenterPoint({ id: "x" }), null);
});

test("検索URL: 条件の対応付けと指定なしの省略", () => {
  const url = new URL(buildGeppoSearchUrl({
    startDate: "2024-01-01", endDate: "2024-12-31", minMag: 6, maxInt: "A", sort: "S0",
  }));
  assert.equal(url.origin + url.pathname, "https://geppo-navi.yurekura.org/v1/events");
  assert.equal(url.searchParams.get("start"), "2024-01-01");
  assert.equal(url.searchParams.get("end"), "2024-12-31");
  assert.equal(url.searchParams.get("minmag"), "6");
  assert.equal(url.searchParams.get("minintensity"), "5-");
  assert.equal(url.searchParams.get("orderby"), "time");
  assert.equal(url.searchParams.get("limit"), "200");
  // 最小M指定なし・最大震度順(S2)はパラメータ自体を付けない
  const url2 = new URL(buildGeppoSearchUrl({
    startDate: "2024-01-01", endDate: "2024-12-31", minMag: 0, maxInt: "1", sort: "S2",
  }));
  assert.equal(url2.searchParams.get("minmag"), null);
  assert.equal(url2.searchParams.get("orderby"), null);
  assert.equal(url2.searchParams.get("minintensity"), "1");
});

test("カード変換: buildEqdbQuakeCardと同形で出典コメント入り", () => {
  const intensity = {
    id: "20240101161022A",
    origin_time: "2024-01-01T16:10:22.57+09:00",
    latitude: 37.49617, longitude: 137.2705, depth_km: 15.86, mag1: 7.6,
    epicenter_name: "石川県能登地方", max_intensity: "7",
    hypocenters: [
      { latitude: 37.49617, longitude: 137.2705 },
      { latitude: 37.50783, longitude: 137.23033 },
    ],
    observations: [
      {
        station_name: "志賀町香能＊", prefecture: "石川県", subregion: "石川県能登",
        latitude: 37.16667, longitude: 136.68333,
        intensity: "7", intensity_code: "7",
        instrumental_intensity: 6.6, pga_gal: 2825.8,
      },
      {
        station_name: "輪島市門前町走出＊", prefecture: "石川県", subregion: "石川県能登",
        latitude: 37.28333, longitude: 136.76667,
        intensity: "6+", intensity_code: "D",
        instrumental_intensity: 6.5, pga_gal: 786.7,
      },
    ],
  };
  const card = buildGeppoQuakeCard(intensity, geppoEventToListItem(NOTO_EVENT, "石川県能登地方"), {
    stations: [],
    areasGeoJSON: null,
    resolvePrefCity: (_stations: unknown, name: string) => ({
      pref: null, city: "志賀町", cityCode: "17407", addr: name.replace("志賀町", ""),
    }),
    findAreaCode: () => "390",
  });
  assert.equal(card.id, "geppo_20240101161022A");
  assert.equal(card.time, "2024/01/01 16:10:22");
  assert.equal(card.place, "石川県能登地方");
  assert.equal(card.maxIntensity, "7");
  assert.equal(card.magnitude, 7.6);
  assert.equal(card.depth, 16);
  assert.equal(card.isEqdb, true);
  assert.equal(card.legacyIntensityScale, false);
  assert.equal(card.domesticTsunami, "None");
  assert.match(card.freeFormComment, /地震月報ナビを用いて検索・取得/);
  assert.equal(card.hypocenters.length, 2);
  assert.equal(card.resolvedPoints.length, 2);
  const p0 = card.resolvedPoints[0];
  assert.equal(p0.pref, "石川県");
  assert.equal(p0.city, "志賀町");
  assert.equal(p0.intensityKey, "7");
  assert.equal(p0.instrumentalIntensity, 6.6);
  assert.equal(p0.pgaGal, 2825.8);
  assert.equal(p0.areaCode, "390");
  assert.equal(card.resolvedPoints[1].intensityKey, "6+");
});

test("カード変換: 1996年10月より前は旧震度階級フラグ", () => {
  const card = buildGeppoQuakeCard(
    { id: "19950117054652A", origin_time: "1995-01-17T05:46:52+09:00", epicenter_name: "大阪湾", max_intensity: "7", observations: [] },
    { id: "19950117054652A" },
    {},
  );
  assert.equal(card.legacyIntensityScale, true);
  assert.equal(card.resolvedPoints.length, 0);
});
