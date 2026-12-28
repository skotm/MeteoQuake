/* ─────────────────────────────────────────────────────
   地震月報ナビ (Seismological Bulletin Navi) 検索API
   https://geppo-navi.yurekura.org/
   気象庁「地震月報（カタログ編）」等のデータを加工した非公式サービス。
   過去地震検索のデータソースとして、気象庁 震度データベース(eqdb)と
   選べるようにするための取得・変換をここにまとめる。
   認証は不要で、CORSも許可されているためブラウザから直接呼べる。
   2025年以降の収録分は気象庁「震源リスト」の暫定値。
   出典表示: 公式の記載例に合わせ、気象庁「地震月報（カタログ編）」
   震源データ・震度データを地震月報ナビを用いて検索・取得した旨を
   画面・詳細カードに明記する(元データと月報ナビのURLはREADMEに併記)。
   ───────────────────────────────────────────────────── */
const GEPPO_API_BASE = "https://geppo-navi.yurekura.org/v1";
export const GEPPO_SEARCH_LIMIT = 200;
export const GEPPO_ATTRIBUTION_TEXT =
  "出典：気象庁「地震月報（カタログ編）」震源データ・震度データを、地震月報ナビを用いて検索・取得した（2025年以降は気象庁「震源リスト」の暫定値）";
export const GEPPO_CARD_COMMENT =
  "出典：気象庁「地震月報（カタログ編）」震源データ・震度データを、地震月報ナビを用いて検索・取得した";

// 検索フォームの「最大震度」選択肢(eqdbのmaxInt値)→ 月報ナビのminintensity値。
// eqdb側の選択肢定義(EQDB_MAX_INT_OPTIONS)と同じ値をキーにする。
export const GEPPO_MIN_INTENSITY_BY_MAX_INT = {
  "1": "1", "2": "2", "3": "3", "4": "4",
  "A": "5-", "B": "5+", "C": "6-", "D": "6+", "7": "7",
};

// 検索フォームの「並び順」選択肢(eqdbのsort値)→ 月報ナビのorderby値。
// S2(最大震度の大きい順)はサーバー側に無いためnullを返し、
// 呼び出し側でクライアント側並べ替え(eqdb側と同等)を行う。
export const GEPPO_ORDERBY_BY_SORT = {
  "S0": "time", "S1": "time-asc", "S2": null, "S3": "magnitude",
};

// 月報ナビの震度表記("7" / "6+" / "6-" / "5+" / "5-" / "4"〜"1"、
// 旧震度階級の区分なし"6" / "5"、"記載なし"等)を、eqdbと同じ
// 10刻みスケール(70=震度7、60=6強、55=6弱、54=旧6、50=5強、45=5弱、
// 44=旧5、40=4 …)に変換する。判定できないものは0。
export function geppoIntensityToScale(raw) {
  if (raw == null) return 0;
  const str = String(raw)
    .replace(/震度/g, "")
    .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .trim();
  if (str.includes("7")) return 70;
  if (str.includes("6")) {
    if (str.includes("+") || str.includes("強")) return 60;
    if (str.includes("-") || str.includes("弱")) return 55;
    return 54; // 旧震度階級(弱/強の区分なし)
  }
  if (str.includes("5")) {
    if (str.includes("+") || str.includes("強")) return 50;
    if (str.includes("-") || str.includes("弱")) return 45;
    return 44; // 旧震度階級(弱/強の区分なし)
  }
  if (str.includes("4")) return 40;
  if (str.includes("3")) return 30;
  if (str.includes("2")) return 20;
  if (str.includes("1")) return 10;
  return 0;
}

// スケール値 → アプリ内の震度キー(quakeCards.jsのmaxScaleToIntensityKeyと同じ対応)。
// このモジュールをReact等に依存させず単体テストできるよう、小さな対応表だけ持つ。
const SCALE_TO_INTENSITY_KEY = {
  10: "1", 20: "2", 30: "3", 40: "4",
  44: "5", 45: "5-", 50: "5+",
  54: "6", 55: "6-", 60: "6+",
  70: "7",
};
export function geppoIntensityToKey(raw) {
  const scale = geppoIntensityToScale(raw);
  return scale > 0 ? (SCALE_TO_INTENSITY_KEY[scale] ?? "?") : "?";
}

// eqdb側の並べ替え・プレビュー変換が読むmaxI欄向けに、月報ナビの
// "5-"/"5+"表記をeqdbと同じ"5弱"/"5強"表記へ寄せる。
// (eqdbIntensityStringToScaleは"-"/"+"を解釈できず旧震度階級として扱ってしまうため)
export function geppoMaxIForEqdbCompat(raw) {
  if (raw == null) return "";
  return String(raw)
    .replace("5-", "5弱").replace("5+", "5強")
    .replace("6-", "6弱").replace("6+", "6強");
}

