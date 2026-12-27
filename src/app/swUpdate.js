// Service Worker の更新検知。
// 新しい版は勝手に切り替わらず待機し、バナーで知らせて「更新」を
// 押したときだけ適用してリロードする。判定の純粋な部分と登録まわりを
// ここに置き、バナーの見た目は updateBanner.jsx。

/** 開きっぱなしの画面でも気づけるよう、1時間ごとに更新を確認する。 */
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/**
 * 画面に戻ってきたときの確認はこの間隔より空いたときだけ
 * （開き直すたびに通信しないためのスロットル）。
 */
export const UPDATE_VISIBILITY_THROTTLE_MS = 15 * 60 * 1000;

/**
 * バナーを出すか。初回インストール（まだ制御している worker が無い）
 * では出さず、待機中の新しい worker があるときだけ出す。×で閉じた
 * worker については、そのセッションでは再表示しない（次に開いたとき
 * まだ未更新なら、待機中の worker として再び知らせる）。
 */
export function shouldShowUpdate({ hasController, hasWaiting, dismissed = false }) {
  return Boolean(hasController && hasWaiting && !dismissed);
}

/** 画面復帰時の更新確認をしてよいか（スロットル）。 */
export function shouldCheckForUpdate(lastCheckedAt, now, throttleMs = UPDATE_VISIBILITY_THROTTLE_MS) {
  return lastCheckedAt == null || now - lastCheckedAt >= throttleMs;
}

/**
 * 緊急時など、バナーを一時的に隠すべきか。隠している間も待機中の
 * worker は保持し、条件が解けたら再び出す（×で閉じた扱いにはしない）。
 * - EEW表示中: 速報の邪魔をしない
 * - 同意ゲート表示中: 同意操作を邪魔しない
 * - 表示領域の編集中: 全画面の編集操作を邪魔しない
 */
export function isUpdateBannerSuppressed({ eewActive = false, consentPending = false, displayAreaEditing = false } = {}) {
  return Boolean(eewActive || consentPending || displayAreaEditing);
}

/** 更新バナーの見た目の高さ(px)。ボタン32px＋上下パディング5px×2。 */
export const UPDATE_BANNER_HEIGHT_PX = 42;
/** バナーとフローティング（シート／パネル）の間のすき間(px)。 */
export const UPDATE_BANNER_GAP_PX = 10;

/**
 * 更新バナーの配置（fixed の位置指定）。フローティングの中ではなく
 * 外に浮かせるため、フローティング要素（[data-floating-panel]）の
 * 実測矩形を基準にする。
 * - 縦画面: シート上端の10px上に置く。シートが高くて上に入り切らない
 *   ときだけ画面上端（safe-areaの下）に寄せ、画面外へ出さない。
 * - 広い画面: 左のパネルの右側（地図側）の右下に置く。
 * - 実測できないときは従来位置（タブバーの上／右下）へ落とす。
 */
export function updateBannerPlacement({ isWide = false, panelRect = null, viewportHeight = 0, isStandalonePwa = false } = {}) {
  if (isWide) {
    return panelRect
      ? { left: Math.round(panelRect.right) + 12, right: 16, bottom: 16, justifyContent: "flex-end" }
      : { left: 16, right: 16, bottom: 16, justifyContent: "flex-end" };
  }
  if (panelRect && viewportHeight > 0) {
    // バナー42px＋すき間10px＋上端余白8pxがシートの上に収まるか
    if (panelRect.top >= UPDATE_BANNER_HEIGHT_PX + UPDATE_BANNER_GAP_PX + 8) {
      return {
        // 右端はシート右上に浮く検索ボタン等と重ならないよう空ける
        left: 16, right: 76,
        bottom: Math.round(viewportHeight - panelRect.top) + UPDATE_BANNER_GAP_PX,
        justifyContent: "center",
      };
    }
    return {
      left: 16, right: 76,
      top: "calc(env(safe-area-inset-top) + 8px)",
      justifyContent: "center",
    };
  }
  return {
    left: 16, right: 16,
    bottom: isStandalonePwa
      ? "calc(env(safe-area-inset-bottom) + 74px)"
      : "calc(env(safe-area-inset-bottom) + 94px)",
    justifyContent: "center",
  };
}

