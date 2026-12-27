import { test } from "node:test";
import assert from "node:assert/strict";
import {
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_VISIBILITY_THROTTLE_MS,
  createReloadGuard,
  isUpdateBannerSuppressed,
  shouldCheckForUpdate,
  shouldShowUpdate,
  updateBannerChipLiftPx,
  updateBannerPlacement,
  watchForServiceWorkerUpdate,
} from "../src/app/swUpdate.js";

test("バナー表示判定: 待機中workerがあり制御中workerがいる時だけ", () => {
  assert.equal(shouldShowUpdate({ hasController: true, hasWaiting: true }), true);
  // 初回インストール（制御中workerなし）では出さない
  assert.equal(shouldShowUpdate({ hasController: false, hasWaiting: true }), false);
  assert.equal(shouldShowUpdate({ hasController: true, hasWaiting: false }), false);
});

test("画面復帰時の更新確認スロットル: 15分", () => {
  const now = 1_000_000_000;
  assert.equal(shouldCheckForUpdate(null, now), true);
  assert.equal(shouldCheckForUpdate(now - UPDATE_VISIBILITY_THROTTLE_MS + 1, now), false);
  assert.equal(shouldCheckForUpdate(now - UPDATE_VISIBILITY_THROTTLE_MS, now), true);
  assert.equal(UPDATE_CHECK_INTERVAL_MS, 60 * 60 * 1000);
});

test("緊急時のバナー抑制: EEW・同意ゲート・表示領域編集中は隠す", () => {
  assert.equal(isUpdateBannerSuppressed({}), false);
  assert.equal(isUpdateBannerSuppressed({ eewActive: true }), true);
  assert.equal(isUpdateBannerSuppressed({ consentPending: true }), true);
  assert.equal(isUpdateBannerSuppressed({ displayAreaEditing: true }), true);
});

test("リロードガード: 知らせていない切り替わりではリロードしない", () => {
  const guard = createReloadGuard();
  assert.equal(guard.consumeReload(), false);
  assert.equal(guard.consumeReload(), false);
});

test("リロードガード: 更新適用後は1回だけリロードする", () => {
  const guard = createReloadGuard();
  guard.markNotified();
  guard.markApplyRequested();
  assert.equal(guard.consumeReload(), true);
  // controllerchangeが複数回来ても無限リロードしない
  assert.equal(guard.consumeReload(), false);
  assert.equal(guard.consumeReload(), false);
});

test("リロードガード: 別タブで適用された場合も1回だけリロードする", () => {
  const guard = createReloadGuard();
  guard.markNotified();
  assert.equal(guard.consumeReload(), true);
  assert.equal(guard.consumeReload(), false);
});

// --- 登録まわり（偽のService Worker環境で確認） ---

function fakeEnv({ controller = {}, waiting = null } = {}) {
  const listeners = {};
  const docListeners = {};
  const registration = {
    waiting,
    installing: null,
    updateCalls: 0,
    update() { this.updateCalls += 1; return Promise.resolve(); },
    addEventListener(type, fn) { (listeners[`reg:${type}`] ??= []).push(fn); },
  };
  const env = {
    navigator: {
      serviceWorker: {
        controller,
        registerCalls: [],
        register(url, opts) {
          this.registerCalls.push([url, opts]);
          return Promise.resolve(registration);
        },
        addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
        removeEventListener(type, fn) {
          listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn);
        },
      },
    },
    document: {
      visibilityState: "visible",
      addEventListener(type, fn) { (docListeners[type] ??= []).push(fn); },
      removeEventListener(type, fn) {
        docListeners[type] = (docListeners[type] ?? []).filter((f) => f !== fn);
      },
    },
    location: { reloadCalls: 0, reload() { this.reloadCalls += 1; } },
    setInterval: () => 1,
    clearInterval: () => {},
  };
  return { env, registration, listeners, docListeners };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("登録: 前回から待機中の版があれば開いた時点で知らせる", async () => {
  const waiting = { postMessage() {} };
  const { env } = fakeEnv({ waiting });
  const ready = [];
  watchForServiceWorkerUpdate({
    swUrl: "/MeteoQuake/sw.js",
    scope: "/MeteoQuake/",
    onReady: (w) => ready.push(w),
    env,
  });
  await tick();
  assert.deepEqual(ready, [waiting]);
  assert.deepEqual(env.navigator.serviceWorker.registerCalls, [["/MeteoQuake/sw.js", { scope: "/MeteoQuake/" }]]);
});

