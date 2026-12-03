import { findAreaNameByPoint } from "./geo";
import { INTENSITY_SCALE_CODE, instrumentalIntensityToScaleKey } from "./testSimulation";
import { publishedDepthKm, publishedMagnitude } from "./simEewRules";

/* ─────────────────────────────────────────────────────
   EEW連動シミュレーションで発生した地震について、観測結果から出す地震情報
   (震度速報・震源に関する情報・震源・震度に関する情報)の、発表判定とカード生成。

   EEW(緊急地震速報)が「予測」であるのに対し、こちらは「観測した結果」の発表で、
   気象庁の地震情報の段階・形式にそろえる。実データ側のカード(toQuakeCard /
   buildTestQuakeStageCard)と同じ形のカードを作り、mergeQuakeCardsで段階的に
   統合される前提。シミュレーション由来の情報であることは isTest / isSimInfo で示す。

   震源・Mは震源推定の最終値(発表値の刻みに丸めたもの)を使う。津波については、
   シミュレーションに津波の評価が無いため、震度速報では「調査中」(Checking)のままにし、
   震源に関する情報・震源・震度に関する情報では津波情報そのものを表示しない
   (domesticTsunami: null。表示側もこの組み合わせでは津波行を出さない)。
   ───────────────────────────────────────────────────── */
export const SIM_INFO_RULES = Object.freeze({
  // 震度速報の第1報: 発生(推定の発生時刻)からこの時間が過ぎてから出す(1分10秒)。
  PROMPT_DELAY_MS: 70000,
  // 震度速報どうしの最小間隔: 続報が連続で出ないよう、第1報・続報の間は最低この時間を空ける。
  PROMPT_MIN_INTERVAL_MS: 10000,
  // 確定(震源・震度に関する情報)の判定: 計測震度がこの値以上の観測点が無くなってから、
  // DETAIL_QUIET_MSが過ぎたら出す(EEWの終了条件とは独立に、情報側で数える)。
  DETAIL_QUIET_INTENSITY: 2.0,
  DETAIL_QUIET_MS: 20000,
  // 確定の打ち切り: 追跡を始めてからこの時間が過ぎたら、揺れが続いていても確定を出す。
  DETAIL_MAX_MS: 600000,
  // 震度速報・震源に関する情報の条件: この計測震度以上を観測した地域があること(震度3)。
  PROMPT_MIN_INTENSITY: 3.0,
  // 震源・震度に関する情報の条件と、観測点一覧に載せる下限(震度1 = 計測震度0.5)。
  DETAIL_MIN_INTENSITY: 0.5,
  // 確定(震源・震度に関する情報)の後、イベントが見えなくなってから訂正を受け付ける猶予。
  CORRECTION_GRACE_MS: 60000,
  // 震源に関する情報と震源・震度に関する情報を同時に出さないための最小間隔。
  // 終了時に②が初めて出る場合でも、③はこの時間が過ぎてから出す。
  DESTINATION_DETAIL_GAP_MS: 10000,
  // 震源に関する情報は、震度速報(第1報)から最短でもこの時間は空けて発表する。
  DESTINATION_MIN_AFTER_PROMPT_MS: 30000,
});

function pad2(n) { return String(n).padStart(2, "0"); }

