import { test } from "node:test";
import assert from "node:assert/strict";
import { themeColorForTokens } from "../src/app/topEdge.js";

test("theme-colorは地図の海の色を優先する", () => {
  assert.equal(themeColorForTokens({ mapBg: "#aecbe8", pageBg: "#eef0f3" }), "#aecbe8");
  assert.equal(themeColorForTokens({ mapBg: "#121214", pageBg: "#121214" }), "#121214");
});

test("海の色が無ければページ背景色に落とす", () => {
  assert.equal(themeColorForTokens({ pageBg: "#eef0f3" }), "#eef0f3");
  assert.equal(themeColorForTokens({}), null);
  assert.equal(themeColorForTokens(null), null);
});
