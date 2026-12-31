import { estimateDisplayLevel } from "../engines/epicenterConfidence";
import { FONT_SANS } from "./fonts";



// 揺れ検知イベント(shakeEvents)に含まれる、個々の「検知済み観測点」
// (event.detections、ShakeDetectionEngineが揺れ有りと判定した観測点の
// 一覧)のidをまとめたSetを作る。realtime-points-layerの各featureに
// isDetectedフラグを立てるために使う(検知済みの観測点だけ縁取りを太い
// 黒にする。別レイヤーで円を重ねる方式は、観測点が密集する場面で円同士が
// 重なり合って黒く塗りつぶれたように見えてしまう問題があったため、この
// 点自体の縁取りを変える方式に変更した)。
export function buildDetectedStationIdSet(shakeEvents) {
  const ids = new Set();
  for (const e of shakeEvents) {
    if (!e.detections) continue;
    for (const d of e.detections) ids.add(d.id);
  }
  return ids;
}

/* ─────────────────────────────────────────────────────
   震源推定(epicenterEstimation.ts / EpicenterEstimator)のマーカー用ヘルパー。
   揺れ検知イベントごとの推定結果(estimateEpicenter()の戻り値)を、
   地図上に置くPoint Featureに変換する。実際の震源とは限らない(あくまで
   検知時刻からの推定値)という性質上、断定的な×印ではなく、円＋十字の
   印にしている（デバッグ表示と同形。symbolレイヤーで描画）。
   ───────────────────────────────────────────────────── */

// estimates: Map<eventId, estimateEpicenter()の戻り値 | null>
// 検知点数が少なすぎて推定不能(null)のイベントは表示しない。
export function buildEpicenterEstimateFeatures(estimates) {
  const features = [];
  const placed = [];
  const allEst = [...estimates.values()].filter(Boolean);
  for (const [eventId, est] of estimates) {
    if (!est) continue;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [est.lon, est.lat] },
      properties: {
        eventId,
        depthKm: Math.round(est.depthKm),
        // 推定マグニチュード(estimateEpicenter側でfitMagnitudeにより算出)。
        // 検知点数が少ない・levelしか無い等で算出できなかった場合はnull。
        magnitude: est.magnitude,
        pointCount: est.pointCount,
        errorLevel: est.errorLevel,
        // 収束判定(EpicenterEstimator側で付与)。「検知点数が十分」かつ
        // 「推定位置がしばらく動いていない」の両方を満たすまでfalseになる。
        // 早い段階の大きくぶれた推定を、確定した推定と見分けられるようにする。
        confirmed: !!est.confirmed,
        // 信頼度(0.00〜1.00)と、それに応じた見え方の段階(0=最も薄い〜3=濃い)。
        // マーカー・ラベルの濃さは、confirmedではなくこちらで決める。
        confidence: est.confidence ?? null,
        level: estimateDisplayLevel(est.confidence),
        // 隣に表示する「推定深さ・推定M」ラベル用のアイコンid。実体は
        // updateEpicenterEstimateLabels側でeventIdごとに1枚だけ登録・
        // 更新するbitmap(registerOrUpdateEpicenterLabelIcon参照)。
        labelIconId: `epicenter-label-${eventId}`,
        labelSide: (() => { const nearIds = [...estimates].filter(([id,q]) => q && Math.abs(q.lat-est.lat)<0.5 && Math.abs(q.lon-est.lon)<0.5).map(([id])=>Number(id)); return nearIds.length>1 && Number(eventId)===Math.max(...nearIds) ? 1 : 0; })(),
      },
    });
  }
  return features;
}

/* ─────────────────────────────────────────────────────
   震源推定マーカーの隣に表示する「推定深さ・推定M」ラベル。
   text-fieldはスタイルにglyphs(フォント配信)が無いと使えない
   (STATION_ICON_KEYSの説明コメント参照)ため、他のラベル同様、
   canvasに焼いたbitmapをicon-imageとして使う。ただし震度キーのような
   固定少数の組み合わせとは違い、深さ・マグニチュードは推定のたびに
   細かく変わる連続値のため、値ごとに新しい画像をaddImageし続けると
   際限なく増えてしまう。そのため「eventIdごとに固定の画像id・固定
   サイズのcanvasを1枚だけ持ち、内容が変わったらupdateImageで差し替える」
   方式にして、登録数をイベント数(通常は数件)の範囲に収める。
   ───────────────────────────────────────────────────── */