// カードの時刻形式("YYYY/MM/DD HH:mm:ss"、端末のローカル時刻。テスト地震カードと同じ)。
export function formatCardTime(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/* 観測スナップショット: 検知点(観測点ごとのピーク震度)から、その時点の観測結果を集計する。
   detections: [{ id, lat, lon, intensity }] intensity は計測震度(連続値)。
   areaCache: 観測点id → 細分区域名 のキャッシュ(Map)。呼び出し側が保持し、使い回す。
   stationNameOf: 観測点id → 観測点名(一覧表示用)。無ければnullを返してよい。
   opts.excludeFromMax: 最大震度の集計から除く検知点の判定(S-net等の海底観測点)。
   除かれた点も、地域集計と観測点一覧には残る(最大震度にだけ含めない)。 */
export function buildObservedSnapshot(detections, areasGeoJSON, areaCache, stationNameOf, opts) {
  const areaValues = new Map();
  const stationPoints = [];
  let maxValue = -Infinity;
  for (const d of detections || []) {
    const v = d?.intensity;
    if (!Number.isFinite(v)) continue;
    if (!(opts?.excludeFromMax?.(d) ?? false) && v > maxValue) maxValue = v;
    let area = areaCache?.get(d.id);
    if (area === undefined) {
      area = areasGeoJSON ? findAreaNameByPoint(areasGeoJSON, d.lat, d.lon) : null;
      if (areaCache) areaCache.set(d.id, area);
    }
    if (area && v > (areaValues.get(area) ?? -Infinity)) areaValues.set(area, v);
    if (v >= SIM_INFO_RULES.DETAIL_MIN_INTENSITY) {
      stationPoints.push({
        pref: "", addr: stationNameOf?.(d.id) || `観測点${d.id}`,
        scale: INTENSITY_SCALE_CODE[instrumentalIntensityToScaleKey(v)] ?? 10, isArea: false,
        // シミュレーションの観測点は気象庁の観測点マスタに無いため、名前の突き合わせでは
        // 地図に出せない。座標と細分区域名を一緒に持たせ、resolveStationPointsが
        // マスタを引かずにそのまま使えるようにする。
        latitude: d.lat, longitude: d.lon, areaName: area ?? null,
      });
    }
  }
  stationPoints.sort((a, b) => b.scale - a.scale);
  const promptAreas = [];
  for (const [name, v] of areaValues) {
    if (v >= SIM_INFO_RULES.PROMPT_MIN_INTENSITY) {
      promptAreas.push({ name, value: v, key: instrumentalIntensityToScaleKey(v) });
    }
  }
  promptAreas.sort((a, b) => b.value - a.value);
  if (!Number.isFinite(maxValue)) maxValue = -3;
  return {
    areaValues, promptAreas, stationPoints,
    maxValue, maxKey: instrumentalIntensityToScaleKey(maxValue),
  };
}

// 確定後の訂正判定に使う署名: 発表値(M・深さ・震央地名)・最大震度・地域ごとの震度階級・
// 観測点一覧が変われば、署名も変わる。
export function simInfoSignature(snapshot, pub) {
  const areas = [...snapshot.areaValues.entries()]
    .filter(([, v]) => v >= SIM_INFO_RULES.DETAIL_MIN_INTENSITY)
    .map(([name, v]) => `${name}:${instrumentalIntensityToScaleKey(v)}`)
    .sort().join(",");
  const stations = snapshot.stationPoints.map(p => `${p.addr}:${p.scale}`).join(",");
  return [pub?.magnitude ?? "", pub?.depthKm ?? "", pub?.place ?? "", snapshot.maxKey, areas, stations].join("|");
}

/* 発表判定の状態(イベントごと)。advanceSimInfoが書き換える。 */
export function createSimInfoState() {
  return {
    stage: 0, // 0: 未発表, 1: 震度速報, 2: 震源に関する情報, 3: 震源・震度に関する情報(確定)
    promptAreaNames: new Set(),
    promptMaxKey: null,
    lastPromptAt: null, // 最後に震度速報(第1報・続報)を出した時刻(最小間隔の判定用)
    promptAt: null, // 震度速報の第1報を出した時刻(②の最短間隔の判定用)
    detailSignature: null,
    destinationAt: null, // 震源に関する情報を出した時刻(③との間隔の判定用)
    done: false, // これ以上は出さない(観測が小さすぎる・訂正の猶予を過ぎた等)
  };
}

/* 発表判定。ctx:
     now, originMs, snapshot(buildObservedSnapshotの戻り値),
     est: { lat, lon, depthKm, magnitude, confirmed } | null (震源推定。nullは消失中),
     place: 震央地名(estの位置から), ended: 情報側の終了条件(DETAIL_QUIET_INTENSITY以上の
     観測点が無くなってDETAIL_QUIET_MS経過、またはDETAIL_MAX_MS経過)を満たしたか
   戻り値: 出すなら { stage: "prompt" | "destination" | "detail", correction: boolean }、出さないならnull。
   1回の呼び出しで最大1つだけ出す。終了時は呼び出し側がnullになるまで繰り返してよい
   (震度速報→震源に関する情報→確定を同じタイミングで段階的に出すため)。 */
export function advanceSimInfo(state, ctx) {
  const { now, originMs, snapshot, est, ended } = ctx;
  if (state.done || !snapshot) return null;
  const hasPromptWorthy = snapshot.maxValue >= SIM_INFO_RULES.PROMPT_MIN_INTENSITY;

  // ① 震度速報(第1報): 震度3以上を観測し、発生から一定時間が過ぎてから。終了時は時間待ちをしない。
  if (state.stage === 0) {
    if (hasPromptWorthy) {
      if (!ended && now - originMs < SIM_INFO_RULES.PROMPT_DELAY_MS) return null;
      state.stage = 1;
      state.promptAreaNames = new Set(snapshot.promptAreas.map(a => a.name));
      state.promptMaxKey = snapshot.maxKey;
      state.lastPromptAt = now;
      state.promptAt = now;
      return { stage: "prompt", correction: false };
    }
    if (!ended) return null;
    // 震度3未満のまま終了: 震度速報・震源に関する情報は出さず、③(確定)へ進む。
  }

  // ② 震源に関する情報: 震度速報の後、推定が安定(confirmed)したら。終了時は安定を待たずに出す。
  //    ただし、震度速報(第1報)から最短30秒は空ける。①の続報より優先する
  //    (続報は次の機会に出す)。出せない場合は①の続報の判定へ進む。
  if (state.stage === 1 && est && (est.confirmed || ended)
    && (state.promptAt == null || now - state.promptAt >= SIM_INFO_RULES.DESTINATION_MIN_AFTER_PROMPT_MS)) {
    state.stage = 2;
    state.destinationAt = now;
    return { stage: "destination", correction: false };
  }

  // ①' 震度速報の続報: 震度3以上の地域が増えた、または最大震度が上がったら、全体を出し直す。
  //    ②(震源に関する情報)を出した後も、③(確定)が出るまでは続ける。③が出たら更新は止まる。
  if ((state.stage === 1 || state.stage === 2) && !ended) {
    const grown = snapshot.promptAreas.some(a => !state.promptAreaNames.has(a.name));
    const maxRose = (INTENSITY_SCALE_CODE[snapshot.maxKey] ?? 0) > (INTENSITY_SCALE_CODE[state.promptMaxKey] ?? 0);
    if (grown || maxRose) {
      // 続報が連続で出ないよう、前回の震度速報から最低間隔を空ける。
      // 間隔を待っている間も広がりの判定は保持されるため、続報が漏れることはない。
      if (state.lastPromptAt != null && now - state.lastPromptAt < SIM_INFO_RULES.PROMPT_MIN_INTERVAL_MS) return null;
      state.promptAreaNames = new Set(snapshot.promptAreas.map(a => a.name));
      state.promptMaxKey = snapshot.maxKey;
      state.lastPromptAt = now;
      state.promptAt = now;
      return { stage: "prompt", correction: false };
    }
    return null;
  }

  // ③ 震源・震度に関する情報(確定): 終了時。震度1以上を観測していれば出す(震度3未満では
  //    ①②を飛ばして、これが最初で最後の発表になる)。
  if (state.stage < 3) {
    if (!ended) return null;
    // 震度速報だけ出ている段階(②がまだ)では、③は出さない。②を先に出す
    // (震度3未満で①②とも無いまま終わった場合は、stage 0から直接③でよい)。
    if (state.stage === 1) return null;
    // ②と同時には出さない: ②を出してから一定時間は空ける(終了時に②が初めて出た場合も同じ)。
    if (state.destinationAt != null && now - state.destinationAt < SIM_INFO_RULES.DESTINATION_DETAIL_GAP_MS) return null;
    if (snapshot.maxValue < SIM_INFO_RULES.DETAIL_MIN_INTENSITY) { state.done = true; return null; }
    state.stage = 3;
    if (ctx.correctionSignature != null) state.detailSignature = ctx.correctionSignature;
    return { stage: "detail", correction: false };
  }

  // ③' 訂正: 確定の後、発表値や観測結果が変わったら、同じ内容種別(確定)を訂正として出し直す。
  //    署名の比較は呼び出し側で行い、変わっている場合だけ correctionCtx を渡す。
  if (ctx.correctionSignature != null && ctx.correctionSignature !== state.detailSignature) {
    state.detailSignature = ctx.correctionSignature;
    return { stage: "detail", correction: true };
  }
  return null;
}

/* 段階ごとのカード(toQuakeCard / buildTestQuakeStageCardと同じ形)。
   hypo: { lat, lon, magnitude(発表値), depthKm(発表値) } | null */
export function buildSimInfoCard({ stage, eventId, originMs, issueMs, snapshot, hypo, place }) {
  const base = {
    // idは段階を通じて同じにする(段階ごとに変わると、選択中のカードを一覧から
    // 見つけ直せず、詳細画面が閉じてしまうため)。
    id: `simq_${eventId}`,
    time: formatCardTime(originMs),
    issueTime: formatCardTime(issueMs),
    stage,
    isForeign: false,
    longPeriod: null,
    domesticTsunami: "Checking", // 津波の評価はシミュレーションに無いため、震度速報では調査中のまま
    freeFormComment: null,
    isTest: true,
    isSimInfo: true,
  };
  if (stage === "prompt") {
    return {
      ...base,
      place: "震源調査中",
      maxIntensity: snapshot.maxKey,
      magnitude: null, depth: null, latitude: null, longitude: null,
      points: snapshot.promptAreas.map(a => ({
        pref: "", addr: a.name, scale: INTENSITY_SCALE_CODE[a.key] ?? 30, isArea: true,
      })),
    };
  }
  if (stage === "destination") {
    return {
      ...base,
      // 震源に関する情報では津波情報を表示しない(mergeQuakeCardsは新しい段階の値を
      // 採用するので、震度速報の「調査中」もここで消える)。
      domesticTsunami: null,
      place: place || "震源地不明",
      maxIntensity: "?",
      magnitude: hypo?.magnitude ?? null, depth: hypo?.depthKm ?? null,
      latitude: hypo?.lat ?? null, longitude: hypo?.lon ?? null,
      points: [],
    };
  }
  // detail(確定・訂正)。津波情報は表示しないため domesticTsunami は null(②と同じ)。
  return {
    ...base,
    domesticTsunami: null,
    place: place || "震源地不明",
    maxIntensity: snapshot.maxKey,
    magnitude: hypo?.magnitude ?? null, depth: hypo?.depthKm ?? null,
    latitude: hypo?.lat ?? null, longitude: hypo?.lon ?? null,
    points: snapshot.stationPoints,
  };
}

// 発表値に丸めた震源(est → カード・署名用)。estが無ければnull。
export function publishedHypo(est, place) {
  if (!est) return null;
  return {
    lat: est.lat, lon: est.lon,
    magnitude: publishedMagnitude(est.magnitude),
    depthKm: publishedDepthKm(est.depthKm),
    place: place || "震源地不明",
  };
}
