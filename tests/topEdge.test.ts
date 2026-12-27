import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TOP_EDGE_BAND_HEIGHT_PX,
  TOP_EDGE_BAND_OPACITY,
  shouldShowTopEdgeBand,
  topEdgeBandColor,
  themeColorForTokens,
} from "../src/app/topEdge.js";

test("帯はstandaloneのときだけ出す", () => {
  assert.equal(shouldShowTopEdgeBand({ standalone: true }), true);
  assert.equal(shouldShowTopEdgeBand({ standalone: false }), false);
  assert.equal(shouldShowTopEdgeBand({}), false);
  assert.equal(shouldShowTopEdgeBand(), false);
});

test("preview指定ではstandaloneでなくても出す", () => {
  assert.equal(shouldShowTopEdgeBand({ standalone: false, preview: true }), true);
});

test("帯の高さと透明度は固定値", () => {
  assert.equal(TOP_EDGE_BAND_HEIGHT_PX, 11);
  assert.equal(TOP_EDGE_BAND_OPACITY, 0.8);
});

test("帯の色は地図の海の色を優先する", () => {
  assert.equal(topEdgeBandColor({ mapBg: "#aecbe8", pageBg: "#eef0f3" }), "#aecbe8");
  assert.equal(topEdgeBandColor({ pageBg: "#121214" }), "#121214");
  assert.equal(topEdgeBandColor({}), null);
  assert.equal(topEdgeBandColor(null), null);
});

test("theme-colorはページ背景色に合わせる", () => {
  assert.equal(themeColorForTokens({ mapBg: "#aecbe8", pageBg: "#eef0f3" }), "#eef0f3");
  assert.equal(themeColorForTokens({ mapBg: "#121214" }), "#121214");
  assert.equal(themeColorForTokens(null), null);
});