// ISO形式の発生時刻("2024-01-01T16:10:22.57+09:00")を、
// アプリ内の他の地震カードと揃えた"YYYY/MM/DD HH:MM:SS"表示にする。
// 月報ナビの時刻はJST(+09:00)で返るため、文字列の先頭19文字をそのまま使う。
export function geppoTimeToDisplay(iso) {
  if (!iso || typeof iso !== "string" || iso.length < 19) return "";
  return `${iso.slice(0, 4)}/${iso.slice(5, 7)}/${iso.slice(8, 10)} ${iso.slice(11, 19)}`;
}

function finiteOrNull(v) {
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

// 検索APIの1件(events[])を、検索結果一覧で使う項目形式に変換する。
// eqdb側の結果項目(id / name / mag / maxI / dep)と同じ欄を持たせ、
// 並べ替えバーや長周期プレビュー等の既存処理をそのまま通せるようにする。
// placeNameJa: 座標から判定した日本語震央地名(無ければnull→英語表記を使う)。
export function geppoEventToListItem(event, placeNameJa = null) {
  const mag = finiteOrNull(event?.mag1);
  const depth = finiteOrNull(event?.depth_km);
  const place = placeNameJa || event?.epicenter_name || "震源地不明";
  return {
    ...event,
    source: "geppo",
    id: event?.id || "",
    name: place,
    placeNameJa: placeNameJa || null,
    mag: mag != null ? String(mag) : "",
    maxI: geppoMaxIForEqdbCompat(event?.max_intensity ?? ""),
    dep: depth != null ? `${Math.round(depth)}km` : "",
    ot: geppoTimeToDisplay(event?.time),
  };
}

// 「地震カード」互換の軽量プレビュー形式(eqdbListItemToPreviewと同形)。
export function geppoListItemToPreview(item) {
  const mag = finiteOrNull(item?.mag1 ?? item?.mag);
  const depth = finiteOrNull(item?.depth_km);
  return {
    id: item?.id || "",
    time: geppoTimeToDisplay(item?.time) || item?.ot || "",
    place: item?.name || item?.epicenter_name || "震源地不明",
    maxIntensity: geppoIntensityToKey(item?.max_intensity ?? item?.maxI),
    isForeign: false,
    magnitude: mag != null && mag > 0 ? mag : null,
    depth: depth != null ? Math.round(depth) : null,
    isEqdb: true, // 一覧表示で日時を「YYYY/MM/DD」形式にするための目印(eqdbと共通)
  };
}

// 震央分布(地図上の丸)用の点。月報ナビは一覧の時点で緯度経度が返るため、
// eqdbのような詳細の先読みは不要で、結果一覧から直接作れる。
export function geppoListItemToEpicenterPoint(item) {
  const lat = finiteOrNull(item?.latitude);
  const lon = finiteOrNull(item?.longitude);
  if (lat == null || lon == null) return null;
  const mag = finiteOrNull(item?.mag1 ?? item?.mag);
  const depth = finiteOrNull(item?.depth_km);
  return {
    id: `geppo_${item.id}`,
    latitude: lat,
    longitude: lon,
    magnitude: mag != null && mag > 0 ? mag : null,
    maxIntensityKey: geppoIntensityToKey(item?.max_intensity ?? item?.maxI),
    time: geppoTimeToDisplay(item?.time) || item?.ot || "",
    depth: depth != null ? Math.round(depth) : null,
    place: item?.name || item?.epicenter_name || "震源地不明",
    _geppoListItem: item,
  };
}

// 検索URLを組み立てる(単体テスト用に分離)。
export function buildGeppoSearchUrl({ startDate, endDate, minMag, maxInt, sort, limit = GEPPO_SEARCH_LIMIT, lat, lon, maxRadiusKm, bbox }) {
  const params = new URLSearchParams({
    start: startDate,
    end: endDate,
    limit: String(limit),
    fields: "id,time,latitude,longitude,depth_km,mag1,max_intensity,max_int_code,epicenter_name,catalog",
  });
  const minMagNum = typeof minMag === "number" ? minMag : parseFloat(minMag);
  if (Number.isFinite(minMagNum) && minMagNum > 0) params.set("minmag", String(minMagNum));
  const minIntensity = GEPPO_MIN_INTENSITY_BY_MAX_INT[maxInt];
  if (minIntensity) params.set("minintensity", minIntensity);
  const orderby = GEPPO_ORDERBY_BY_SORT[sort];
  if (orderby) params.set("orderby", orderby);
  if (bbox && [bbox.minLat, bbox.maxLat, bbox.minLon, bbox.maxLon].every(Number.isFinite)) {
    params.set("minlat", String(bbox.minLat));
    params.set("maxlat", String(bbox.maxLat));
    params.set("minlon", String(bbox.minLon));
    params.set("maxlon", String(bbox.maxLon));
  } else if (Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(maxRadiusKm)) {
    params.set("lat", String(lat));
    params.set("lon", String(lon));
    params.set("maxradiuskm", String(maxRadiusKm));
  }
  return `${GEPPO_API_BASE}/events?${params.toString()}`;
}

// 過去地震検索。返り値は { count, returned, hasMore, events }。
// countは条件に合う総数、returnedは今回返った件数(limitまで)。
export async function fetchGeppoSearch(args) {
  const res = await fetch(buildGeppoSearchUrl(args));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const events = Array.isArray(data?.events) ? data.events : [];
  const meta = data?.meta || {};
  return {
    count: typeof meta.count === "number" ? meta.count : events.length,
    returned: typeof meta.returned === "number" ? meta.returned : events.length,
    hasMore: !!meta.has_more,
    events,
  };
}

// 1件の地震の震度詳細(観測点別震度・計測震度・PGAを含む)を取得する。
// REST版の詳細エンドポイントはlimit/offsetを受け付けず、全観測点を一度に返す。
// 震度データが無い地震ではintensityが返らないためnullを返す。
const geppoIntensityCache = new Map();
export async function fetchGeppoIntensityCached(id) {
  if (geppoIntensityCache.has(id)) return geppoIntensityCache.get(id);
  const res = await fetch(`${GEPPO_API_BASE}/intensity/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const intensity = data?.intensity && Array.isArray(data.intensity.observations)
    ? data.intensity
    : null;
  if (intensity) geppoIntensityCache.set(id, intensity);
  return intensity;
}

// 月報ナビの震度詳細を、buildEqdbQuakeCardと同じ「地震カード」共通形式に変換する。
// resolvePrefCity / findAreaCode は geo.js の既存関数を呼び出し側から渡す
// (このモジュールを単体テスト可能に保つため。省略時は都道府県等の解決を省く)。
export function buildGeppoQuakeCard(intensity, listItem, { stations, areasGeoJSON, resolvePrefCity, findAreaCode } = {}) {
  const observations = Array.isArray(intensity?.observations) ? intensity.observations : [];
  const lat = finiteOrNull(intensity?.latitude);
  const lon = finiteOrNull(intensity?.longitude);
  const mag = finiteOrNull(intensity?.mag1);
  const depth = finiteOrNull(intensity?.depth_km);

  // 複数震源(群発地震をまとめた記録等)は全件を地図のバツ印にする(eqdbと同じ扱い)。
  const hypocenters = (Array.isArray(intensity?.hypocenters) ? intensity.hypocenters : [])
    .map(h => ({ latitude: finiteOrNull(h.latitude), longitude: finiteOrNull(h.longitude) }))
    .filter(h => h.latitude != null && h.longitude != null);

  const resolvedPoints = observations.map(obs => {
    const pLat = finiteOrNull(obs.latitude);
    const pLon = finiteOrNull(obs.longitude);
    const name = obs.station_name || "";
    // 都道府県は月報ナビ側が直接返してくれる。市区町村・住所表記は
    // eqdbと同じく観測点マスタとの突き合わせで借りる(解決できなければ
    // prefだけ月報ナビの値を残し、addrは観測点名のまま)。
    const resolved = resolvePrefCity
      ? resolvePrefCity(stations, name, pLat, pLon)
      : { pref: null, city: null, cityCode: null, addr: name };
    return {
      pref: obs.prefecture || resolved.pref || null,
      city: resolved.city || null,
      cityCode: resolved.cityCode || null,
      addr: resolved.addr || name,
      intensityKey: geppoIntensityToKey(obs.intensity ?? obs.intensity_code),
      latitude: pLat,
      longitude: pLon,
      areaCode: findAreaCode ? findAreaCode(stations, name, pLat, pLon, areasGeoJSON) : null,
      // 計測震度・最大加速度(PGA)。既存UIは未知の欄を無視するので、
      // 将来の表示用に持たせておく。
      instrumentalIntensity: finiteOrNull(obs.instrumental_intensity),
      pgaGal: finiteOrNull(obs.pga_gal),
    };
  });

  // 1996年10月の震度階級改定より前かどうか(eqdbと同じ判定)。
  const eventDateStr = String(listItem?.id || intensity?.id || "").slice(0, 8);
  const legacyIntensityScale = eventDateStr.length === 8 && eventDateStr < "19961001";

  return {
    id: `geppo_${listItem?.id || intensity?.id || ""}`,
    time: geppoTimeToDisplay(intensity?.origin_time) || listItem?.ot || "",
    place: intensity?.epicenter_name || listItem?.name || "震源地不明",
    maxIntensity: geppoIntensityToKey(intensity?.max_intensity),
    legacyIntensityScale,
    isForeign: false,
    isEqdb: true, // 日時表示等の既存分岐に乗せるための目印(eqdbと共通)
    magnitude: mag != null && mag > 0 ? mag : null,
    depth: depth != null ? Math.round(depth) : null,
    longPeriod: null,
    latitude: lat,
    longitude: lon,
    hypocenters,
    points: [],
    resolvedPoints,
    domesticTsunami: "None",
    freeFormComment: GEPPO_CARD_COMMENT,
  };
}

// eqdbカードに対応する月報ナビの地震を探すための照合。
// 余震が続く場面で別の地震を拾わないよう、発生時刻±60秒・震央距離30km以内・
// マグニチュード差0.6以内(両方ある場合)を全て満たすものだけを候補にし、
// 候補が複数あって甲乙付けがたい場合はマージしない(nullを返す)。
export function findMatchingGeppoEvent(events, { timeMs, latitude, longitude, magnitude = null }) {
  const candidates = [];
  for (const ev of events || []) {
    const evMs = Date.parse(ev?.time || "");
    const evLat = finiteOrNull(ev?.latitude);
    const evLon = finiteOrNull(ev?.longitude);
    if (!Number.isFinite(evMs) || evLat == null || evLon == null) continue;
    const dtSec = Math.abs(evMs - timeMs) / 1000;
    if (dtSec > 60) continue;
    const dLat = (evLat - latitude) * 111;
    const dLon = (evLon - longitude) * 111 * Math.cos((latitude * Math.PI) / 180);
    const distKm = Math.hypot(dLat, dLon);
    if (distKm > 30) continue;
    const evMag = finiteOrNull(ev?.mag1);
    if (magnitude != null && evMag != null && Math.abs(evMag - magnitude) > 0.6) continue;
    candidates.push({ ev, score: dtSec + distKm });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.score - b.score);
  // 2番目が僅差なら、どちらが同じ地震か断定できないので拾わない。
  if (candidates.length > 1 && candidates[1].score - candidates[0].score < 10) return null;
  return candidates[0].ev;
}

// 月報ナビの観測点別計測震度・最大加速度を、eqdbカードの観測点へマージする。
// 観測点の照合は座標の近さ(約2km以内)を優先し、無ければ観測点名の一致で拾う。
// マージできた点数を返す。カード自体は書き換えず、新しいカードを返す。
export function mergeGeppoMetricsIntoCard(card, intensity) {
  const observations = Array.isArray(intensity?.observations) ? intensity.observations : [];
  if (!card || !Array.isArray(card.resolvedPoints) || observations.length === 0) {
    return { card, mergedCount: 0 };
  }
  const byName = new Map();
  for (const obs of observations) {
    if (obs?.station_name) byName.set(String(obs.station_name).replace(/＊/g, ""), obs);
  }
  let mergedCount = 0;
  const resolvedPoints = card.resolvedPoints.map(pt => {
    let obs = null;
    if (Number.isFinite(pt.latitude) && Number.isFinite(pt.longitude)) {
      let bestDist = 0.02; // 度(約2km)
      for (const o of observations) {
        const oLat = finiteOrNull(o.latitude);
        const oLon = finiteOrNull(o.longitude);
        if (oLat == null || oLon == null) continue;
        const d = Math.hypot(oLat - pt.latitude, oLon - pt.longitude);
        if (d < bestDist) { bestDist = d; obs = o; }
      }
    }
    if (!obs && pt.addr) obs = byName.get(String(pt.addr).replace(/＊/g, "")) || null;
    if (!obs) return pt;
    const instrumentalIntensity = finiteOrNull(obs.instrumental_intensity);
    const pgaGal = finiteOrNull(obs.pga_gal);
    if (instrumentalIntensity == null && pgaGal == null) return pt;
    mergedCount += 1;
    return { ...pt, instrumentalIntensity, pgaGal };
  });
  if (mergedCount === 0) return { card, mergedCount: 0 };
  return {
    card: {
      ...card,
      resolvedPoints,
      freeFormComment: [card.freeFormComment, GEPPO_CARD_COMMENT].filter(Boolean).join("\n"),
    },
    mergedCount,
  };
}
