import { THEME_TOKENS } from "./theme";
import { Protocol } from "pmtiles";


/* ─────────────────────────────────────────────────────
   MAPLIBRE LOADER
   CDNからmaplibre-gl本体とCSSを動的読み込みする
   （Reactアーティファクト環境にはnpmパッケージが無いため）
   ───────────────────────────────────────────────────── */
// CDNから読み込むライブラリのバージョン(固定)。設定画面のライセンス表示(SettingsBody)もこの値を使う。
// バージョンを上げる時は、public/licenses/ のライセンス全文も、そのバージョンの上流のLICENSEに更新すること。
export const MAPLIBRE_VERSION = "4.7.1";
export const TURF_VERSION = "6.5.0";
const MAPLIBRE_JS  = `https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/${MAPLIBRE_VERSION}/maplibre-gl.js`;
const MAPLIBRE_CSS = `https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/${MAPLIBRE_VERSION}/maplibre-gl.css`;

let pmtilesProtocolRegistered = false;
function registerPmtilesProtocol(maplibregl) {
  if (pmtilesProtocolRegistered || !maplibregl?.addProtocol) return;
  const protocol = new Protocol();
  maplibregl.addProtocol("pmtiles", protocol.tile);
  pmtilesProtocolRegistered = true;
}

let maplibreLoadPromise = null;
export function loadMapLibre() {
  if (window.maplibregl) { registerPmtilesProtocol(window.maplibregl); return Promise.resolve(window.maplibregl); }
  if (maplibreLoadPromise) return maplibreLoadPromise;

  maplibreLoadPromise = new Promise((resolve, reject) => {
    if (!document.querySelector(`link[href="${MAPLIBRE_CSS}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = MAPLIBRE_CSS;
      document.head.appendChild(link);
    }
    const existing = document.querySelector(`script[src="${MAPLIBRE_JS}"]`);
    if (existing) {
      existing.addEventListener("load", () => { registerPmtilesProtocol(window.maplibregl); resolve(window.maplibregl); });
      return;
    }
    const script = document.createElement("script");
    script.src = MAPLIBRE_JS;
    script.async = true;
    script.onload = () => { registerPmtilesProtocol(window.maplibregl); resolve(window.maplibregl); };
    script.onerror = () => reject(new Error("MapLibre GL JS の読み込みに失敗しました"));
    document.head.appendChild(script);
  });

  return maplibreLoadPromise;
}

/* ─────────────────────────────────────────────────────
   GEO DATA LOADER
   /map/world.json (GeometryCollection・国境) と
   /map/prefectures.json (FeatureCollection・都道府県) を取得し、
   ブラウザの localStorage にキャッシュする。
   ファイル構成:
     public/
     └─ map/
        ├─ world.json
        └─ prefectures.json

   注意: localStorage は容量上限が一般的に 5〜10MB 程度(ブラウザ依存)。
   world.json は比較的大きいファイルのため、容量超過時は保存に失敗することがある。
   その場合は例外を握りつぶしてキャッシュなしで動作を継続する
   (=毎回ネットワークから取得するだけで、アプリ自体は問題なく動く)。

   localStorageではなく Cache API (caches.open) を使う理由:
   - localStorageは5〜10MB程度(ブラウザ依存)しか使えず、world.jsonや
     細分区域.json(いずれも10MB超)を保存しようとすると容量超過しやすい。
   - Cache APIはResponseをそのまま保存できるため文字列化(JSON.stringify/parse)の
     コストが無く、上限もブラウザの空きディスク容量に応じて大きく取れる。
   - Service Worker無し(ページのJSから直接)でも caches.open() だけで利用できる。
   ───────────────────────────────────────────────────── */
const GEO_CACHE_VERSION = "v2"; // データ更新時はここを上げるとキャッシュを無効化できる
const GEO_CACHE_NAME = `bosai-geo-${GEO_CACHE_VERSION}`;

// Cache APIが使えない環境(プライベートブラウジング等で無効化されている場合や
// 古いブラウザ)でも、キャッシュを諦めるだけで動作は継続できるようにする。
function isCacheApiAvailable() {
  return typeof caches !== "undefined";
}

export async function cachedFetchJSON(url) {
  if (!isCacheApiAvailable()) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} の取得に失敗しました (${res.status})`);
    return res.json();
  }

  try {
    const cache = await caches.open(GEO_CACHE_NAME);
    const cached = await cache.match(url);
    if (cached) {
      try {
        return await cached.json();
      } catch {
        // 壊れたキャッシュ(ファイルが無い時にdevサーバーが返したindex.htmlなど)は
        // 捨てて、下で取り直す。
        await cache.delete(url);
      }
    }

    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} の取得に失敗しました (${res.status})`);
    // ファイルが無い時、SPAのdevサーバー等はindex.html(HTML)をステータス200で返す。
    // それをキャッシュしてしまうと、後でファイルを置いても壊れたキャッシュが残り続けるため、
    // JSONでない(HTMLの)レスポンスはキャッシュせずエラーにする。
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("text/html")) {
      throw new Error(`${url} がJSONではなくHTMLを返しました(ファイルが無い可能性があります)`);
    }
    // レスポンスはストリームなので、キャッシュ保存用と読み取り用で複製してから使う
    await cache.put(url, res.clone());
    return res.json();
  } catch (err) {
    // QuotaExceededError などでキャッシュの読み書きに失敗した場合は、
    // キャッシュを諦めて素のfetchにフォールバックする(アプリ自体は動作を継続)。
    console.warn(`地図データのキャッシュ(Cache API)に失敗しました(${url})。`, err);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} の取得に失敗しました (${res.status})`);
    return res.json();
  }
}