/**
 * controllerchange でリロードしてよいかの判定を1回だけ通すガード。
 * 自分で「更新」を押したときと、バナーで知らせた更新が別のタブで
 * 適用されたときだけリロードする。初回インストールの claim や、
 * 知らせていない切り替わりでは勝手にリロードしない。
 */
export function createReloadGuard() {
  let notified = false;
  let applyRequested = false;
  let reloading = false;
  return {
    markNotified() { notified = true; },
    markApplyRequested() { applyRequested = true; },
    /** リロードすべきなら true を1回だけ返す。 */
    consumeReload() {
      if ((applyRequested || notified) && !reloading) {
        reloading = true;
        return true;
      }
      return false;
    },
  };
}

/**
 * Service Worker を登録し、新しい版が待機したら onReady(waitingWorker)
 * を呼ぶ。戻り値の applyUpdate() で待機中の worker に切り替えを頼み、
 * 制御が移ったら1回だけリロードする。登録できない環境（古い
 * ブラウザ、http のページ等）では何もせず、アプリはそのまま動く。
 * env はテスト用の差し替え口（通常は省略）。
 */
export function watchForServiceWorkerUpdate({ swUrl, scope, onReady, env } = {}) {
  const nav = env?.navigator ?? (typeof navigator !== "undefined" ? navigator : null);
  const doc = env?.document ?? (typeof document !== "undefined" ? document : null);
  const loc = env?.location ?? (typeof location !== "undefined" ? location : null);
  const setIntervalFn = env?.setInterval ?? setInterval;
  const clearIntervalFn = env?.clearInterval ?? clearInterval;
  if (!nav || !("serviceWorker" in nav)) return null;
  const serviceWorker = nav.serviceWorker;
  let registration = null;
  let lastCheckedAt = null;
  let intervalId = null;
  let disposed = false;
  const guard = createReloadGuard();

  const notify = (worker = registration?.waiting) => {
    if (disposed) return;
    if (shouldShowUpdate({
      hasController: Boolean(serviceWorker.controller),
      hasWaiting: Boolean(worker),
    })) {
      guard.markNotified();
      onReady?.(worker);
    }
  };

  const onControllerChange = () => {
    if (guard.consumeReload()) loc?.reload();
  };
  serviceWorker.addEventListener("controllerchange", onControllerChange);

  const check = () => {
    lastCheckedAt = Date.now();
    registration?.update().catch(() => {});
  };
  const onVisibilityChange = () => {
    if (doc?.visibilityState === "visible"
      && shouldCheckForUpdate(lastCheckedAt, Date.now())) check();
  };

  serviceWorker.register(swUrl, scope ? { scope } : undefined).then((reg) => {
    if (disposed) return;
    registration = reg;
    lastCheckedAt = Date.now();
    notify(); // 前回閉じたときから待機中の版があれば、開いた時点で知らせる
    reg.addEventListener("updatefound", () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener("statechange", () => {
        // installed の時点で registration.waiting がまだ入っていない
        // ことがあるので、worker 本人を渡す
        if (installing.state === "installed") notify(installing);
      });
    });
    intervalId = setIntervalFn(check, UPDATE_CHECK_INTERVAL_MS);
    doc?.addEventListener("visibilitychange", onVisibilityChange);
  }).catch(() => {});

  return {
    applyUpdate(waiting) {
      const target = waiting ?? registration?.waiting;
      if (!target) return false;
      guard.markApplyRequested();
      target.postMessage({ type: "SKIP_WAITING" });
      return true;
    },
    dispose() {
      disposed = true;
      if (intervalId != null) clearIntervalFn(intervalId);
      doc?.removeEventListener("visibilitychange", onVisibilityChange);
      serviceWorker.removeEventListener?.("controllerchange", onControllerChange);
    },
  };
}