test("登録: 初回インストールでは知らせない", async () => {
  const waiting = { postMessage() {} };
  const { env } = fakeEnv({ controller: null, waiting });
  const ready = [];
  watchForServiceWorkerUpdate({ swUrl: "/sw.js", onReady: (w) => ready.push(w), env });
  await tick();
  assert.deepEqual(ready, []);
});

test("適用: SKIP_WAITINGを送り、controllerchangeで1回だけリロードする", async () => {
  const messages = [];
  const waiting = { postMessage: (m) => messages.push(m) };
  const { env, listeners } = fakeEnv({ waiting });
  const watcher = watchForServiceWorkerUpdate({ swUrl: "/sw.js", onReady: () => {}, env });
  await tick();
  assert.equal(watcher.applyUpdate(waiting), true);
  assert.deepEqual(messages, [{ type: "SKIP_WAITING" }]);
  listeners.controllerchange.forEach((fn) => fn());
  listeners.controllerchange.forEach((fn) => fn());
  assert.equal(env.location.reloadCalls, 1);
});

test("適用: 待機中workerが無ければ何もしない", async () => {
  const { env } = fakeEnv({ waiting: null });
  const watcher = watchForServiceWorkerUpdate({ swUrl: "/sw.js", onReady: () => {}, env });
  await tick();
  assert.equal(watcher.applyUpdate(null), false);
});

test("SW非対応環境では何もせずnullを返す", () => {
  const watcher = watchForServiceWorkerUpdate({
    swUrl: "/sw.js",
    onReady: () => {},
    env: { navigator: {}, document: null, location: null },
  });
  assert.equal(watcher, null);
});

test("バナー配置: 縦画面はシート上端の10px上・左寄せ", () => {
  // シート上端が画面上から500px（画面高844）→ 下端から354px
  const p = updateBannerPlacement({ panelRect: { top: 500, right: 374 }, viewportHeight: 844 });
  assert.equal(p.bottom, 844 - 500 + 10);
  assert.equal(p.top, undefined);
  assert.equal(p.left, 14);
  assert.equal(p.justifyContent, "flex-start");
});

test("バナー配置: 積み上げが収まらない時は画面上端に寄せて画面外に出さない", () => {
  const p = updateBannerPlacement({ panelRect: { top: 90, right: 374 }, viewportHeight: 844 });
  assert.equal(p.bottom, undefined);
  assert.match(String(p.top), /safe-area-inset-top/);
  assert.equal(p.justifyContent, "flex-start");
});

test("バナー配置: 広い画面は左パネルの右側（地図側）の左下", () => {
  const p = updateBannerPlacement({ isWide: true, panelRect: { top: 16, right: 456 }, viewportHeight: 800 });
  assert.equal(p.left, 468);
  assert.equal(p.bottom, 16);
  assert.equal(p.justifyContent, "flex-start");
});

test("バナー配置: 実測できない時は従来位置に落とす", () => {
  const p = updateBannerPlacement({ viewportHeight: 844 });
  assert.match(String(p.bottom), /safe-area-inset-bottom/);
  assert.equal(p.left, 14);
  assert.equal(p.justifyContent, "flex-start");
  const wide = updateBannerPlacement({ isWide: true, viewportHeight: 800 });
  assert.equal(wide.bottom, 16);
  assert.equal(wide.justifyContent, "flex-start");
});

test("時刻チップのずらし: 縦画面はバナーの10px上へ積む分だけ上げる", () => {
  // チップ通常位置の下端はシート上端の8px上、バナー上端は52px上
  assert.equal(updateBannerChipLiftPx({
    panelRect: { top: 500, right: 374 }, viewportHeight: 844,
  }), 54);
});

test("時刻チップのずらし: 積み上げが収まらない時は動かさない", () => {
  assert.equal(updateBannerChipLiftPx({
    panelRect: { top: 90, right: 374 }, viewportHeight: 844,
  }), 0);
  assert.equal(updateBannerChipLiftPx({ panelRect: null, viewportHeight: 844 }), 0);
});

test("時刻チップのずらし: 広い画面はバナー高さ＋すき間分上げる", () => {
  assert.equal(updateBannerChipLiftPx({
    isWide: true, panelRect: { top: 16, right: 456 }, viewportHeight: 800,
  }), 52);
});