// PMTiles(事前タイル化済み)が配信されているか確認する。CIでGeoJSONから生成され、
// 無い環境(開発時等)ではGeoJSONにフォールバックする。
const pmtilesCheckCache = new Map();
export function pmtilesUrl(name) {
  return `${import.meta.env.BASE_URL}map/${name}.pmtiles`;
}
export function checkPmtiles(name) {
  if (!pmtilesCheckCache.has(name)) {
    pmtilesCheckCache.set(name, fetch(pmtilesUrl(name), { method: "HEAD" })
      .then((res) => res.ok && !(res.headers.get("content-type") || "").includes("text/html"))
      .catch(() => false));
  }
  return pmtilesCheckCache.get(name);
}

// 起動時に必要な土台データ(国境・都道府県)だけを読み込む。
// 細分区域.json(約8MB)は起動には不要(地震の震度塗り・EEW予想震度の塗りで初めて
// 必要になる)ため、loadAreasGeoData()に分離して遅延読み込みする(要件R1)。
// 起動時に8MBのJSON.parseとMapLibreワーカーでのタイル化まで走ると、地図が
// 操作可能になるまでの時間が大きく延びてしまうため。
let baseGeoDataPromise = null;
export function loadBaseGeoData() {
  if (baseGeoDataPromise) return baseGeoDataPromise;
  // 世界地図はPMTiles化すると逆に大きくなるためGeoJSONのまま。都道府県だけPMTiles化する。
  baseGeoDataPromise = checkPmtiles("prefectures")
    .then((hasPref) => Promise.all([
      cachedFetchJSON(`${import.meta.env.BASE_URL}map/world.json`),
      hasPref ? Promise.resolve(null) : cachedFetchJSON(`${import.meta.env.BASE_URL}map/prefectures.json`),
    ]).then(([world, prefectures]) => ({ world, prefectures, pmtiles: hasPref })));
  return baseGeoDataPromise;
}

// 都道府県データだけを読み込む(サブウィンドウ用。世界地図は読まない)。
let prefecturesDataPromise = null;
export function loadPrefecturesData() {
  if (prefecturesDataPromise) return prefecturesDataPromise;
  prefecturesDataPromise = checkPmtiles("prefectures").then((hasPref) => {
    if (hasPref) return { world: null, prefectures: null, pmtiles: true, prefecturesOnly: true };
    return cachedFetchJSON(`${import.meta.env.BASE_URL}map/prefectures.json`)
      .then((prefectures) => ({ world: null, prefectures }));
  });
  return prefecturesDataPromise;
}

// 細分区域データ(細分区域.json)だけを読み込む。初回に必要になった時点で呼ばれる。
let areasGeoDataPromise = null;
export function loadAreasGeoData() {
  if (areasGeoDataPromise) return areasGeoDataPromise;
  areasGeoDataPromise = cachedFetchJSON(`${import.meta.env.BASE_URL}map/細分区域.json`);
  return areasGeoDataPromise;
}