const EPICENTER_LABEL_CANVAS_WIDTH = 240;
const EPICENTER_LABEL_CANVAS_HEIGHT = 84;
// icon-imageは1つのbitmap内での座標(ピクセル)基準で解像度非依存に描画
// したいため、実際の表示解像度より高い倍率で焼いておく(文字がぼやけない
// ように)。station iconのSTATION_ICON_BASE_RADIUS同様の考え方。
export const EPICENTER_LABEL_CANVAS_SCALE = 2;

// depthKm・magnitudeから表示テキスト(2行)を組み立てる。呼び出し側の
// drawEpicenterLabelCanvas・updateEpicenterEstimateLabelsの両方から、
// 同じ内容かどうかの比較にも使う。
export function buildEpicenterLabelText(depthKm, magnitude, placeName = null) {
  const line1 = placeName ?? "";
  const line2 = magnitude != null ? `M${magnitude.toFixed(1)} · 深さ${depthKm}km程度` : `M-- · 深さ${depthKm}km程度`;
  return `${line1}\n${line2}`;
}

// 推定Mが探索範囲(通常3.0〜8.0、EEW連動時3.0〜8.6)の端に張り付いているとき(magnitudeBound: 'low'/'high')、
// 端に張り付いた値は、その値そのものではないので、Mの値の後ろに、二重のシェブロンの矢印を
// 描いて区別する。
//   'high' → 上向き(▲▲)= 上限以上の大規模な地震
//   'low'  → 下向き(▼▼)= M3.0以下の弱い地震
// 矢印は、フォントの文字(⇡⇣など)ではなく、SVGのパスデータをCanvasで描く図形にしている。
// 端末のフォントに、その文字が無いと、□(豆腐)になるため。
export function magnitudeArrowDirection(magnitudeBound) {
  return magnitudeBound === "high" ? "up" : magnitudeBound === "low" ? "down" : null;
}

// 二重シェブロンのSVGパス(丸い線端・丸い接合、線の太さ89、頂点の角度90度、2段の間隔331)。
// 提示された矢印の画像と、画素で比べて、一致度(IoU)0.99になるように求めた寸法。
// 座標は、線の太さを含めた外形が、(0,0)〜(563,657)に収まるように正規化してある。
const DOUBLE_CHEVRON_PATH = "M44.5 281.5L281.5 44.5L518.5 281.5M44.5 612.5L281.5 375.5L518.5 612.5";
const DOUBLE_CHEVRON_WIDTH = 563;
const DOUBLE_CHEVRON_HEIGHT = 657;
const DOUBLE_CHEVRON_STROKE = 89;

// 二重シェブロンの矢印の、描く高さに対する幅
const DOUBLE_CHEVRON_ASPECT = DOUBLE_CHEVRON_WIDTH / DOUBLE_CHEVRON_HEIGHT;