// 土台+細分区域の全データを返す(従来の契約)。データだけが欲しい呼び出し側
// (観測点の区域解決など)はこちらを使い続けてよい。
let geoDataPromise = null;
export function loadGeoData() {
  if (geoDataPromise) return geoDataPromise;
  geoDataPromise = Promise.all([loadBaseGeoData(), loadAreasGeoData()])
    .then(([base, areas]) => ({ ...base, areas }));
  return geoDataPromise;
}

/* ─────────────────────────────────────────────────────
   断層(faults.geojson)・プレート境界(plate-boundaries.json)データ。
   いずれも数MB規模のファイルのため、world.json等とは違いアプリ起動時には
   読み込まず、設定でトグルが最初にONにされたタイミングで遅延読み込みする
   (loadGeoDataと同様、一度取得したPromiseはキャッシュして使い回す)。
   ファイル構成:
     public/
     └─ map/
        ├─ faults.geojson
        └─ plate-boundaries.json
   ───────────────────────────────────────────────────── */
let faultsDataPromise = null;
export function loadFaultsData() {
  if (faultsDataPromise) return faultsDataPromise;
  faultsDataPromise = cachedFetchJSON(`${import.meta.env.BASE_URL}map/faults.geojson`);
  return faultsDataPromise;
}

let plateBoundariesDataPromise = null;
export function loadPlateBoundariesData() {
  if (plateBoundariesDataPromise) return plateBoundariesDataPromise;
  plateBoundariesDataPromise = cachedFetchJSON(`${import.meta.env.BASE_URL}map/plate-boundaries.json`);
  return plateBoundariesDataPromise;
}

// 震央地名(気象庁の震央地名区域)データ。緊急地震速報テスト配信で「地図をタップして
// 震源を指定」した時に、タップ地点から震源地名を自動判定するためだけに使うので、
// 断層・プレート境界と同様、実験的機能が実際に使われた時だけ遅延読み込みする。
// ファイル: public/map/ep.json
// (以前は震央地名_geo.jsonという漢字入りファイル名だったが、環境によって
//  URLエンコード周りの問題を起こしうるためep.jsonに変更した)
let epicenterNamesDataPromise = null;
export function loadEpicenterNamesData() {
  if (epicenterNamesDataPromise) return epicenterNamesDataPromise;
  epicenterNamesDataPromise = cachedFetchJSON(`${import.meta.env.BASE_URL}map/ep.json`);
  return epicenterNamesDataPromise;
}

// 津波予報区(海岸線)データ。津波情報の詳細を開いた時だけ、対象の予報区を
// 塗り分けるために遅延読み込みする(断層・プレート境界と同じ理由・同じ方式)。
// ファイル: public/map/tsunami-areas.json
let tsunamiAreasDataPromise = null;
export function loadTsunamiAreasData() {
  if (tsunamiAreasDataPromise) return tsunamiAreasDataPromise;
  tsunamiAreasDataPromise = cachedFetchJSON(`${import.meta.env.BASE_URL}map/tsunami-areas.json`);
  return tsunamiAreasDataPromise;
}

/* ─────────────────────────────────────────────────────
   MAPLIBREスタイル生成
   ローカルのworld.json(GeometryCollection)・prefectures.json(FeatureCollection)を
   そのままGeoJSONソースとしてMapLibreに渡し、ダークテーマで塗り分ける。
   外部タイルサーバー・外部スタイルには一切依存しない。

   細分区域(areas)は起動時のスタイルには含めない(要件R1)。震度分布・EEW予想
   震度の塗りが初めて必要になった時点で、addAreasSourceAndLayers()で
   ソース/レイヤーを後付けする。実際の色は、塗りが有効な間だけ
   feature-state(setFeatureState)で区域ごとに動的に設定され、レイヤー自体の
   paintは初期値(無色・透明)のままである点は従来どおり。

   【レイヤー追加の原則(要件R5)】初期スタイルに含めるのは、起動直後から常時
   表示する土台(国境・都道府県)だけにする。常時表示でないレイヤーは、実データ
   (数MB級のGeoJSON)を起動時に読み込まず、初めて必要になった時点で
   「データ読み込み → addSource/addLayer」で後付けすること。
   既存の実例: 細分区域(本ファイルのaddAreasSourceAndLayers)、断層・プレート
   境界・津波予報区(トグル/詳細表示のタイミングで読み込み)、市区町村塗り・
   天気レーダー(MapCanvas側で必要時に追加)。空のGeoJSONソースだけを
   初期化時に登録しておくのは、データが無ければ実質コストが無いため許容する。
   ───────────────────────────────────────────────────── */