// (x, y)を左上として、高さheightの二重シェブロンを描く。direction: 'up' | 'down'
function drawDoubleChevron(ctx, x, y, height, direction, color) {
  const k = height / DOUBLE_CHEVRON_HEIGHT;
  ctx.save();
  if (direction === "down") {
    ctx.translate(x, y + height);
    ctx.scale(k, -k); // 上下を反転
  } else {
    ctx.translate(x, y);
    ctx.scale(k, k);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = DOUBLE_CHEVRON_STROKE;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke(new Path2D(DOUBLE_CHEVRON_PATH));
  ctx.restore();
}

// confidence: 信頼度(0.00〜1.00)。あれば、2行目のM(推定マグニチュード)の右に小さく
// 添える(要件: 推定Mと同じ行の、Mの右に小さく表示)。
export function drawEpicenterLabelCanvas(depthKm, magnitude, confidence = null, magnitudeBound = null, placeName = null, leaderSide = 0) {
  const w = EPICENTER_LABEL_CANVAS_WIDTH * EPICENTER_LABEL_CANVAS_SCALE;
  const h = EPICENTER_LABEL_CANVAS_HEIGHT * EPICENTER_LABEL_CANVAS_SCALE;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  const S = EPICENTER_LABEL_CANVAS_SCALE;
  const [line1, line2] = buildEpicenterLabelText(depthKm, magnitude, placeName).split("\n");
  const placeFontSize = 13 * S;
  const fontSize = 17 * S;
  const paddingX = (leaderSide === 0 ? 10 : 42) * S;
  const paddingY = 5 * S;
  const arrowDirection = magnitude != null ? magnitudeArrowDirection(magnitudeBound) : null;
  const arrowHeight = fontSize * 0.9;
  const arrowWidth = arrowHeight * DOUBLE_CHEVRON_ASPECT;
  const arrowGap = 5 * S;
  const arrowBlock = arrowDirection ? arrowGap + arrowWidth : 0;
  ctx.font = `600 ${placeFontSize}px ${FONT_SANS}`;
  const line1Width = line1 ? ctx.measureText(line1).width : 0;
  ctx.font = `700 ${fontSize}px ${FONT_SANS}`;
  const line2Width = ctx.measureText(line2).width;
  const textWidth = Math.max(line1Width, line2Width + arrowBlock);
  const shrink = Math.min(1, (110 * S) / Math.max(1, textWidth));
  const gaugeWidth = 110 * S; // 文字の長さで変わらない固定長
  // 黒い塗りつぶしは置かず、文字の影だけで読めるようにする(A2a案)。
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.shadowColor = "rgba(30,38,48,0.9)";
  ctx.shadowBlur = 4 * S;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 1 * S;
  ctx.save(); ctx.translate(paddingX, paddingY); ctx.scale(shrink, shrink); ctx.translate(-paddingX, -paddingY);
  let y = paddingY;
  if (line1) {
    ctx.font = `600 ${placeFontSize}px ${FONT_SANS}`;
    ctx.fillStyle = "rgba(255,255,255,0.88)";
    ctx.fillText(line1, paddingX, y);
    y += placeFontSize * 1.25;
  }
  ctx.font = `700 ${fontSize}px ${FONT_SANS}`;
  ctx.fillStyle = "#FFFFFF";
  // 矢印はMの値の直後(深さの前)に置く。行末だと深さの後ろに付いて見えるため。
  const mPart = line2.split(" · ")[0];
  const restPart = line2.slice(mPart.length);
  ctx.fillText(mPart, paddingX, y);
  let x = paddingX + ctx.measureText(mPart).width;
  if (arrowDirection) {
    drawDoubleChevron(ctx, x + arrowGap, y + (fontSize - arrowHeight) / 2, arrowHeight, arrowDirection, "#FFFFFF");
    x += arrowGap + arrowWidth;
  }
  ctx.fillText(restPart, x, y);
  y += fontSize * 1.15 + 2 * S;
  ctx.restore();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  if (confidence != null) {
    const gaugeH = 4 * S;
    const r = gaugeH / 2;
    ctx.beginPath(); ctx.roundRect(paddingX, y, gaugeWidth, gaugeH, r);
    ctx.fillStyle = "rgba(30,38,48,0.45)"; ctx.fill();
    const filled = Math.max(gaugeH, gaugeWidth * Math.min(1, Math.max(0, confidence)));
    ctx.beginPath(); ctx.roundRect(paddingX, y, filled, gaugeH, r);
    ctx.fillStyle = confidence >= 0.7 ? "#34C759" : confidence >= 0.4 ? "#FF9500" : "#FF3B30";
    ctx.fill();
  }
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 1.6 * S;
  if (leaderSide !== 0) { ctx.beginPath();
  const ly = leaderSide < 0 ? h - 6 * S : 6 * S;
  ctx.moveTo(2 * S, ly); ctx.lineTo(24 * S, h / 2); ctx.lineTo(38 * S, h / 2); ctx.stroke(); }
  return ctx.getImageData(0, 0, w, h);
}

// map: MapLibreのMapインスタンス。cacheRef: { current: Map<eventId, text> }
// (前回登録した内容を覚えておき、変化していなければupdateImageを呼ばずに
// スキップするための単純なキャッシュ)。
export function updateEpicenterEstimateLabels(map, estimates, cacheRef, placeNameFor = null) {
  if (!cacheRef.current) cacheRef.current = new Map();
  const cache = cacheRef.current;
  const activeIds = new Set();

  const placedLabels = [];
  for (const [eventId, est] of estimates) {
    if (!est) continue;
    const allLabels = [...estimates.values()].filter(Boolean);
    const nearOther = allLabels.some(q => q !== est && Math.abs(q.lat - est.lat) < 0.5 && Math.abs(q.lon - est.lon) < 0.5);
    const nearIds = [...estimates].filter(([id,q]) => q && Math.abs(q.lat-est.lat)<0.5 && Math.abs(q.lon-est.lon)<0.5).map(([id])=>Number(id));
    const leaderSide = nearIds.length>1 && Number(eventId)===Math.max(...nearIds) ? 1 : 0;
    placedLabels.push(est);
    activeIds.add(eventId);
    const imageId = `epicenter-label-${eventId}`;
    // 信頼度も内容の一部(変わったらラベルを描き直す)
    const placeName = placeNameFor ? placeNameFor(est) : null;
    const text = `${buildEpicenterLabelText(Math.round(est.depthKm), est.magnitude, placeName)}|${est.confidence != null ? est.confidence.toFixed(2) : ""}|${est.magnitudeBound ?? ""}|${leaderSide}`;
    if (cache.get(eventId) === text) continue; // 内容が変わっていなければ何もしない

    const imageData = drawEpicenterLabelCanvas(Math.round(est.depthKm), est.magnitude, est.confidence ?? null, est.magnitudeBound ?? null, placeName, leaderSide);
    if (map.hasImage(imageId)) {
      map.updateImage(imageId, imageData);
    } else {
      map.addImage(imageId, imageData, { pixelRatio: EPICENTER_LABEL_CANVAS_SCALE });
    }
    cache.set(eventId, text);
  }

  // もう存在しないイベントの画像を掃除する(放置すると際限なく増えるため)。
  // ただし、消えた瞬間には掃除せず、EPICENTER_LABEL_REMOVE_GRACE_MSだけ残す。
  // 地図のデータ更新(setData)は非同期で、イベントが消えた直後も、MapLibreは
  // しばらく前のデータでラベルを描こうとして画像を要求する。その時に画像が無いと
  // 「Image ... could not be loaded」の警告が出ていた。
  let goneSince = goneSinceByCache.get(cache);
  if (!goneSince) { goneSince = new Map(); goneSinceByCache.set(cache, goneSince); }
  const nowMs = Date.now();
  for (const eventId of [...cache.keys()]) {
    if (activeIds.has(eventId)) { goneSince.delete(eventId); continue; }
    if (!goneSince.has(eventId)) goneSince.set(eventId, nowMs);
    if (nowMs - goneSince.get(eventId) < EPICENTER_LABEL_REMOVE_GRACE_MS) continue;
    const imageId = `epicenter-label-${eventId}`;
    if (map.hasImage(imageId)) map.removeImage(imageId);
    cache.delete(eventId);
    goneSince.delete(eventId);
  }
}

// 消えたイベントのラベル画像を、掃除するまで残しておく時間
const EPICENTER_LABEL_REMOVE_GRACE_MS = 3000;
// cache(Map)ごとの「いつからイベントが無いか」の記録
const goneSinceByCache = new WeakMap();

/* ─────────────────────────────────────────────────────
   地震検知テスト(shakeTestSimulation.ts)用: テストで「実際に」設定した
   震源(=正解の座標)を示す、菱形(縁が黒い白い四角)のマーカー用ヘルパー。
   検知した震源(推定値・円＋十字)と見分けが付くよう、あえて別の形にして
   いる。震源推定マーカーの下に敷く前提(重なった時に検知側が見えるように、
   レイヤー追加順を推定マーカーより先にする)。
   ───────────────────────────────────────────────────── */
const TRUE_EPICENTER_MARKER_HALF_SIZE_METERS = 9000; // 菱形の中心から頂点までの距離

function buildTrueEpicenterDiamondCoords(lon, lat) {
  const latRad = lat * Math.PI / 180;
  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * Math.max(0.000001, Math.cos(latRad));
  const dx = TRUE_EPICENTER_MARKER_HALF_SIZE_METERS / metersPerDegLon;
  const dy = TRUE_EPICENTER_MARKER_HALF_SIZE_METERS / metersPerDegLat;
  // 上→右→下→左→上、の順で菱形(正方形を45度回転させた形)の頂点を結ぶ。
  return [[lon, lat + dy], [lon + dx, lat], [lon, lat - dy], [lon - dx, lat], [lon, lat + dy]];
}

// trueEpicenters: { lat, lon }[] (地震検知テストが実行中でなければ空配列)
export function buildTrueEpicenterFeatures(trueEpicenters) {
  if (!trueEpicenters || trueEpicenters.length === 0) return [];
  return trueEpicenters.map(trueEpicenter => ({
    type: "Feature",
    geometry: { type: "Polygon", coordinates: [buildTrueEpicenterDiamondCoords(trueEpicenter.lon, trueEpicenter.lat)] },
    properties: {},
  }));
}