export function buildMapStyle({ world, prefectures, pmtiles, prefecturesOnly }, mapColors = THEME_TOKENS.dark) {
  return {
    version: 8,
    sources: pmtiles ? {
      // PMTiles(事前タイル化済み)。表示範囲のタイルだけ読むためメモリが軽い。
      ...(world ? { world: { type: "geojson", data: world, maxzoom: 12 } } : {}),
      prefectures: { type: "vector", url: `pmtiles://${pmtilesUrl("prefectures")}` },
    } : {
      // maxzoomを既定(18)より下げ、深いズーム分のタイル化メモリを抑える。
      // 表示はmaxzoom以降オーバーズームで拡大されるため見た目は変わらない。
      // worldがnullの場合は世界地図を含めない(サブウィンドウの日本周辺のみ表示)。
      ...(world ? { world: { type: "geojson", data: world, maxzoom: 12 } } : {}),
      prefectures: { type: "geojson", data: prefectures, maxzoom: 12 },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": mapColors.mapBg } },
      ...(world ? [
        {
          id: "world-fill", type: "fill", source: "world", 
          paint: { "fill-color": mapColors.mapWorldFill },
        },
        {
          id: "world-line", type: "line", source: "world", 
          paint: { "line-color": mapColors.mapWorldLine, "line-width": 0.5 },
        },
      ] : []),
      {
        id: "prefectures-fill", type: "fill", source: "prefectures", ...(pmtiles ? { "source-layer": "prefectures" } : {}),
        paint: { "fill-color": mapColors.mapPrefFill },
      },
      {
        id: "prefectures-line", type: "line", source: "prefectures", ...(pmtiles ? { "source-layer": "prefectures" } : {}),
        paint: { "line-color": mapColors.mapPrefLine, "line-width": 0.6 },
      },
    ],
  };
}

// 細分区域のソース/レイヤーを、既に生成済みの地図へ後付けする(要件R1)。
// idをproperties.code(気象庁の細分区域コード)に昇格しておくことで、
// setFeatureState({ source: "areas", id: code }, ...) で個別に塗り分けできる。
// beforeIdには、従来(初期スタイルに含まれていた頃)の重なり順を保つための
// 挿入位置を指定する。既に追加済みなら何もしない。
export function addAreasSourceAndLayers(map, areas, beforeId) {
  if (map.getSource("areas")) return false;
  if (areas) {
    map.addSource("areas", { type: "geojson", data: areas, promoteId: "code", maxzoom: 12 });
  } else {
    map.addSource("areas", { type: "vector", url: `pmtiles://${pmtilesUrl("areas")}`, promoteId: { areas: "code" } });
  }
  map.addLayer({
    // 震度分布(細分区域ごとの塗り分け)。feature-stateが無い区域は透明のまま。
    id: "areas-intensity-fill", type: "fill", source: "areas", ...(areas ? {} : { "source-layer": "areas" }),
    paint: {
      "fill-color": ["coalesce", ["feature-state", "color"], "rgba(0,0,0,0)"],
      "fill-opacity": 0.75,
    },
  }, beforeId);
  map.addLayer({
    id: "areas-intensity-line", type: "line", source: "areas", ...(areas ? {} : { "source-layer": "areas" }),
    paint: {
      "line-color": "rgba(0,0,0,0.35)",
      "line-width": ["coalesce", ["feature-state", "hasIntensity"], 0],
    },
  }, beforeId);
  return true;
}

/* ───────────────────────────────────────
   TURF LOADER(台風の予報円など、気象タブで使う幾何計算)
   CDNからturf.jsを動的に読み込む
   ─────────────────────────────────────── */
const TURF_JS = `https://cdn.jsdelivr.net/npm/@turf/turf@${TURF_VERSION}/turf.min.js`;
let turfLoadPromise = null;

export function loadTurf() {
  if (window.turf) return Promise.resolve(window.turf);
  if (turfLoadPromise) return turfLoadPromise;

  turfLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${TURF_JS}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(window.turf));
      return;
    }
    const script = document.createElement("script");
    script.src = TURF_JS;
    script.async = true;
    script.onload = () => resolve(window.turf);
    script.onerror = () => reject(new Error("turf.js の読み込みに失敗しました"));
    document.head.appendChild(script);
  });

  return turfLoadPromise;
}
