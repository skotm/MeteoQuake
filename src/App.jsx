import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, lazy, Suspense } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { useRealtimeStream } from "./useRealtimeStream";
import { loadStoredDisplayType, saveDisplayType } from "./app/displayTypes";
import { parseSubWindowParams, openSubWindow, SubWindowEventCards, SubWindowClock, serializeSharedDetection, deserializeSharedDetection, emitSharedDetection, listenSharedDetection } from "./app/subWindow";
import { displayTypeChipLabel } from "./app/displayTypes";

// サブウィンドウ(地震タブ単体表示)として起動されたかどうか。
// メインウィンドウでは null。ウィンドウごとに不変。
const SUB_WINDOW = typeof window !== "undefined" ? parseSubWindowParams() : null;
import { useReplayPlayer } from "./useReplayPlayer";
import { buildReplayEewsAt } from "./replayEew";
import { prepareShakeTest, isShakeTestFinished, computeShakeTestValues } from "./engines/shakeTestSimulation";
import { buildSiteLookup } from "./engines/shakeTestWaveform";
import { setJmaTravelTimeTable, tableFromJSON } from "./engines/jmaTravelTime";
import { APP_VERSION, CONSENT_DOCS, isConsentUpToDate, loadStoredConsent, saveConsent } from "./app/consent";
import { loadMarkdownFile } from "./app/settingsPanels";
import { QUAKE_COLOR_SCHEMES, getLongPeriodStyleFromScheme, QuakeColorSchemeContext, REALTIME_API_BASE_URL, loadStoredQuakeColorScheme, saveQuakeColorScheme } from "./app/colorSchemes";
import { loadStoredMaxZoom, saveMaxZoom } from "./app/settingsStorage";
import { Filters, LAYERS } from "./app/navigation";
import { useIsStandalonePwa, useIsWideLayout, useWideUIScale } from "./app/layoutHooks";
import { Glass, GlassOpaqueContext, PressableButton, detectSuspectedBackdropFilterBreakage, loadGlassOpaqueOverride, saveGlassOpaqueOverride } from "./app/glass";
import { THEME_TOKENS, ThemeContext, applyMapColorOverrides, computeGlareGuard, loadStoredThemeModePref, saveThemeModePref, useSystemThemeMode } from "./app/theme";
import { LongPeriodContext, useJmaLongPeriod } from "./app/useJmaLongPeriod";
import { useWolfxTsunami } from "./app/useWolfxTsunami";
import { loadWolfxTsunamiSample, WOLFX_TSUNAMI_SAMPLES } from "./app/wolfxTsunamiSamples";
import { parseWolfxTsunami, mergeWolfxObservations, matchTideStationByName } from "./wolfxTsunami";
import { useWolfxDetail } from "./app/useWolfxDetail";
import { attachLongPeriod, buildTestLongPeriodInfo, eventIdMinuteKey } from "./longPeriod";
const EMPTY_LONG_PERIOD = new Map();
import { clampQuakeFetchLimit, loadStoredMapColorOverrides, saveMapColorOverrides, loadStoredAreaFillEnabled, loadStoredCityFillZoom, saveCityFillZoom, loadStoredBoundaryLineColorId, loadStoredEpicenterCirclesEnabled, loadStoredEpicenterEstimationEnabled, loadStoredShowLowConfidenceEstimates, loadStoredEstIntensityEnabled, loadStoredExperimentalFeaturesEnabled, loadStoredFaultsEnabled, loadStoredPlateBoundariesEnabled, loadStoredQuakeFetchLimit, loadStoredRealtimeIntensityThreshold, loadStoredRealtimeRisingEnabled, loadStoredReplayJmaColorEnabled, loadStoredTabPlacement, saveTabPlacement, resolveTabPlacement, TAB_PLACEMENT_VARIANTS_ENABLED, loadStoredDisplayInsets, saveDisplayInsets, loadStoredShakeEventCardsEnabled, saveShakeEventCardsEnabled, loadStoredLongPeriodEnabled, saveLongPeriodEnabled, loadStoredQuakeSource, saveQuakeSource, loadStoredReplayPastQuakesEnabled, saveReplayPastQuakesEnabled, loadStoredShakeDetectionEnabled, loadStoredGridDetectionEnabled, loadStoredGridCellsVisible, loadStoredDetectedOutlineEnabled, saveGridDetectionEnabled, saveGridCellsVisible, saveDetectedOutlineEnabled, loadStoredWeakArrayDetectionEnabled, loadStoredStationListDisplayMode, saveAreaFillEnabled, saveBoundaryLineColorId, saveEpicenterCirclesEnabled, saveEpicenterEstimationEnabled, saveShowLowConfidenceEstimates, saveEstIntensityEnabled, saveExperimentalFeaturesEnabled, saveFaultsEnabled, savePlateBoundariesEnabled, saveQuakeFetchLimit, saveRealtimeIntensityThreshold, saveRealtimeRisingEnabled, saveReplayJmaColorEnabled, saveShakeDetectionEnabled, saveWeakArrayDetectionEnabled, saveStationListDisplayMode, loadStoredCameraSettings, saveCameraSettings } from "./app/settingsStorage";
import { computeEewVisibility, shouldRevealIncomingEew } from "./app/eewVisibility";
import { EEW_CANCEL_LINGER_MS, EEW_MAX_CONCURRENT, EEW_STALE_MS, connectQuakeWebSocket, connectWolfxEewWebSocket, fetchLatestFreshEew, fetchLatestFreshEewFromWolfx } from "./app/liveFeeds";
import { loadEpicenterNamesData, loadGeoData, loadTsunamiAreasData } from "./app/mapDataLoaders";
import { loadStoredCmtFetchSources, saveCmtFetchSources } from "./app/cmtFetchSources";
import {
  SIM_EEW_FINAL_LINGER_MS, SIM_EEW_ID_PREFIX, SIM_EEW_VANISH_CANCEL_MS,
  buildSimEewCard, buildSimEewFollowUp, buildSimLevelCard, buildSimLevelFollowUp,
  calcPlumAreaIntensities, canIssueFromEstimate, collectSimStationIds,
  findOwnerTest, groupLevelTriggers, holdPlum, isRealEewActive, isSimEew, isSimulationOnlyEvent, simLevelEewId,
} from "./app/simEew";
import {
  CLASS_INDEX_5_MINUS, EEW_RULES, buildForecast, describeChanges, endMinElapsedMs, evaluateReport,
  levelTriggerStations, publishedDepthKm, publishedMagnitude,
} from "./app/simEewRules";
import { SIM_LOG_MAX, makeSimLogEntry } from "./app/simEewLog";
import { SIM_INFO_RULES, advanceSimInfo, buildObservedSnapshot, buildSimInfoCard, createSimInfoState, publishedHypo, simInfoSignature } from "./app/simQuakeInfo";
import { buildTestQuakeStageCard, calcTestEewAreasByAttenuation, withTestArrivalMs, isTestWarnLevel, formatTestQuakeNow, testQuakeTimeFromInput, testQuakeTimeToInput } from "./app/testSimulation";
import DisplayAreaEditor from "./app/DisplayAreaEditor";
import { computeAreaLayout, isFullScreen } from "./displayArea";
import { setLogicalViewport } from "./app/viewportScale";
import { useReplayQuakes } from "./app/useReplayQuakes";
import { replayQuakesAt, replayQuakeSignature } from "./replayQuakes";
import { dedupeQuakeList, fetchRecentQuakes, mergeQuakeCards } from "./app/quakeCards";
import { TSUNAMI_FETCH_LIMIT, TSUNAMI_HISTORY_PAGE_SIZE, dedupeTsunamiList, fetchRecentTsunamis, fetchTsunamiHistoryPage, tsunamiGradeInfo, tsunamiHeightBandColor } from "./app/tsunamiData";
import { TEST_TSUNAMI_GRADE_OPTIONS } from "./app/testPanels";
import { EMPTY_EQDB_LIST, buildEqdbQuakeCard } from "./app/eqdb";
import { buildGeppoQuakeCard, fetchGeppoIntensityCached } from "./app/geppoNavi";
import { computeMaxTsunamiHeightCm, daysBetweenDates, fetchTideObsForDateRange, fetchTideObsRange, fetchTideStations, toTideDateStr } from "./app/tideData";
import { loadJmaTravelTimeTable, loadStations, resolveStationPoints } from "./app/stations";
import { findAreaCodeByStationName, findEpicenterNameByPoint, findNearestTsunamiArea, findPrefectureNameByPoint, polygonRoughCentroid, resolvePrefCityForEqdbPoint } from "./app/geo";
import { GlobalStyles } from "./app/globalStyles";
import { ConsentGate } from "./app/ConsentGate";
import { MapCanvas } from "./app/MapCanvas";
import { DisplayTypeBadge, LongPeriodLegend, QuakeIntensityLegend, RealtimeIntensityThresholdBar, StationMetricLegend, TsunamiGradeLegend } from "./app/mapOverlayUi";
import { hasStationMetric } from "./app/stationMetric";
import { CORNER_TAB_ATTACHED_RADIUS, CORNER_TAB_RIM_CLIP_WIDE, CORNER_TAB_STACK_HEIGHT, CornerTabButtons, CornerTabFillet, SideNavRail, WIDE_PANEL_RADIUS_ATTACHED, WIDE_RAIL_WIDTH, widePanelRimClip } from "./app/navUi";
import { NowcastColorSchemeContext, loadStoredNowcastColorScheme, saveNowcastColorScheme } from "./app/weather/nowcast";
import { NowcastLegend, PrecipLegend, RiskLegend, RiverLegend, WarningLegend, WdistLegend } from "./app/weatherLegends";
import { AmedasLegend } from "./app/amedasUi";
import { fetchWarningLevelMap_combined, loadWarningAreaNameIndex } from "./app/warnings";
// BottomDock(全タブUI・気象/津波/警報/設定/検索)は遅延読み込みする。
// サブウィンドウでは設定を開くまで不要で、初期チャンクから外すことで
// サブの起動を軽くする(軽量化 段階1)。
const BottomDock = lazy(() => import("./app/BottomDock").then(m => ({ default: m.BottomDock })));

// ブラウザのアイドル時間に処理を実行する(対応しない環境では少し遅らせて実行)。
// 起動直後のクリティカルパス(地図の初期化など)と競合させたくない先読みに使う。
// 戻り値はキャンセル関数。
function scheduleWhenIdle(fn, timeoutMs = 3000) {
  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(fn, { timeout: timeoutMs });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(fn, 1500);
  return () => clearTimeout(id);
}

/* ─────────────────────────────────────────────────────
   APP ROOT
   ───────────────────────────────────────────────────── */
function AppMain({ consent, onAgreeConsent }) {

  const [activeNav, setActiveNav] = useState("quake");
  // 地震タブの表示。"realtime"(強震モニタ・緊急地震速報・地震リスト) | "search"(地震検索)。
  // 旧「地震一覧」タブはリアルタイムに統合し、地震検索はリアルタイム上の虫眼鏡ボタンから開く。
  const [quakeViewMode, setQuakeViewMode] = useState("realtime");
  // (effectiveNav / effectiveQuakeViewMode は、緊急地震速報の状態に依存するため、
  //  effectiveEews の定義の直後(下)で求める。)
  // 揺れ検知・震度の計算は、どのタブでも止めない(従来のB=KyoshinViewerと同じ)。
  // 地震タブ以外では「地図の自動移動」だけを止める(下の mapCameraSettings 参照)。
  const inQuakeTab = activeNav === "quake";
  // 気象・警報タブでは、リアルタイム震度の「表示」(観測点・推定・しきい値バー・更新時刻の
  // バッジ)を隠す。検知・震源推定の計算(MapCanvas側のtick)は続くので、他のタブへ戻った時に
  // 検知が途切れたりやり直しになったりしない。
  const inWeatherOrAlert = activeNav === "weather" || activeNav === "alert";

  // 雨雲レーダー配色。設定タブの「気象」→「雨雲レーダー配色」から切り替える。
  // 選択したスキームはlocalStorageに保存し、次回起動時も復元する。
  const [nowcastColorScheme, setNowcastColorScheme] = useState(loadStoredNowcastColorScheme); // "jma" | "yahoo"
  function handleChangeNowcastColorScheme(schemeId) {
    setNowcastColorScheme(schemeId);
    saveNowcastColorScheme(schemeId);
  }
  // WebSocketの受信ハンドラ(古いクロージャのまま生き続ける)から常に最新の
  // activeNavを参照できるようにするためのref。緊急地震速報の自動表示切り替えに使う。
  const activeNavRef = useRef(activeNav);
  useEffect(() => { activeNavRef.current = activeNav; }, [activeNav]);

  // リアルタイムタブ(強震モニタ/S-net)は、一度開いたらアプリを閉じるまで
  // 接続を維持する(他タブに移っても切断しない)。この state は一度trueに
  // なったら二度とfalseへは戻さない(=「タブを開いた」という事実の記録)。
  const [realtimeEverActivated, setRealtimeEverActivated] = useState(false);
  // (一度開いたかどうかを記録するeffectは、effectiveNavの定義の後ろ(下)に置いてある。)

  // 【廃止】リアルタイムタブ(強震モニタ/S-net)配信APIのアクセストークン。
  // 設定タブ「詳細設定」から入力・変更できた(トークン入力機能自体を廃止した
  // ため、状態管理ごとコメントアウト。復元する場合はコメント解除の上、下の
  // useRealtimeStream呼び出しも元の第3引数(realtimeApiToken)に戻すこと)。
  // const [realtimeApiToken, setRealtimeApiToken] = useState(loadStoredRealtimeApiToken);
  // const updateRealtimeApiToken = useCallback((token) => {
  //   setRealtimeApiToken(token);
  //   saveRealtimeApiToken(token);
  // }, []);

  // 上記の通り、一度リアルタイムタブを開けば以降はアプリを閉じる
  // (このコンポーネントがアンマウントされる)までWS接続を維持し続ける。
  // トークン入力機能廃止に伴い、第3引数は空文字固定(未設定扱い)にしている。
  // Windows版(Tauri)では、規約への同意が済むまで収集を開始しない
  // (同意画面の裏で強震モニタ等への直接取得を始めないため)。
  const realtimeStream = useRealtimeStream(
    REALTIME_API_BASE_URL,
    realtimeEverActivated && (!isTauri() || isConsentUpToDate(consent)),
    ""
  );

  // 表示種別(強震モニタ/長周期モニタ)。Windows版でのみ切り替え可能で、
  // 地震タブの地図を左クリックした時のメニューから選ぶ。選択は保存して
  // 次回起動時も復元する。Web版では常に jma_s のまま(メニュー自体出さない)。
  const [displayType, setDisplayType] = useState(
    () => SUB_WINDOW?.displayType ?? loadStoredDisplayType()
  );
  const applyDisplayType = realtimeStream.setDisplayType;
  useEffect(() => { applyDisplayType(displayType); }, [displayType, applyDisplayType]);
  function handleDisplayTypeChange(nextDisplayType) {
    setDisplayType(nextDisplayType);
    // サブウィンドウの種別はそのウィンドウ限り (メインの設定を上書きしない)
    if (!SUB_WINDOW) saveDisplayType(nextDisplayType);
  }

  // サブウィンドウのタイトルは表示種別に追従させる (要件書§10.13)
  useEffect(() => {
    if (!SUB_WINDOW || !isTauri()) return;
    import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) =>
        getCurrentWindow().setTitle(`MeteoQuake - 地震（${displayTypeChipLabel(displayType)}）`))
      .catch(() => {});
  }, [displayType]);

  // 「別ウィンドウを開く」(地図左クリックメニューの最上部、Windows版メインのみ)
  const [subWindowError, setSubWindowError] = useState(null);
  const [showSubClock, setShowSubClock] = useState(true);
  const [subSettingsOpen, setSubSettingsOpen] = useState(false);
  function handleOpenSubWindow() {
    setSubWindowError(null);
    openSubWindow(displayType).catch((e) => setSubWindowError(String(e)));
  }

  // リプレイファイル(バックフィルサーバーで生成した過去データ)の再生。
  // 読み込みは設定タブ「詳細設定」から行う。値の実際の合成(シミュレーションとの
  // 優先順位含む)はeffectiveRealtimeValues側で行う。
  const replayPlayer = useReplayPlayer();
  const realtimeDataTimeForMap = replayPlayer.loaded
    ? (replayPlayer.frames[replayPlayer.currentIndex]?.dataTime ?? null)
    : realtimeStream.dataTime;

  // タブバーで、既にアクティブなタブをもう一度タップした時に、フローティングを
  // 開閉トグルさせるための信号。値そのものに意味は無く、変化すること自体を
  // BottomDock側のuseEffectで検知してsnapIndexを切り替える。
  const [navCollapseSignal, setNavCollapseSignal] = useState(0);
  // 既にアクティブなタブをダブルタップした時に、フローティングを「高」まで一気に
  // 開かせるための信号。navCollapseSignalと同様、値の変化自体をBottomDock側で検知する。
  const [navDoubleTapSignal, setNavDoubleTapSignal] = useState(0);
  // SideNavRail・狭幅ナビはどちらも、1回の物理的なタップに対してhandlePointerUp
  // (ポインタを離した時)とhandleClick(単純クリック時)の両方からonNavを呼ぶ作りに
  // なっている(ドラッグでタブを選べるようにするための設計)。そのため、まず
  // 「ごく短時間(80ms未満)内の連続呼び出し」を同一タップ由来の二重発火として無視し、
  // 残った「論理的な1タップ」だけを数える。
  // 通常のタップ操作(開閉トグル)は待たせず即座に実行する。その代わり、フローティングの
  // 開閉アニメーション中(BottomDockのheightトランジションは0.4秒)にもう一度タップされた
  // 場合だけ、それを「動作の途中のタップ」とみなして「高」まで一気に開く。
  // この猶予は実際のトランジション時間(400ms)ちょうどにはせず、80ms分のバッファを
  // 上乗せしている(scheduleSettleが同じ0.4sのトランジションに対して460msの猶予を
  // 持たせているのと同じ考え方)。ちょうど同じ値にしてしまうと、指の反応や
  // イベント発火・再描画にかかるわずかな遅延だけで「連打のつもりが400msをわずかに
  // 超えて届く」ことになり、ダブルタップのはずが単発タップの開閉トグル(=閉じる方向)
  // として誤判定され、開いている途中で閉じてしまう不具合につながっていた。
  const NAV_TRANSITION_MS = 480;
  const navTapStateRef = useRef({ rawTime: 0, logicalTapTime: 0 });
  function handleNavTap(id) {
    if (SUB_WINDOW && id !== "quake" && id !== "settings") return;
    if (id !== activeNav) {
      setActiveNav(id);
      return;
    }
    const now = Date.now();
    if (now - navTapStateRef.current.rawTime < 80) {
      navTapStateRef.current.rawTime = now;
      return;
    }
    navTapStateRef.current.rawTime = now;

    const sinceLastLogicalTap = now - navTapStateRef.current.logicalTapTime;
    if (navTapStateRef.current.logicalTapTime && sinceLastLogicalTap < NAV_TRANSITION_MS) {
      // 直前の開閉トグルがまだアニメーション中 → 「高」まで一気に開く
      navTapStateRef.current.logicalTapTime = 0;
      setNavDoubleTapSignal(s => s + 1);
      return;
    }
    navTapStateRef.current.logicalTapTime = now;
    setNavCollapseSignal(s => s + 1);
  }
  const [layers,    setLayers]    = useState(LAYERS);
  const [layerOpen, setLayerOpen] = useState(false);
  const [map,       setMap]       = useState(null);
  const isWide = useIsWideLayout(); // 横画面スマホ・タブレット・PCなどの広い画面かどうか
  const wideUIScale = useWideUIScale(isWide); // 横画面で画面が低い(=スマホ横持ち)場合の縮小率
  const isStandalonePwa = useIsStandalonePwa(); // ホーム画面に追加したPWAとして起動しているか

  // Liquid Glassのぼかしが実効しない(疑いがある)場合の不透明フォールバック。
  // "auto"時はWebGLレンダラー文字列からのヒューリスティック判定に従い、
  // 手動で "on"(常に不透明)/"off"(常にぼかし優先)にも上書きできる
  // (設定タブなどから handleChangeGlassOpaqueOverride を呼んで切り替える)。
  const [glassOpaqueOverride, setGlassOpaqueOverrideState] = useState(loadGlassOpaqueOverride);
  const [suspectedBackdropFilterBroken] = useState(detectSuspectedBackdropFilterBreakage);

  function handleChangeGlassOpaqueOverride(next) {
    // ぼかしが実効しない疑いがある場合、不透明のまま固定する
    // (設定画面のトグルはdisabled表示にしているが、念のためここでも二重に防ぐ)。
    if (suspectedBackdropFilterBroken) return;
    setGlassOpaqueOverrideState(next);
    saveGlassOpaqueOverride(next);
  }

  const glassOpaque =
    suspectedBackdropFilterBroken ? true : // ぼかしが効かない疑いがある場合は常に不透明固定
    glassOpaqueOverride === "on"  ? true  :
    glassOpaqueOverride === "off" ? false :
    false; // "auto" かつ疑いがない場合はぼかしを使う

  const glassOpaqueContextValue = useMemo(() => ({
    opaque: glassOpaque,
    override: glassOpaqueOverride,
    suspectedBroken: suspectedBackdropFilterBroken,
    setOverride: handleChangeGlassOpaqueOverride,
  }), [glassOpaque, glassOpaqueOverride, suspectedBackdropFilterBroken, handleChangeGlassOpaqueOverride]);

  // ライト/ダークモード。設定タブの「表示設定」→「外観」から切り替える。
  // 初期設定は"system"(デバイスの設定に合わせる)。ユーザーの選択は
  // localStorageに保存し、次回起動時も復元する。
  // "system"のときはuseSystemThemeMode()でデバイスのprefers-color-schemeを
  // ライブ監視し、それをそのまま実際の表示モードとして使う。
  const [themeModePref, setThemeModePrefState] = useState(loadStoredThemeModePref); // "system" | "light" | "dark"
  const systemThemeMode = useSystemThemeMode(); // "dark" | "light"(デバイス設定、リアルタイム反映)
  const themeMode = themeModePref === "system" ? systemThemeMode : themeModePref; // 実際に適用中のモード

  function handleChangeThemeModePref(next) {
    setThemeModePrefState(next);
    saveThemeModePref(next);
  }

  // 地図の色(海・陸・都道府県の境界線・国境線)のユーザー設定。ライト/ダーク別に、変えた項目だけを持つ
  // ({ light: {...}, dark: {...} })。themeContextValueのtokensの地図用の値だけを上書きするので、
  // 地図(初期描画・テーマ切替時の更新・コンテナ背景)はこの変更に自動で追従する。
  const [mapColorOverrides, setMapColorOverrides] = useState(loadStoredMapColorOverrides);
  useEffect(() => { saveMapColorOverrides(mapColorOverrides); }, [mapColorOverrides]);

  function handleChangeMapColor(modeKey, itemKey, value) {
    setMapColorOverrides(prev => ({ ...prev, [modeKey]: { ...prev[modeKey], [itemKey]: value } }));
  }
  function handleResetMapColor(modeKey, itemKey) {
    setMapColorOverrides(prev => {
      const nextMode = { ...prev[modeKey] };
      delete nextMode[itemKey];
      return { ...prev, [modeKey]: nextMode };
    });
  }
  function handleResetAllMapColors() {
    setMapColorOverrides({ light: {}, dark: {} });
  }

  const themeContextValue = useMemo(() => {
    const tokens = applyMapColorOverrides(THEME_TOKENS[themeMode], themeMode, mapColorOverrides);
    return {
      mode: themeMode,
      tokens,
      // 地図の色が明るすぎる時にフローティングの眩しさを抑える補正値。tokensと同じ
      // useMemoで求めるので、色を変えても再描画は増えない(既定配色では補正なし)。
      glare: computeGlareGuard(themeMode, tokens),
      modePref: themeModePref,
      setModePref: handleChangeThemeModePref,
    };
  }, [themeMode, themeModePref, mapColorOverrides]);

  // App自身はThemeContext.Providerを作る側なので、自分に対してはuseContextせず
  // 計算済みのthemeContextValueから直接参照する。
  const tokens = themeContextValue.tokens;

  // 震度配色。設定タブの「地震」→「震度配色」から切り替える。
  // 選択したスキームはlocalStorageに保存し、次回起動時も復元する。
  const [quakeColorScheme, setQuakeColorScheme] = useState(loadStoredQuakeColorScheme); // "legacy" | "jma" | "fill"

  const [mapMaxZoom, setMapMaxZoom] = useState(loadStoredMaxZoom);
  const handleChangeMaxZoom = useCallback((z) => { setMapMaxZoom(z); saveMaxZoom(z); }, []);
  function handleChangeQuakeColorScheme(schemeId) {
    setQuakeColorScheme(schemeId);
    saveQuakeColorScheme(schemeId);
  }

  // 推計震度分布の表示ON/OFF。地図レイヤーパネルの「推計震度分布」トグルと
  // 設定タブ「地震」内のトグルの、両方から操作できる単一の状態(localStorageに永続化)。
  const [estIntensityEnabled, setEstIntensityEnabledState] = useState(loadStoredEstIntensityEnabled);

  function handleChangeEstIntensityEnabled(next) {
    setEstIntensityEnabledState(next);
    saveEstIntensityEnabled(next);
  }

  // リアルタイム震度(強震モニタ/S-net)の表示しきい値。震度しきい値バーの
  // 三角マーカーで操作し、推計震度分布と同じくlocalStorageに永続化する。
  const [realtimeIntensityThreshold, setRealtimeIntensityThresholdState] = useState(loadStoredRealtimeIntensityThreshold);

  function handleChangeRealtimeIntensityThreshold(next) {
    setRealtimeIntensityThresholdState(next);
    if (!SUB_WINDOW) saveRealtimeIntensityThreshold(next);
  }

  // 震度上昇中レイヤー(前回の更新時点より震度が上がった観測点を黄色いリングで
  // 強調表示する)の表示ON/OFF。設定タブ(タブ設定 > リアルタイム)で操作し、
  // 推計震度分布と同じくlocalStorageに永続化する。
  const [realtimeRisingEnabled, setRealtimeRisingEnabledState] = useState(loadStoredRealtimeRisingEnabled);

  function handleChangeRealtimeRisingEnabled(next) {
    setRealtimeRisingEnabledState(next);
    saveRealtimeRisingEnabled(next);
  }

  // リプレイ再生中のみ選択できる、観測点の色を気象庁震度階級に換算して
  // 表示する設定のON/OFF。localStorageに永続化する。
  const [replayJmaColorEnabled, setReplayJmaColorEnabledState] = useState(loadStoredReplayJmaColorEnabled);

  // リプレイ時刻の地震一覧の再現(既定ON)。
  const [replayPastQuakesEnabled, setReplayPastQuakesEnabledState] = useState(loadStoredReplayPastQuakesEnabled);
  function handleChangeReplayPastQuakesEnabled(next) {
    setReplayPastQuakesEnabledState(next);
    saveReplayPastQuakesEnabled(next);
  }

  function handleChangeReplayJmaColorEnabled(next) {
    setReplayJmaColorEnabledState(next);
    saveReplayJmaColorEnabled(next);
  }

  // 揺れ検知エンジン(shakeDetection.ts)自体のON/OFF。設定タブ(タブ設定 >
  // リアルタイム)で操作し、他の設定と同じくlocalStorageに永続化する。
  const [shakeDetectionEnabled, setShakeDetectionEnabledState] = useState(loadStoredShakeDetectionEnabled);
  // カメラの動き(詳細設定 > カメラの動き)。緊急地震速報・揺れ検知での地図の自動ズームの設定。
  const [cameraSettings, setCameraSettings] = useState(loadStoredCameraSettings);
  // 地震タブ以外(津波・気象・警報・設定)では、揺れ検知の視点追従と緊急地震速報の自動ズームを止める
  // (検知そのものは止めない)。地震タブ以外の間に届いた速報は「見た」扱いになるため、
  // 地震タブへ戻った時に古い速報で急に動くこともない。
  const mapCameraSettings = useMemo(
    () => (inQuakeTab ? cameraSettings : { ...cameraSettings, eewFocus: false, shakeFollow: false }),
    [cameraSettings, inQuakeTab],
  );
  function handleChangeCameraSettings(patch) {
    setCameraSettings(prev => {
      const next = { ...prev, ...patch };
      saveCameraSettings(next);
      return next;
    });
  }

  // 揺れ検出情報をフローティングのカードに表示するか(既定ON)。検知自体は止めず、カードだけを隠す。
  // 地震情報(緊急地震速報を除く)の取得元: "p2p" | "wolfx"
  // 津波情報の取得元は固定: 現在発表中の津波はWolfx(WebSocket)、過去の津波(履歴)はP2P地震情報。
  // 以前はP2P/Wolfxを切り替える設定があったが、この使い分けに固定した。
  const [quakeSource, setQuakeSourceState] = useState(loadStoredQuakeSource);
  function handleChangeQuakeSource(next) {
    setQuakeSourceState(next);
    saveQuakeSource(next);
  }
  const [longPeriodEnabled, setLongPeriodEnabledState] = useState(loadStoredLongPeriodEnabled);
  function handleChangeLongPeriodEnabled(next) {
    setLongPeriodEnabledState(next);
    saveLongPeriodEnabled(next);
  }
  const [shakeEventCardsEnabled, setShakeEventCardsEnabledState] = useState(loadStoredShakeEventCardsEnabled);
  function handleChangeShakeEventCardsEnabled(next) {
    setShakeEventCardsEnabledState(next);
    saveShakeEventCardsEnabled(next);
  }

  // アプリを表示する領域(画面内の余白)。デフォルトは余白0=全画面。設定の「表示領域」で
  // ピンチ操作の調整画面を開いて変える。
  const [displayInsets, setDisplayInsetsState] = useState(loadStoredDisplayInsets);
  const [displayAreaEditing, setDisplayAreaEditing] = useState(false);
  // 実際の画面の大きさ。表示領域に合わせたUIの縮小(areaLayout)の計算に使う。
  const [windowSize, setWindowSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const onResize = () => setWindowSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const areaLayout = useMemo(() => computeAreaLayout(displayInsets, windowSize.w, windowSize.h), [displayInsets, windowSize]);
  // 画面サイズ依存の配置計算(横画面か等)が使う「画面の大きさ」を、領域の大きさに切り替える。子の描画より先に共有する。
  useLayoutEffect(() => {
    setLogicalViewport(isFullScreen(displayInsets) ? null : { width: areaLayout.width, height: areaLayout.height });
    return () => setLogicalViewport(null);
  }, [displayInsets, areaLayout]);
  function handleApplyDisplayInsets(next) {
    setDisplayInsetsState(next);
    saveDisplayInsets(next);
    setDisplayAreaEditing(false);
    // 地図などが領域の変化に追従して描き直されるよう、リサイズを通知する。
    setTimeout(() => window.dispatchEvent(new Event("resize")), 50);
  }

  // タブボタンの配置。"slide"=スライド式のナビ(デフォルト) / "corner"=フローティングの右上に独立して配置。
  const [tabPlacement, setTabPlacementState] = useState(loadStoredTabPlacement);
  function handleChangeTabPlacement(next) {
    // 「右上に配置」「ハンバーガー式」がいったん無効の間は、常に"slide"。保存済みの設定値は上書きしない。
    const resolved = resolveTabPlacement(next);
    setTabPlacementState(resolved);
    if (TAB_PLACEMENT_VARIANTS_ENABLED) saveTabPlacement(resolved);
  }

  // 配列型の微弱検知(ごく弱い揺れの検知)を使うか。リアルタイムタブの設定。デフォルトON。
  const [weakArrayDetectionEnabled, setWeakArrayDetectionEnabledState] = useState(loadStoredWeakArrayDetectionEnabled);

  function handleChangeWeakArrayDetectionEnabled(next) {
    setWeakArrayDetectionEnabledState(next);
    saveWeakArrayDetectionEnabled(next);
  }

  function handleChangeShakeDetectionEnabled(next) {
    setShakeDetectionEnabledState(next);
    saveShakeDetectionEnabled(next);
    if (!next) setShakeEvents([]);
  }

  // 震源推定(epicenterEstimation.ts、実験的機能)自体のON/OFF。地震検知と
  // 同じ設定タブで操作し、localStorageに永続化する。デフォルトOFF。
  const [epicenterEstimationEnabled, setEpicenterEstimationEnabledState] = useState(loadStoredEpicenterEstimationEnabled);

  // 信頼度が下限未満の震源推定も表示するか。リアルタイムタブの設定。デフォルトOFF。
  const [showLowConfidenceEstimates, setShowLowConfidenceEstimatesState] = useState(loadStoredShowLowConfidenceEstimates);

  function handleChangeShowLowConfidenceEstimates(next) {
    setShowLowConfidenceEstimatesState(next);
    saveShowLowConfidenceEstimates(next);
  }

  function handleChangeEpicenterEstimationEnabled(next) {
    setEpicenterEstimationEnabledState(next);
    saveEpicenterEstimationEnabled(next);
  }

  // グリッド(セル)方式の揺れ検知(gridDetection.ts)のON/OFFと、セル枠の表示のON/OFF。
  // 既存の揺れ検知と併用でき、震源推定(ONの間)も、それぞれの検知結果に対して行う。
  const [gridDetectionEnabled, setGridDetectionEnabledState] = useState(loadStoredGridDetectionEnabled);
  const [gridCellsVisible, setGridCellsVisibleState] = useState(loadStoredGridCellsVisible);
  // 発震機構解(CMT解)の取得先(気象庁・USGS)。どちらもオンが既定。
  const [cmtFetchSources, setCmtFetchSourcesState] = useState(loadStoredCmtFetchSources);
  function handleChangeCmtFetchSources(next) {
    setCmtFetchSourcesState(next);
    saveCmtFetchSources(next);
  }
  // 個別観測点検知方式で、検知済みの観測点を黒い縁取りで強調するか(既定オン)
  const [detectedOutlineEnabled, setDetectedOutlineEnabledState] = useState(loadStoredDetectedOutlineEnabled);
  function handleChangeDetectedOutlineEnabled(next) {
    setDetectedOutlineEnabledState(next);
    saveDetectedOutlineEnabled(next);
  }
  function handleChangeGridDetectionEnabled(next) {
    setGridDetectionEnabledState(next);
    saveGridDetectionEnabled(next);
  }
  function handleChangeGridCellsVisible(next) {
    setGridCellsVisibleState(next);
    saveGridCellsVisible(next);
  }

  // 震源推定の最新結果(Map<eventId, estimateEpicenter()の戻り値>)。MapCanvas
  // 側でtickごとに更新され、コールバック経由でここに渡される
  // (現時点では地図上の表示のみに使用。他タブでの一覧表示は未実装)。
  const [epicenterEstimates, setEpicenterEstimates] = useState(new Map());

  // 揺れ検知エンジン(shakeDetection.ts)が検出したイベントの一覧。MapCanvas側
  // でtickごとに更新され、コールバック経由でここに渡される。リアルタイムタブの
  // フローティングでの一覧表示に使う。
  const [shakeEvents, setShakeEvents] = useState([]);

  // 細分区域を震度の色で塗りつぶすかどうか。推計震度分布と同じく設定タブで操作し、localStorageに永続化する。
  const [cityFillZoom, setCityFillZoomState] = useState(loadStoredCityFillZoom);
  function handleChangeCityFillZoom(next) {
    setCityFillZoomState(next);
    saveCityFillZoom(next);
  }
  const [areaFillEnabled, setAreaFillEnabledState] = useState(loadStoredAreaFillEnabled);

  function handleChangeAreaFillEnabled(next) {
    setAreaFillEnabledState(next);
    saveAreaFillEnabled(next);
  }

  // 実験的・テスト機能のON/OFF。設定「詳細設定」内のトグルで操作し、localStorageに永続化する。
  const [experimentalFeaturesEnabled, setExperimentalFeaturesEnabledState] = useState(loadStoredExperimentalFeaturesEnabled);

  function handleChangeExperimentalFeaturesEnabled(next) {
    setExperimentalFeaturesEnabledState(next);
    saveExperimentalFeaturesEnabled(next);
    // OFFに戻したら、テスト配信中のダミー津波情報も片付けておく
    // (OFFなのにテストデータだけ残り続ける事故を防ぐ)。
    if (!next) {
      clearTestTsunami();
      setTsunamiAreaPickActive(false);
      setPickedTsunamiAreas([]);
      // 地震検知テストのシミュレーションも同様に片付ける。
      setShakeTests([]);
      setShakeTestEpicenterPickActive(false);
      setTestEews(prev => prev.filter(e => !isSimEew(e)));
    }
  }

  // 断層(faults.geojson)の表示ON/OFF。設定タブ「地震」内のトグルで操作し、
  // localStorageに永続化する。ファイルサイズが大きいためデフォルトはOFF。
  const [faultsEnabled, setFaultsEnabledState] = useState(loadStoredFaultsEnabled);

  function handleChangeFaultsEnabled(next) {
    setFaultsEnabledState(next);
    saveFaultsEnabled(next);
  }

  // プレート境界(plate-boundaries.json)の表示ON/OFF。断層と同様。
  const [plateBoundariesEnabled, setPlateBoundariesEnabledState] = useState(loadStoredPlateBoundariesEnabled);

  function handleChangePlateBoundariesEnabled(next) {
    setPlateBoundariesEnabledState(next);
    savePlateBoundariesEnabled(next);
  }

  // 震央分布(地図上の丸)の表示ON/OFF。設定タブ「地震」内のトグルで操作し、
  // localStorageに永続化する。デフォルトはOFF。
  const [epicenterCirclesEnabled, setEpicenterCirclesEnabledState] = useState(loadStoredEpicenterCirclesEnabled);

  function handleChangeEpicenterCirclesEnabled(next) {
    setEpicenterCirclesEnabledState(next);
    saveEpicenterCirclesEnabled(next);
  }

  // 断層・プレート境界の「枠内の色」。設定タブ「地震」内の色選択で操作し、localStorageに永続化する。
  const [boundaryLineColorId, setBoundaryLineColorIdState] = useState(loadStoredBoundaryLineColorId);

  function handleChangeBoundaryLineColorId(next) {
    setBoundaryLineColorIdState(next);
    saveBoundaryLineColorId(next);
  }

  // 震度観測点リスト(各地の震度)の表示方法。"grouped"(階層表示、既定) | "list"(一覧表示)。
  // 設定タブ「地震」内から切り替え、localStorageに永続化する。
  const [stationListDisplayMode, setStationListDisplayModeState] = useState(loadStoredStationListDisplayMode);

  function handleChangeStationListDisplayMode(next) {
    setStationListDisplayModeState(next);
    saveStationListDisplayMode(next);
  }

  // 地震一覧の取得件数(1〜1000、デフォルト100)。設定タブで変更すると一覧を取り直す。
  const [quakeFetchLimit, setQuakeFetchLimitState] = useState(loadStoredQuakeFetchLimit);

  function handleChangeQuakeFetchLimit(next) {
    const clamped = clampQuakeFetchLimit(next);
    setQuakeFetchLimitState(clamped);
    saveQuakeFetchLimit(clamped);
  }

  // 地震情報(P2P地震情報API)
  const [quakes,          setQuakes]          = useState([]);
  const [quakeStatus,     setQuakeStatus]     = useState("loading"); // loading | ready | error
  const [selectedQuakeId, setSelectedQuakeId] = useState(null);
  // WebSocketのイベントハンドラ(古いクロージャのまま生き続ける)から常に最新の
  // selectedQuakeIdを参照できるようにするためのref。
  // 以前はuseEffect(selectedQuakeIdの変化を見て同期)で更新していたが、それだと
  // 「地震を選択した直後(レンダー→コミット→エフェクト実行、が終わる前)に、
  // 同じ地震の続報がWebSocketで届いてidが差し替わる」という、選択とほぼ同時に
  // 起こるケースでrefの反映が間に合わず、続報側の「選択中の地震を後継idへ
  // 引き継ぐ」処理(下のconnectQuakeWebSocket・/history統合の両方)が発火条件を
  // 満たせず素通りしてしまい、選択がズレたまま戻せなくなる不具合があった
  // (戻るボタンが出ない/ツールバーが引っ込まないという形で表面化していた)。
  // → refの更新をuseEffect任せにせず、selectedQuakeIdを変更する箇所すべてで
  //   このselectQuake()を通すことで、state更新と完全に同じタイミング(同期的)
  //   でrefも更新されるようにする。
  const selectedQuakeIdRef = useRef(null);
  // selectedQuakeOriginの最新値を、WebSocketの受信処理などから参照するためのref(selectedQuakeIdRefと
  // 同じ理由で、selectQuake()の中で、state更新と同時に同期的に更新する)。
  const selectedQuakeOriginRef = useRef(null);
  // 地震タブの一覧と、リアルタイムタブの「直近の地震」一覧、どちらから選んだ
  // かを覚えておく。地震タブで開いた地震をリアルタイムタブに、逆にリアルタイム
  // タブで開いた地震を地震タブに、それぞれ反映させないため(要件により)。
  // null(未指定)は「地震タブ相当」として扱う。地図クリックやEEWの関連地震
  // カードなど、一覧経由でない選択(=このoriginの区別が本来関係ない選択)は
  // すべてこちらのデフォルト挙動(地震タブ側)に倒す。
  const [selectedQuakeOrigin, setSelectedQuakeOrigin] = useState(null); // "quake" | "realtime" | null
  const selectQuake = useCallback((id, origin) => {
    console.log("[quake-select-diag][selectQuake]", { from: selectedQuakeIdRef.current, to: id });
    selectedQuakeIdRef.current = id;
    setSelectedQuakeId(id);
    if (id == null) {
      selectedQuakeOriginRef.current = null;
      setSelectedQuakeOrigin(null);
    } else if (origin !== undefined) {
      // 続報での自動差し替え(successor更新)などorigin未指定の呼び出しでは、
      // 元々どちらのタブが選んだ地震かをそのまま引き継ぐ。
      selectedQuakeOriginRef.current = origin;
      setSelectedQuakeOrigin(origin);
    }
  }, []);

  // 津波情報(P2P地震情報API)。地震情報と同じWebSocket接続を共有する(下のuseEffect参照)。
  const [tsunamis,          setTsunamis]          = useState([]);
  const [tsunamiStatus,     setTsunamiStatus]     = useState("loading"); // loading | ready | error
  const [selectedTsunamiId, setSelectedTsunamiId] = useState(null);

  /* ─────────────────────────────────────────────────────
     緊急地震速報(P2P地震情報 EEW, code:556)。地震・津波情報と同じWebSocket接続を
     共有する(下のuseEffect参照)。/historyでの初期取得は行わず、ライブ受信のみ。
     eventIdごとに最新のレコードだけを保持する(続報が来るたびに上書き)。
     ・取消(cancelled)を一度受信したら、以後に遅れて届く非取消の続報では
       上書きしない(取消の表示を覆さないため)。
     ・「最終報」を判定できるフィールドがAPIに無いため、受信のたびに
       receivedLocalAtを更新し、EEW_STALE_MS間続報が無ければ自動的に一覧から外す
       (別のuseEffectでタイマー管理。下方)。
     ───────────────────────────────────────────────────── */
  const [eews, setEews] = useState([]);

  function handleIncomingEew(newEew) {
    setEews(prev => {
      const idx = prev.findIndex(e => e.eventId === newEew.eventId);
      if (idx === -1) {
        const withLocal = { ...newEew, receivedLocalAt: Date.now(), cancelledLocalAt: newEew.cancelled ? Date.now() : null };
        // 新規の(続報ではない)緊急地震速報が来た時、設定タブ以外を見ていれば
        // 自動でEEW詳細画面に切り替える。設定タブだけは対象外
        // (設定変更中に画面が奪われて操作が中断されるのを避けるため)。
        if (activeNavRef.current !== "settings") setEewDetailOpen(true);
        // リアルタイムタブで地震を選択して見ている間は、EEWの表示を隠している(computeEewVisibility)。
        // 新しい速報は見逃さないよう、選択を解除して表示する。
        if (shouldRevealIncomingEew({ selectedQuakeId: selectedQuakeIdRef.current, selectedQuakeOrigin: selectedQuakeOriginRef.current, existing: undefined, incoming: newEew })) selectQuake(null);
        return [withLocal, ...prev].slice(0, EEW_MAX_CONCURRENT);
      }
      const existing = prev[idx];
      // Wolfxを優先する方針: 既にWolfx由来のデータがある場合、P2P地震情報からの
      // 更新では上書きしない(Wolfx自身の更新は常に反映する)。
      if (existing.source === "wolfx" && newEew.source !== "wolfx") return prev;
      if (existing.cancelled && !newEew.cancelled) return prev; // 取消済みは以後の続報で覆さない
      // 続報で予報から警報へ切り上がった時も、隠れていると見逃すので、選択を解除して表示する。
      if (shouldRevealIncomingEew({ selectedQuakeId: selectedQuakeIdRef.current, selectedQuakeOrigin: selectedQuakeOriginRef.current, existing, incoming: newEew })) selectQuake(null);
      const next = [...prev];
      next[idx] = {
        ...newEew,
        receivedLocalAt: Date.now(),
        cancelledLocalAt: newEew.cancelled ? (existing.cancelledLocalAt || Date.now()) : null,
      };
      return next;
    });
  }

  // 続報・取消が一定時間来ないEEWを定期的に取り除く(タイムアウト方式のライフサイクル管理)。
  useEffect(() => {
    const id = setInterval(() => {
      setEews(prev => {
        const now = Date.now();
        const next = prev.filter(e => {
          if (e.cancelled) return now - (e.cancelledLocalAt || 0) < EEW_CANCEL_LINGER_MS;
          return now - (e.receivedLocalAt || 0) < EEW_STALE_MS;
        });
        return next.length === prev.length ? prev : next;
      });
    }, 1000);
    return () => clearInterval(id);
  }, []);

  /* ─────────────────────────────────────────────────────
     実験的機能: 緊急地震速報テスト配信
     実際のeews(WebSocketで更新され続ける)とは別のstateに持たせ、本物のデータ更新に
     巻き込まれて消えてしまわないようにする(津波テスト配信のtestTsunamiと同じ考え方)。
     index.html版の「複数EEW同時発報」「カスタムパラメータでの発報」に相当する機能を
     持たせるため、単一オブジェクトではなく配列(testEews)で複数のテストイベントを
     独立して保持し、それぞれ個別に続報・最終報・取消・削除ができるようにしている。
     ───────────────────────────────────────────────────── */
  const [testEews, setTestEews] = useState([]);
  // テストEEWも実際のEEWと同じく、取消報はEEW_CANCEL_LINGER_MS(10秒)経つと自動的に削除する。
  // (取消以外のテストEEWは、手動で削除するまで残す。)
  useEffect(() => {
    const id = setInterval(() => {
      setTestEews(prev => {
        const now = Date.now();
        const next = prev.filter(e => !(e.cancelled && now - (e.cancelledLocalAt || 0) >= EEW_CANCEL_LINGER_MS)
          && !(e.autoRemoveAt && now >= e.autoRemoveAt));
        return next.length === prev.length ? prev : next;
      });
    }, 1000);
    return () => clearInterval(id);
  }, []);


  // カスタムパラメータ(地震タブのカスタムEEWエディタ相当)から1件のテストEEWカードを組み立てる。
  // areas・maxIntensityKeyは呼び出し側で(距離減衰式により)計算済みのものを渡す。
  // idを指定した場合はそのidを使う(発報後も同じイベントを編集し続けるため、
  // フォームのeditingIdと一致させる必要がある)。
  function buildTestEewCard({ id, place, latitude, longitude, depth, magnitude, areas, maxIntensityKey, isWarnLevel, isPlum }) {
    const now = new Date();
    const originTimeStr = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}/${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
    const resolvedId = id || `test_${now.getTime()}_${Math.floor(Math.random() * 1000)}`;
    return {
      id: resolvedId, eventId: resolvedId,
      serial: "1",
      cancelled: false,
      isTraining: false,
      originTime: originTimeStr,
      arrivalTime: null,
      isAssumedHypocenter: false,
      place: place || "テスト震源",
      reducedPlace: "テスト",
      latitude, longitude, depth,
      magnitude,
      areas,
      maxIntensityKey,
      isTest: true,
      source: "test",
      isFinal: false,
      isWarnLevel: !!isWarnLevel,
      isPlum: !!isPlum,
      receivedLocalAt: Date.now(),
      cancelledLocalAt: null,
    };
  }

  // カスタムEEWエディタの初期値・「新規」に戻した時の値。
  function defaultEewTestForm() {
    return {
      editingId: null, // nullなら「新規発報」、既存イベントのidが入っていれば「そのイベントへの続報」
      place: "テスト震源(相模湾)",
      latitude: 35.2,
      longitude: 139.3,
      depth: 20,
      magnitude: 5.8,
      isPlum: false,
    };
  }
  const [eewTestForm, setEewTestForm] = useState(defaultEewTestForm);

  // 「地図をタップして震源を指定」モード。ONの間はMapCanvas側のクリックが
  // 震源ピックとして扱われる(津波警報テスト配信のtsunamiAreaPickActiveと同じ考え方)。
  const [eewEpicenterPickActive, setEewEpicenterPickActive] = useState(false);

  /**
   * テスト配信パネルからの操作を一手に受け付ける単一ディスパッチャ。
   * action:
   *   "dispatchForm" 現在のフォーム内容で発報。editingIdがあれば該当イベントへの
   *                  続報(震度・位置などを書き換えつつreportを1つ進める)、
   *                  無ければ新規イベントとして追加する。各地域の予測震度は
   *                  M・深さ・震源からの距離による減衰式でそのつど計算する
   *   "editLoad"     既存イベント(id)の現在値をフォームに読み込み、続報編集モードにする
   *   "resetForm"    フォームを初期値に戻し、続報編集モードを解除する(「新規」ボタン用)
   *   "startEpicenterPick" / "cancelEpicenterPick"  地図タップでの震源指定モードの開始/終了
   *   "update"(続報。パラメータは変えずreportだけ1つ進める) | "finalize"(最終報として発報) |
   *   "cancel"(取消を発報) | "remove"(一覧から削除) | "clearAll"(全部削除)
   */
  function handleTestEewAction(action, payload) {
    if (action === "dispatchForm") {
      const { editingId, ...params } = payload;
      // editingIdが現在のtestEewsに実在するかをここで(setState前に)確定させる。
      // idもここで一度だけ発行し、そのidをそのままフォームのeditingIdへ書き戻すことで、
      // 発報後も「このイベントを編集中」の状態を保つ(index.html版のcurrentSimEventIdと
      // 同じ考え方。以前はdefaultEewTestForm()でeditingIdごと消していたため、続けて
      // 「追加発報」を押すと毎回別イベント扱いになってしまっていた)。
      const idx = editingId ? testEews.findIndex(e => e.id === editingId) : -1;
      const isNew = idx === -1;
      const resultId = isNew ? `test_${Date.now()}_${Math.floor(Math.random() * 1000)}` : testEews[idx].id;
      setEewTestForm(prev => ({ ...prev, editingId: resultId }));

      // 各地域の予測最大震度は細分区域.jsonが要るため、距離減衰式の計算自体は
      // loadGeoData()の解決を待ってから行う(地図表示時に読み込み済みなので、
      // 実際にはほぼ即座に解決する)。
      loadGeoData().then(({ areas: areasGeoJSON }) => {
        const { areas: areasRaw, maxIntensityKey } = calcTestEewAreasByAttenuation(
          areasGeoJSON, params.latitude, params.longitude, params.magnitude, params.depth, params.isPlum
        );
        // 現在地カウントダウンの動作確認用に、各地域へ主要動の到達予想時刻を付ける。
        // 発生時刻は新規なら今、続報なら元のイベントの発生時刻(到達時刻は続報でも動かさない)。
        const testOriginMs = isNew ? Date.now() : (Date.parse(String(testEews[idx].originTime).replace(/-/g, "/")) || Date.now());
        const areas = params.isPlum ? areasRaw : withTestArrivalMs(areasRaw, testOriginMs, params.depth);
        // 警報/予報はテスト機能限定のルール: 最大震度5弱以上を警報、4以下を予報として
        // 自動判定する。一度警報級になったイベントは、その後の続報で計算上の震度が
        // 下がっても予報には戻さない(気象庁の実運用でも警報は取消されるまで解除されない)。
        const computedIsWarnLevel = isTestWarnLevel(maxIntensityKey);
        // 実際の速報と同じく、リアルタイムタブで地震を選択して見ている間に、新規の(または警報へ切り上がった)
        // テスト速報を出した時は、選択を解除して速報を表示する。
        const existingTest = isNew ? undefined : testEews[idx];
        if (shouldRevealIncomingEew({
          selectedQuakeId: selectedQuakeIdRef.current, selectedQuakeOrigin: selectedQuakeOriginRef.current,
          existing: existingTest,
          incoming: { cancelled: false, isWarnLevel: existingTest?.isWarnLevel === true ? true : computedIsWarnLevel },
        })) selectQuake(null);
        if (isNew) {
          setTestEews(prev => [...prev, buildTestEewCard({
            ...params, id: resultId, areas, maxIntensityKey, isWarnLevel: computedIsWarnLevel,
          })]);
        } else {
          setTestEews(prev => {
            const i = prev.findIndex(e => e.id === resultId);
            if (i === -1) return prev;
            const next = [...prev];
            const isWarnLevel = next[i].isWarnLevel === true ? true : computedIsWarnLevel;
            next[i] = {
              ...next[i],
              ...params,
              areas,
              maxIntensityKey,
              isWarnLevel,
              serial: String((parseInt(next[i].serial, 10) || 1) + 1),
              receivedLocalAt: Date.now(),
            };
            return next;
          });
        }
      }).catch(err => {
        console.error("細分区域データの読み込みに失敗しました(震度分布テスト):", err);
      });
      return;
    }
    if (action === "editLoad") {
      const target = testEews.find(e => e.id === payload?.id);
      if (!target) return;
      setEewTestForm({
        editingId: target.id,
        place: target.place,
        latitude: target.latitude,
        longitude: target.longitude,
        depth: target.depth,
        magnitude: target.magnitude,
        isPlum: !!target.isPlum,
      });
      return;
    }
    if (action === "resetForm") {
      setEewTestForm(defaultEewTestForm());
      return;
    }
    if (action === "patchForm") {
      setEewTestForm(prev => ({ ...prev, ...payload }));
      return;
    }
    if (action === "startEpicenterPick") {
      setEewEpicenterPickActive(true);
      return;
    }
    if (action === "cancelEpicenterPick") {
      setEewEpicenterPickActive(false);
      return;
    }
    if (action === "clearAll") {
      setTestEews([]);
      setEewTestForm(defaultEewTestForm());
      return;
    }
    // 以降は既存の特定イベント(id)に対する操作
    const { id } = payload || {};
    setTestEews(prev => {
      if (action === "remove") return prev.filter(e => e.id !== id);
      return prev.map(e => {
        if (e.id !== id) return e;
        if (action === "update") {
          return { ...e, serial: String((parseInt(e.serial, 10) || 1) + 1), receivedLocalAt: Date.now() };
        }
        if (action === "finalize") {
          return { ...e, serial: String((parseInt(e.serial, 10) || 1) + 1), isFinal: true, receivedLocalAt: Date.now() };
        }
        if (action === "cancel") {
          return { ...e, cancelled: true, cancelledLocalAt: Date.now(), receivedLocalAt: Date.now() };
        }
        return e;
      });
    });
    if (action === "remove" && eewTestForm.editingId === id) setEewTestForm(defaultEewTestForm());
  }

  // 地図タップで震源が確定した時のハンドラ(MapCanvasのonPickEewEpicenterから呼ばれる)。
  // 震央地名が判定できなかった場合(ep.jsonの読み込み失敗・データ範囲外など)は、
  // 前回の値を使い回さず、タップした座標そのものを地名欄に表示する。
  function handlePickEewEpicenter(lat, lon, placeName) {
    setEewTestForm(prev => ({
      ...prev,
      latitude: lat,
      longitude: lon,
      place: placeName || `テスト震源(北緯${lat.toFixed(2)}度 東経${lon.toFixed(2)}度)`,
    }));
    setEewEpicenterPickActive(false);
  }


  // テスト配信中は、実際の一覧の先頭にテストデータを合成する。地図・パネルとも、
  // 以降のEEW関連の判定はこちら(effectiveEews)を使う。
  // リプレイにEEWファイル(.eew.json)を読み込んでいる間は、ライブのEEWは出さず、
  // 再生時刻(データ時刻)に合わせたリプレイのEEWだけを出す。ライブと混ざらないようにするため。
  // 再生時計(clockMs)で決める。フレームの時刻に丸めないので、フレームの間隔が長くても
  // 報が飛ばず、震度の再生と同じ時計で動く。
  const replayHasEew = replayPlayer.loaded && replayPlayer.eews.length > 0;
  const replayEewTimeMs = replayHasEew
    ? (replayPlayer.clockMs ?? replayPlayer.frames[replayPlayer.currentIndex]?.dataTime?.getTime() ?? null)
    : null;
  const replayEews = useMemo(
    () => buildReplayEewsAt(replayPlayer.eews.map((e) => e.data), replayEewTimeMs),
    [replayPlayer.eews, replayEewTimeMs],
  );
  const baseEews = replayHasEew ? replayEews : eews;
  const effectiveEews = testEews.length > 0 ? [...testEews, ...baseEews] : baseEews;

  // リプレイのEEWが新しく出た時は、ライブの新規EEWと同じく、設定タブ以外ならEEW詳細を自動で開く
  // (リプレイの再生や、巻き戻して見直した時にも同じ動き)。
  const prevReplayEewEventRef = useRef(null);
  useEffect(() => {
    const id = replayEews[0]?.eventId ?? null;
    if (id && id !== prevReplayEewEventRef.current && activeNavRef.current !== "settings") setEewDetailOpen(true);
    prevReplayEewEventRef.current = id;
  }, [replayEews]);

  // 緊急地震速報(取消済みでないもの)が新たに発表された瞬間は、地震タブを「リアルタイム」に
  // 切り替えて速報を見落とさないようにする。その後は固定せず、虫眼鏡ボタンから地震検索を
  // 開くこともできる(検索中はEEW FABから速報の詳細を開ける)。
  const eewActive = effectiveEews.some(e => !e.cancelled);
  const prevEewActiveRef = useRef(false);
  useEffect(() => {
    if (eewActive && !prevEewActiveRef.current) setQuakeViewMode("realtime");
    prevEewActiveRef.current = eewActive;
  }, [eewActive]);
  const effectiveQuakeViewMode = quakeViewMode;
  // 実際に表示している内容。地震タブが「リアルタイム」の間は"realtime"として扱い、
  // 旧リアルタイムタブ向けの分岐(地図レイヤー・EEW表示・選択の反映範囲など)をそのまま使う。
  const effectiveNav = (activeNav === "quake" && effectiveQuakeViewMode === "realtime") ? "realtime" : activeNav;

  // リアルタイム(強震モニタ/S-net)は、一度開いたらアプリを閉じるまで接続を維持する。
  useEffect(() => {
    if (effectiveNav === "realtime" && !realtimeEverActivated) {
      setRealtimeEverActivated(true);
    }
  }, [effectiveNav, realtimeEverActivated]);

  // 緊急地震速報の詳細フローティングカードを表示中かどうか。左上のEewFabButtonを
  // 押すとtrueになり、専用の「戻る」ボタンで閉じるとfalseに戻る。既存のタブ
  // バー(NAV/activeNav)とは独立させ、どのタブを見ている最中でも割り込んで
  // 開けるようにしている。表示中の全EEWが無くなったら自動的に閉じる。
  // FAB/戻るボタン自体と、詳細カードの実際の描画はBottomDock側(戻るボタンと
  // 同じbackButtonBottom基準の高さに出すため)で行う。
  const [eewDetailOpen, setEewDetailOpen] = useState(false);
  useEffect(() => {
    if (eewDetailOpen && effectiveEews.length === 0) setEewDetailOpen(false);
  }, [eewDetailOpen, effectiveEews.length]);
  // FAB(!ボタン)を押すたびに1増える信号。eewDetailOpenは既にtrueのままだと
  // 値が変化せず「開いた瞬間」を検知するuseEffectが反応しないため、既に開いている
  // 状態でFABを押し直した時(例: 手元でパネルを閉じた後、再度確認したい時)にも
  // 確実にパネルの高さを開き直せるよう、別の信号として持たせている。
  const [eewOpenSignal, setEewOpenSignal] = useState(0);

  /* ─────────────────────────────────────────────────────
     実験的機能: 地震情報テスト配信
     設定の「実験的・テスト機能」がONの時だけ使える、UI確認用のダミー地震情報。
     緊急地震速報・津波警報のテスト配信と同じ考え方で、実際のquakes(WebSocketで
     更新され続ける)とは別のstateに持たせ、使う場面(effectiveQuakes)でだけ合成する。
     ①震度速報→②震源に関する情報→③震度に関する情報、と段階を追って配信できる
     ようにし、実際のmergeQuakeCards(dedupeQuakeList)がそのまま使えることを
     確認できるようにする。EEWのtestEewsと同様に、複数のテスト地震をtestQuakes
     (配列)にスタックでき、それぞれ個別に段階配信・編集・削除できる。発生日時も指定できる。
     ───────────────────────────────────────────────────── */
  function defaultQuakeTestForm() {
    return {
      editingId: null, // nullなら「新しいテスト地震として配信」、グループidが入っていれば「その地震への続報」
      dateTime: "",    // 発生日時(datetime-localの値)。空なら配信時の現在時刻を使う
      place: "テスト震源(相模湾)",
      latitude: 35.2,
      longitude: 139.3,
      depth: 20,
      magnitude: 5.8,
      domesticTsunami: "None", // ③確定報で使う津波判定
      longPeriod: 2,           // 地図で地域を選ぶ時に割り当てる階級(1〜4)
      longPeriodAreas: [],     // ④で配信する、階級を割り当てた細分区域 [{ name, grade }]
    };
  }
  const [quakeTestForm, setQuakeTestForm] = useState(defaultQuakeTestForm);
  // 配信中のテスト地震(複数スタック可)。1要素 = 1つの地震。
  //   { gid, form(配信に使った震源等のスナップショット。「編集」で読み込み直す用), card(mergeQuakeCardsで段階的に更新されるカード) }
  const [testQuakes, setTestQuakes] = useState([]);
  // 非同期(loadGeoData解決後)のコールバックから最新の配列を読むためのミラー。
  const testQuakesRef = useRef([]);
  function commitTestQuakes(next) {
    testQuakesRef.current = next;
    setTestQuakes(next);
  }
  const [quakeEpicenterPickActive, setQuakeEpicenterPickActive] = useState(false);
  // 長周期地震動階級を割り当てる地域を地図で選ぶモード(階級はフォームのlongPeriod、割り当てはフォームのlongPeriodAreas)
  const [quakeLpPickActive, setQuakeLpPickActive] = useState(false);
  // 地図の表示モード: "intensity"(各地の震度) | "instrumental"(計測震度)
  // | "pga"(最大加速度) | "longPeriod"(長周期地震動階級の細分区域塗り)。
  // 計測震度・加速度は地震月報ナビ由来など該当データがある地震でのみ選べる。
  const [quakeMapViewMode, setQuakeMapViewMode] = useState("intensity");
  const [quakeTestAutoPlaying, setQuakeTestAutoPlaying] = useState(false);

  /**
   * 地震情報テスト配信パネルからの操作を受け付けるディスパッチャ。
   * action:
   *   "patchForm"           フォームの値を部分更新する
   *   "broadcastStage"      { stage: "prompt"|"destination"|"detail" } の段階を配信する。
   *                         フォームのeditingIdが指す地震があれば、その地震への続報として
   *                         mergeQuakeCardsで統合する(日時を変えていればその地震の発生日時も更新)。
   *                         無ければ新しい地震としてスタックの先頭に追加し、以降の配信先にする。
   *   "autoPlaySequence"    新しいテスト地震を追加し、①→②→③の順に数秒間隔で自動配信する
   *   "editLoad"            { gid } 既存のテスト地震の内容をフォームに読み込み、配信先にする
   *   "newTarget"           配信先を「新しい地震」に切り替える(日時は現在時刻に戻す)
   *   "remove"              { gid } 指定したテスト地震を削除する
   *   "startEpicenterPick" / "cancelEpicenterPick"  地図タップでの震源指定モードの開始/終了
   *   "resetForm"           フォームを初期値に戻す
   *   "clearAll"            配信中のテスト地震・フォームをすべて片付ける
   */
  function handleTestQuakeAction(action, payload) {
    if (action === "patchForm") {
      setQuakeTestForm(prev => ({ ...prev, ...payload }));
      return;
    }
    if (action === "startEpicenterPick") {
      setQuakeEpicenterPickActive(true);
      return;
    }
    if (action === "cancelEpicenterPick") {
      setQuakeEpicenterPickActive(false);
      return;
    }
    if (action === "startLpPick") {
      setQuakeEpicenterPickActive(false);
      setQuakeLpPickActive(true);
      return;
    }
    if (action === "finishLpPick") {
      setQuakeLpPickActive(false);
      return;
    }
    if (action === "clearLpAreas") {
      setQuakeTestForm(prev => ({ ...prev, longPeriodAreas: [] }));
      return;
    }
    if (action === "resetForm") {
      setQuakeTestForm(defaultQuakeTestForm());
      return;
    }
    if (action === "newTarget") {
      setQuakeTestForm(prev => ({ ...prev, editingId: null, dateTime: "" }));
      return;
    }
    if (action === "editLoad") {
      const g = testQuakesRef.current.find(x => x.gid === payload?.gid);
      if (!g) return;
      setQuakeTestForm({ ...defaultQuakeTestForm(), ...g.form, editingId: g.gid, dateTime: testQuakeTimeToInput(g.card.time) });
      return;
    }
    if (action === "remove") {
      const g = testQuakesRef.current.find(x => x.gid === payload?.gid);
      if (!g) return;
      commitTestQuakes(testQuakesRef.current.filter(x => x.gid !== g.gid));
      if (selectedQuakeIdRef.current === g.card.id) selectQuake(null);
      setQuakeTestForm(prev => (prev.editingId === g.gid ? { ...prev, editingId: null } : prev));
      return;
    }
    if (action === "clearAll") {
      const selected = selectedQuakeIdRef.current;
      if (selected != null && testQuakesRef.current.some(g => g.card.id === selected)) selectQuake(null);
      commitTestQuakes([]);
      setQuakeTestAutoPlaying(false);
      setQuakeTestForm(defaultQuakeTestForm());
      return;
    }
    if (action === "broadcastStage") {
      const { stage, gid: gidArg, form: formArg } = payload;
      const form = formArg || quakeTestForm;
      // 配信先: 明示指定(自動配信)→フォームのeditingId の順。実在しなければ新規扱い。
      let gid = gidArg || form.editingId;
      const existing = testQuakesRef.current.find(g => g.gid === gid);
      if (!existing) gid = gidArg || `tq_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      // 発生日時: フォームで指定があればそれ、無ければ既存の地震の日時、それも無ければ今。
      const time = testQuakeTimeFromInput(form.dateTime) || existing?.card.time || formatTestQuakeNow();
      const issueTimeStr = formatTestQuakeNow();
      setQuakeTestForm(prev => ({ ...prev, editingId: gid }));
      const snapshot = {
        place: form.place, latitude: form.latitude, longitude: form.longitude,
        depth: form.depth, magnitude: form.magnitude, domesticTsunami: form.domesticTsunami,
      };
      // 各地域の震度分布は細分区域.jsonが要るため、loadGeoData()の解決を待ってから計算する
      // (地図表示時に読み込み済みなので、実際にはほぼ即座に解決する)。
      loadGeoData().then(({ areas: areasGeoJSON }) => {
        const card = buildTestQuakeStageCard(stage, form, time, issueTimeStr, areasGeoJSON, gid);
        const list = testQuakesRef.current;
        const prevGroup = list.find(g => g.gid === gid) || null;
        // 日時を変えて続報した場合、既存カードの発生日時も更新してからマージする
        // (mergeQuakeCardsはtimeに先に渡した側の値を使うため)。
        const merged = mergeQuakeCards(prevGroup ? { ...prevGroup.card, time } : null, card);
        // 段階が進むとカードのid(..._prompt→..._destination等)が変わるため、選択中のまま
        // 何もしないと選択が外れて詳細画面が一覧表示に戻ってしまう。選択中のテスト地震が
        // この続報の対象そのものであれば、新しいidへ選択を引き継ぐ。
        if (prevGroup && selectedQuakeIdRef.current === prevGroup.card.id && merged.id !== prevGroup.card.id) {
          selectQuake(merged.id);
        }
        // 長周期地震動階級(④で配信済みのもの)は、後から①②③を配信しても消さない。
        const lpCard = prevGroup?.card?.longPeriodInfo
          ? { ...merged, longPeriod: prevGroup.card.longPeriod, longPeriodInfo: prevGroup.card.longPeriodInfo }
          : merged;
        const group = { gid, form: snapshot, card: lpCard };
        commitTestQuakes(prevGroup
          ? list.map(g => (g.gid === gid ? group : g))
          : [group, ...list]);
      }).catch(err => {
        console.error("細分区域データの読み込みに失敗しました(地震情報テスト):", err);
      });
      return;
    }
    if (action === "broadcastLongPeriod") {
      // ④ 長周期地震動に関する観測情報(階級はフォームのlongPeriod)。配信先の地震が無ければ何もしない
      // (実際にも、観測情報は震度情報の後に出るため)。
      const form = quakeTestForm;
      const list = testQuakesRef.current;
      const prevGroup = list.find(g => g.gid === form.editingId) || null;
      if (!prevGroup) return;
      const assigned = Array.isArray(form.longPeriodAreas) ? form.longPeriodAreas : [];
      let lg, info;
      if (assigned.length > 0) {
        // 地図で選んだ地域の階級をそのまま使う(最大階級はその最大値)。
        lg = Math.max(...assigned.map(a => a.grade));
        info = {
          eventId: "test", maxLg: lg, issuedAtMs: null, cities: [],
          areas: assigned.map(a => ({ name: a.name, lg: a.grade })).sort((a, b) => b.lg - a.lg || a.name.localeCompare(b.name, "ja")),
          hypocenterName: prevGroup.card.place ?? null,
        };
      } else {
        // 地域を選んでいない時は、観測点から自動でダミーを作る(階級はフォームのlongPeriodが最大)。
        lg = Math.min(4, Math.max(1, Math.round(Number(form.longPeriod) || 1)));
        info = buildTestLongPeriodInfo(prevGroup.card, lg, null);
      }
      const group = { ...prevGroup, card: { ...prevGroup.card, longPeriod: lg, longPeriodInfo: info } };
      commitTestQuakes(list.map(g => (g.gid === prevGroup.gid ? group : g)));
      return;
    }
    if (action === "autoPlaySequence") {
      // 新しいテスト地震を追加し、①→②→③を数秒間隔で自動配信する(既存のテスト地震は残る)。
      // 日時が未入力なら、3段階で同じ発生時刻になるよう開始時点の時刻で固定する。
      const gid = `tq_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const form = {
        ...quakeTestForm, editingId: null,
        dateTime: quakeTestForm.dateTime || testQuakeTimeToInput(formatTestQuakeNow()),
      };
      setQuakeTestAutoPlaying(true);
      const stages = ["prompt", "destination", "detail"];
      let i = 0;
      const step = () => {
        handleTestQuakeAction("broadcastStage", { stage: stages[i], gid, form });
        i += 1;
        if (i < stages.length) {
          setTimeout(step, 3000);
        } else {
          setQuakeTestAutoPlaying(false);
        }
      };
      step();
      return;
    }
  }

  // 地図タップで震源が確定した時のハンドラ(MapCanvasのonPickEewEpicenterから呼ばれる。
  // 「今どちらのテスト配信パネルを開いているか」で行き先を切り替えるのではなく、
  // quakeEpicenterPickActiveがtrueの間だけこちらへ、そうでなければEEW側へ、という
  // 単純な排他制御にしている(両方同時にONにはならない)。
  // 地図タップで、細分区域に長周期地震動階級(フォームのlongPeriod)を割り当てる/外す。
  // 同じ階級が付いている地域をもう一度タップすると外れ、違う階級が付いていれば付け替える。
  function handlePickQuakeLpArea(areaName) {
    setQuakeTestForm(prev => {
      const grade = Math.min(4, Math.max(1, Math.round(Number(prev.longPeriod) || 1)));
      const list = Array.isArray(prev.longPeriodAreas) ? prev.longPeriodAreas : [];
      const cur = list.find(a => a.name === areaName);
      const next = cur && cur.grade === grade
        ? list.filter(a => a.name !== areaName)
        : [...list.filter(a => a.name !== areaName), { name: areaName, grade }];
      return { ...prev, longPeriodAreas: next };
    });
  }

  function handlePickQuakeEpicenter(lat, lon, placeName) {
    setQuakeTestForm(prev => ({
      ...prev,
      latitude: lat,
      longitude: lon,
      place: placeName || `テスト震源(北緯${lat.toFixed(2)}度 東経${lon.toFixed(2)}度)`,
    }));
    setQuakeEpicenterPickActive(false);
  }

  /* ─────────────────────────────────────────────────────
     実験的機能: 地震検知テスト
     揺れ検知エンジン(shakeDetection.ts)の動作確認用に、実際の地震を待たずに
     震源・M・深さを指定して仮想的な揺れを発生させる。EEW・地震情報のテスト
     配信と同じ考え方で、地図タップによる震源指定(shakeTestEpicenterPickActive)
     を持つ。
     配信中のダミー地震(quakes)を差し込むテストとは異なり、こちらは観測点
     ごとのリアルタイム震度値(realtimeValues)を差し込む必要があるため、
     shakeTestSimulation.tsで事前計算した到達時刻・ピーク震度(perStation)を
     元に、tickごとの経過時間から現在値を計算して合成する(下のuseEffect)。
     ───────────────────────────────────────────────────── */
  function defaultShakeTestForm() {
    return {
      place: "テスト震源(相模湾)",
      latitude: 35.2,
      longitude: 139.3,
      depth: 20,
      magnitude: 5.8,
      // 緊急地震速報との連動(非推奨・自己責任の実験的機能。既定OFF)。同意(eewConsent)は開始のたびに必要。
      // 設定した震源(正解の震源)の菱形マークを地図に表示するか。既定ON。
      showTrueEpicenter: true,
      eewLinked: false,
      eewConsent: false,
      // 断層の設定(M6.6以上で使う。震源=破壊の開始点)
      faultStrike: 0,
      faultDirection: "both",
      faultSpeed: 2.8,
    };
  }
  const [shakeTestForm, setShakeTestForm] = useState(defaultShakeTestForm);
  const [shakeTestEpicenterPickActive, setShakeTestEpicenterPickActive] = useState(false);
  // 実行中のシミュレーション本体。複数同時実行に対応するため配列で持つ。
  // 各要素: { id, startedAt, perStation, form }
  const [shakeTests, setShakeTests] = useState([]);
  // shakeTests実行中に一定間隔で値を再計算させるための、ただのカウンタ。
  const [shakeTestTick, setShakeTestTick] = useState(0);
  // 連動シミュレーション(震源推定→テストEEW)の補助状態。
  //   simEewTrackRef: 推定イベントid → 発報の記録(続報判定・消失検知用)
  //   stoppedSimTestIdsRef: 手動で停止したシミュレーションのid(終了時に取消/最終報を分けるため)
  const simEewTrackRef = useRef(new Map());
  const stoppedSimTestIdsRef = useRef(new Set());
  // 連動シミュレーションの地震情報(震度速報・震源に関する情報・震源・震度に関する情報)の追跡とカード。
  //   simInfoTrackRef: 推定イベントid → { testId, state(発表判定), areaCache, firstAt, lastSeenAt, lastShakingAt, originMs, lastEst, lastDetections }
  //   simInfoCardsRef: 推定イベントid → mergeQuakeCardsで段階統合したカード(表示用stateのミラー)
  const simInfoTrackRef = useRef(new Map());
  const simInfoCardsRef = useRef(new Map());
  // EEWがキャンセル(誤検知として取消)された推定イベントid → テストid。地震情報は出さない。
  const simInfoSuppressedRef = useRef(new Map());
  const [simInfoCards, setSimInfoCards] = useState([]);
  function commitSimInfoCard(eventId, stageCard) {
    const merged = mergeQuakeCards(simInfoCardsRef.current.get(eventId) ?? null, stageCard);
    simInfoCardsRef.current.set(eventId, merged);
    setSimInfoCards([...simInfoCardsRef.current.values()]);
  }
  function clearSimInfo() {
    simInfoTrackRef.current.clear();
    simInfoCardsRef.current.clear();
    simInfoSuppressedRef.current.clear();
    setSimInfoCards([]);
  }
  // 検知・検知テストの共有: メインは結果を配信し、サブは受け取って表示する
  const sharedDetectionRef = useRef("");
  useEffect(() => {
    if (SUB_WINDOW || !isTauri()) return undefined;
    const id = setTimeout(() => {
      const payload = serializeSharedDetection({
        shakeEvents, epicenterEstimates, shakeTests, testEews, simInfoCards,
      });
      const signature = JSON.stringify(payload);
      if (signature === sharedDetectionRef.current) return;
      sharedDetectionRef.current = signature;
      emitSharedDetection(payload).catch(() => {});
    }, 200);
    return () => clearTimeout(id);
  }, [shakeEvents, epicenterEstimates, shakeTests, testEews, simInfoCards]);
  useEffect(() => {
    if (!SUB_WINDOW || !isTauri()) return undefined;
    let unlisten = null;
    let cancelled = false;
    listenSharedDetection((payload) => {
      const shared = deserializeSharedDetection(payload);
      setShakeEvents(shared.shakeEvents || []);
      setEpicenterEstimates(shared.epicenterEstimates || new Map());
      setShakeTests(shared.shakeTests || []);
      setTestEews(shared.testEews || []);
      setSimInfoCards(shared.simInfoCards || []);
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    }).catch(() => {});
    return () => { cancelled = true; unlisten?.(); };
  }, []);
  // サブの地図解析は自前で回さず、メインの検知・推定結果をそのまま描く
  const sharedAnalysis = useMemo(
    () => (SUB_WINDOW ? { shakeEvents, estimates: epicenterEstimates } : null),
    [shakeEvents, epicenterEstimates]
  );

  const [shakeTestEewNotice, setShakeTestEewNotice] = useState(null);
  const shakeTestsRef = useRef([]);
  // 連動シミュレーションの判定に使う地域データ(細分区域・都道府県=陸域判定・震央地名)。初回だけ読み込んで保持する。
  const simGeoRef = useRef({ areas: null, prefectures: null, epicenters: null, loading: false });
  const realEewActiveRef = useRef(false);
  // レベル法の報の管理(simTestId → { eewId, serial, triggerId, hold(地域名→観測震度), areaNames, issuedAt, confirmed, cancelled, absorbed })
  // レベル法の報は、通常方式の報とは別の報にしない。通常方式の報が出る前だけの最初の段階で、通常方式の報が出たら同じカードに統合する。
  const simLevelRef = useRef(new Map());
  const testEewsRef = useRef([]);
  // 連動シミュレーションのログ(セッション中のみ。更新理由などはEEWカードには出さず、ここにまとめる)
  const [simEewLog, setSimEewLog] = useState([]);
  const pushSimLog = useCallback(entries => {
    if (entries.length > 0) setSimEewLog(prev => [...prev, ...entries].slice(-SIM_LOG_MAX));
  }, []);

  // 地震検知テスト実行中の「正解」の震源群(MapCanvasへ渡す用、複数同時
  // 実行に対応)。実行中でなければ空配列。
  const shakeTestTrueEpicenters = useMemo(() => shakeTests.map(t => ({
    lat: t.form.latitude,
    lon: t.form.longitude,
    depthKm: t.form.depth,
    magnitude: t.form.magnitude,
  })), [shakeTests]);

  function handleShakeTestAction(action, payload) {
    if (action === "clearEewLog") { setSimEewLog([]); return; }
    if (action === "patchForm") {
      setShakeTestForm(prev => ({ ...prev, ...payload }));
      return;
    }
    if (action === "startEpicenterPick") {
      setShakeTestEpicenterPickActive(true);
      return;
    }
    if (action === "cancelEpicenterPick") {
      setShakeTestEpicenterPickActive(false);
      return;
    }
    if (action === "resetForm") {
      setShakeTestForm(defaultShakeTestForm());
      return;
    }
    if (action === "start") {
      if (shakeTestForm.latitude == null || shakeTestForm.longitude == null) return;
      if (realtimeStream.stations.length === 0) return;
      // 緊急地震速報との連動。非推奨・自己責任のため、同意と各前提条件を、UIだけに頼らずここでも確認する。
      const wantsLink = !!shakeTestForm.eewLinked;
      if (wantsLink) {
        if (!shakeTestForm.eewConsent) return;
        if (!shakeDetectionEnabled || !epicenterEstimationEnabled || gridDetectionEnabled) {
          setShakeTestEewNotice("連動には、設定の「揺れ検知」と「震源推定」をONにし、検知方式を通常方式にする必要があります。");
          return;
        }
        if (isRealEewActive([...eews, ...replayEews])) {
          setShakeTestEewNotice("実際の緊急地震速報が発表中のため、開始できません。");
          return;
        }
        setShakeTestEewNotice(null);
      }
      const perStation = prepareShakeTest(
        {
          lat: shakeTestForm.latitude,
          lon: shakeTestForm.longitude,
          magnitude: shakeTestForm.magnitude,
          depth: shakeTestForm.depth,
        },
        realtimeStream.stations,
        {
          // 観測点ごとの地盤増幅: 最寄りの気象庁観測点のARV・AVS30(観測点マスタ)から求める。
          siteLookup: stations?.length > 0 ? buildSiteLookup(stations) : null,
          // 震央が海域か(読み込み済みの都道府県データが無ければ陸域として扱う)。海域は揺れの継続が長め。
          offshore: simGeoRef.current.prefectures
            ? !findPrefectureNameByPoint(simGeoRef.current.prefectures, shakeTestForm.latitude, shakeTestForm.longitude)
            : false,
          // ノイズ基線: 開始時点の実況値をそのまま各観測点の基線として渡す(その日の実際の
          // うるささでシミュレーションする)。ただし実際に揺れている最中(最大値2.0以上)に
          // 開始した場合は、揺れを基線と誤認しないよう渡さない。
          baselineByStation: (() => {
            const values = realtimeStream.values;
            if (!values || values.size === 0) return undefined;
            let maxLive = -Infinity;
            for (const v of values.values()) if (v > maxLive) maxLive = v;
            return maxLive < 2.0 ? new Map(values) : undefined;
          })(),
          // M6.6以上は、震源を破壊の開始点とする有限断層(小震源に分割)として扱う。
          fault: shakeTestForm.magnitude >= 6.6 ? {
            strikeDeg: Number(shakeTestForm.faultStrike) || 0,
            direction: shakeTestForm.faultDirection || "both",
            ruptureSpeedKmS: Number(shakeTestForm.faultSpeed) || 2.8,
          } : null,
        }
      );
      // 複数同時実行に対応するため、既存の実行中シミュレーションを止めずに
      // 追加する(置き換えではなく配列への追加)。
      const newTest = {
        id: `shaketest-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        startedAt: Date.now(),
        perStation,
        form: shakeTestForm,
        eewLinked: wantsLink,
      };
      setShakeTests(prev => [...prev, newTest]);
      if (wantsLink) {
        setShakeTestForm(prev => ({ ...prev, eewConsent: false })); // 同意は毎回取り直す
        pushSimLog([makeSimLogEntry({
          at: Date.now(), kind: "開始",
          note: `連動シミュレーション開始: ${shakeTestForm.place} M${Number(shakeTestForm.magnitude).toFixed(1)} 深さ${shakeTestForm.depth}km(実際の観測データを遮断)`,
        })]);
      }
      return;
    }
    if (action === "stop") {
      // payload.idが指定されていればそのシミュレーションだけ個別に停止する。
      // 指定が無ければ(バナーの「停止」ボタン等)全て停止する。
      if (shakeTests.some(t => t.eewLinked && (!payload?.id || t.id === payload.id))) {
        pushSimLog([makeSimLogEntry({ at: Date.now(), kind: "停止", note: "手動で停止しました" })]);
      }
      if (payload?.id) {
        stoppedSimTestIdsRef.current.add(payload.id);
        setShakeTests(prev => prev.filter(t => t.id !== payload.id));
      } else {
        for (const t of shakeTests) stoppedSimTestIdsRef.current.add(t.id);
        setShakeTests([]);
      }
      return;
    }
  }

  function handlePickShakeTestEpicenter(lat, lon, placeName) {
    setShakeTestForm(prev => ({
      ...prev,
      latitude: lat,
      longitude: lon,
      place: placeName || `テスト震源(北緯${lat.toFixed(2)}度 東経${lon.toFixed(2)}度)`,
    }));
    setShakeTestEpicenterPickActive(false);
  }

  // シミュレーション実行中は、本物のWebSocket更新(realtimeStream.values)とは
  // 独立して値を再計算する必要があるため、専用のタイマーでshakeTestTickを回す。
  // 本物のリアルタイムデータの更新間隔(1秒ごと)に合わせている。各シミュ
  // レーションは、全観測点が平常値近くまで減衰し終えたら個別に自動終了する
  // (他のシミュレーションが実行中でも、終わったものだけ配列から取り除く)。
  const hasActiveShakeTest = shakeTests.length > 0;
  useEffect(() => {
    if (!hasActiveShakeTest) return;
    const interval = setInterval(() => {
      const now = Date.now();
      setShakeTests(prev => {
        const stillRunning = prev.filter(t => !isShakeTestFinished(t.perStation, now - t.startedAt));
        return stillRunning.length === prev.length ? prev : stillRunning;
      });
      setShakeTestTick(t => t + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [hasActiveShakeTest]);

  // MapCanvas(地図描画・揺れ検知エンジンの両方)へ渡す実質的なrealtimeValues。
  // 優先順位: リプレイ再生中 > シミュレーション実行中 > 本物のリアルタイムデータ。
  // シミュレーション実行中は、本物のデータに観測点ごとのシミュレーション値を
  // 上書き合成する。検知エンジン側からは本物のデータと区別が付かない。
  // 複数のシミュレーションが同時実行されている場合、同じ観測点の値が
  // 複数のシミュレーションから計算されることがあるため、その場合はより
  // 震度の高い方を採用する。
  const effectiveRealtimeValues = useMemo(() => {
    if (replayPlayer.loaded) return replayPlayer.values;
    if (shakeTests.length === 0) return realtimeStream.values;
    const now = Date.now();
    const overlayMerged = new Map();
    for (const test of shakeTests) {
      const elapsed = now - test.startedAt;
      const overlay = computeShakeTestValues(test.perStation, elapsed);
      for (const [id, v] of overlay) {
        const existing = overlayMerged.get(id);
        // 重複した観測点は、より震度の高い方を採用する。
        overlayMerged.set(id, existing == null ? v : Math.max(existing, v));
      }
    }
    // 【R1 隔離】緊急地震速報連動のシミュレーションが1つでも動いている間は、実際の観測データを検知・推定へ
    // 渡さず、シミュレーション値だけにする。同時刻に実際の地震が起きても、その揺れが同じ検知イベント・
    // 震源推定に混ざり、テストEEWとして表示されることを防ぐ(この間、実地震の揺れ検知は止まる)。
    const sealed = shakeTests.some(t => t.eewLinked);
    if (overlayMerged.size === 0) return sealed ? new Map() : realtimeStream.values;
    const merged = sealed ? new Map() : new Map(realtimeStream.values);
    for (const [id, v] of overlayMerged) merged.set(id, v);
    return merged;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [realtimeStream.values, shakeTests, shakeTestTick, replayPlayer.loaded, replayPlayer.values]);

  // 地図表示専用の実況値: 検知・推定に使うeffectiveRealtimeValuesは従来どおり
  // 「波が届いた観測点だけ」だが、地図ではテスト開始直後から全観測点を表示したいため、
  // 到達前の観測点には平常値を補って表示する(検知には渡さない)。
  const displayRealtimeValues = useMemo(() => {
    if (replayPlayer.loaded || shakeTests.length === 0) return effectiveRealtimeValues;
    const now = Date.now();
    const display = new Map(effectiveRealtimeValues);
    for (const test of shakeTests) {
      const overlay = computeShakeTestValues(test.perStation, now - test.startedAt, { includePreArrival: true });
      for (const [id, v] of overlay) if (!display.has(id)) display.set(id, v);
    }
    return display;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveRealtimeValues, shakeTests, shakeTestTick, replayPlayer.loaded]);

  /* ─────────────────────────────────────────────────────
     地震検知テスト連動の緊急地震速報シミュレーション(非推奨・自己責任の実験的機能)
     MeteoQuakeの震源推定(epicenterEstimates)を、テストEEW(testEews)として表示する。
     実際の地震を誤ってEEW表示しないための仕組みはsimEew.jsの冒頭コメント参照
     (R1隔離=上のeffectiveRealtimeValues、R2二重条件=下の推定→EEWのeffect、R3実EEW優先=その下のeffect)。
     ───────────────────────────────────────────────────── */
  const linkedShakeTests = useMemo(() => shakeTests.filter(t => t.eewLinked), [shakeTests]);
  const hasLinkedShakeTest = linkedShakeTests.length > 0;
  const realEewActive = isRealEewActive([...eews, ...replayEews]);
  useEffect(() => {
    shakeTestsRef.current = shakeTests;
    realEewActiveRef.current = realEewActive;
    testEewsRef.current = testEews;
  });

  // 推定 → テストEEW。発表条件・更新条件はsimEewRules.js(気象庁の技術的参考資料+MeteoQuake独自仕様)に従う。
  // 解析のたびに、前回の報(rec.state)と最新の推定を比べ、条件を満たした時だけ新しい報を出す。
  // 加えて、レベル法(観測点の揺れが一定以上なら、震源・Mの推定を待たずに予報を出す)も扱う。
  // 更新の理由などは、EEWカードには出さず、ログ(pushSimLog)にまとめる。
  useEffect(() => {
    const tracked = simEewTrackRef.current;
    const levels = simLevelRef.current;
    if (SUB_WINDOW) return; // 検知・推定・連動判定はメインで1回だけ実行し、結果を共有する
    if (!hasLinkedShakeTest) { tracked.clear(); levels.clear(); clearSimInfo(); return; }
    // 地域データは初回だけ読み込む。読み込みが終わるまでは判定せず、次の解析(1秒ごと)で判定する。
    const geo = simGeoRef.current;
    if (!geo.areas) {
      if (!geo.loading) {
        geo.loading = true;
        loadGeoData().then(g => { geo.areas = g.areas; geo.prefectures = g.prefectures; })
          .catch(err => { geo.loading = false; console.error("連動シミュレーションの地域データ読み込みに失敗しました:", err); });
        loadEpicenterNamesData().then(g => { geo.epicenters = g; }).catch(() => {});
      }
      return;
    }
    const now = Date.now();
    const simIds = collectSimStationIds(linkedShakeTests);
    const eventsById = new Map((shakeEvents || []).map(ev => [ev.id, ev]));
    const seen = new Set();
    const logs = []; // この解析で出すログ(最後にまとめて追加する)
    // 通常方式とPLUM法のハイブリッド: 観測震度の広がり(PLUM法)を、通常方式の予想震度に合成する。
    const plumNow = calcPlumAreaIntensities(geo.areas, realtimeStream.stations, effectiveRealtimeValues, simIds);
    let shaking = false; // シミュレーション観測点で、一定以上の揺れが続いているか(終了判定用)
    for (const id of simIds) {
      const v = effectiveRealtimeValues.get(id);
      if (Number.isFinite(v) && v > EEW_RULES.END_QUIET_INTENSITY) { shaking = true; break; }
    }

    // レベル法の対象(観測点の揺れが一定以上)を、シミュレーションごと・地域ごとにまとめる。
    const levelByTest = groupLevelTriggers(
      geo.areas, levelTriggerStations(realtimeStream.stations, effectiveRealtimeValues, simIds), linkedShakeTests
    );
    const levelIntensities = testId => {
      const m = new Map();
      for (const [name, a] of levelByTest.get(testId)?.areas || []) m.set(name, { intensity: a.intensity, key: a.key });
      return m;
    };

    // ── 震源とMによる報(通常方式)。レベル法の地域も、この報の一部として扱う ──
    for (const [eventId, est] of epicenterEstimates) {
      if (!canIssueFromEstimate(est)) continue;
      // R2(a): 元の検知点が全てシミュレーション対象の観測点であること
      if (!isSimulationOnlyEvent(eventsById.get(eventId), simIds)) continue;
      // R2(b): 推定の発生時刻が、シミュレーション開始の前後の許容内であること
      const owner = findOwnerTest(est, linkedShakeTests, now);
      if (!owner) continue;
      seen.add(eventId);
      let rec = tracked.get(eventId);
      if (!rec) {
        rec = { eewId: `${SIM_EEW_ID_PREFIX}${eventId}`, testId: owner.id, firstAt: now, lastSeenAt: now, lastShakingAt: now, lastIssuedAt: 0, state: null, serial: 0, plumHold: new Map(), levelHold: new Map(), ended: false };
        tracked.set(eventId, rec);
      }
      rec.lastSeenAt = now;
      if (shaking) rec.lastShakingAt = now;
      if (rec.ended) continue;
      // 予想震度は発表値(M0.1刻み・深さ10km刻み)で計算する。更新判定は内部値(est)で行う(simEewRules.evaluateReport)。
      const attenuation = calcTestEewAreasByAttenuation(
        geo.areas, est.lat, est.lon, publishedMagnitude(est.magnitude), publishedDepthKm(est.depthKm), false
      );
      holdPlum(rec.plumHold, plumNow); // 一度出たPLUM法の予想震度は下げない
      // 強い揺れを観測した地域(レベル法)も、通常方式の報に合流させる。レベル法の報が先に出ていれば、その地域も引き継ぐ。
      holdPlum(rec.levelHold, levelIntensities(owner.id));
      const pendingLevel = !rec.state ? levels.get(owner.id) : null;
      if (pendingLevel && !pendingLevel.cancelled && !pendingLevel.absorbed) holdPlum(rec.levelHold, pendingLevel.hold);
      const latestForReport = {
        raw: { lat: est.lat, lon: est.lon, depthKm: est.depthKm, magnitude: est.magnitude },
        stationCount: est.pointCount ?? 0,
        inland: !!findPrefectureNameByPoint(geo.prefectures, est.lat, est.lon),
        forecast: buildForecast(attenuation, rec.plumHold, rec.levelHold),
      };
      let evaluated = evaluateReport(rec.state, latestForReport);
      // 定時報: 第1報の後、更新条件を満たさないまま一定時間(10秒)が過ぎたら、内容が同じでも報を1つ出す。
      if (!evaluated && rec.state && now - rec.lastIssuedAt >= EEW_RULES.PERIODIC_REPORT_MS) {
        evaluated = evaluateReport(rec.state, latestForReport, { periodic: true });
      }
      if (!evaluated) continue; // 発表条件・更新条件を満たさない: 報は出さない(報番号も増やさない)
      const isFirst = !rec.state;
      const prevState = rec.state;
      const wasWarn = prevState?.warn === true;
      // レベル法の報が先に出ていれば、通常方式の最初の報は、その報の続報として同じカードを更新する(報番号は続ける)。
      // レベル法と通常方式の報は、別の報として分けない。
      let absorbed = null;
      if (isFirst && pendingLevel && !pendingLevel.cancelled && !pendingLevel.absorbed) {
        absorbed = pendingLevel;
        pendingLevel.absorbed = true;
        rec.eewId = pendingLevel.eewId;
      }
      const asNewCard = isFirst && !absorbed;
      rec.state = evaluated.state;
      rec.lastIssuedAt = now;
      rec.serial = absorbed ? absorbed.serial + 1 : rec.serial + 1;
      const place = geo.epicenters ? findEpicenterNameByPoint(geo.epicenters, est.lat, est.lon) : null;
      logs.push(makeSimLogEntry({
        at: now, kind: asNewCard ? "発表" : "更新", method: "通常", serial: rec.serial, state: evaluated.state,
        reasons: absorbed ? [...evaluated.reasons, "レベル法の報を引き継ぎ"] : evaluated.reasons,
        changes: describeChanges(prevState, evaluated),
        note: [
          evaluated.display.intensityHidden ? "1観測点の結果のため、予測震度は載せていません" : "",
          (() => {
            const lvAdded = evaluated.display.areas.filter(a => a.isLevel && !prevState?.areaClasses.has(a.name)).map(a => a.name);
            return lvAdded.length > 0 ? `レベル法(強い揺れを観測した観測点の地域)で追加: ${lvAdded.join("、")}` : "";
          })(),
        ].filter(Boolean).join(" / "),
      }));
      if (shouldRevealIncomingEew({
        selectedQuakeId: selectedQuakeIdRef.current, selectedQuakeOrigin: selectedQuakeOriginRef.current,
        existing: asNewCard ? undefined : { isWarnLevel: absorbed ? false : wasWarn },
        incoming: { cancelled: false, isWarnLevel: evaluated.state.warn },
      })) selectQuake(null);
      const eewId = rec.eewId;
      setTestEews(prev => {
        const i = prev.findIndex(e => e.id === eewId);
        if (i === -1) {
          if (!asNewCard) return prev; // 利用者が削除済みの続報は出し直さない
          return [...prev, buildSimEewCard({ eventId, est, evaluated, place, simTestId: owner.id, nowMs: now, areasGeoJSON: geo.areas })];
        }
        if (prev[i].cancelled) return prev;
        const next = [...prev];
        next[i] = buildSimEewFollowUp(prev[i], { est, evaluated, place, nowMs: now, areasGeoJSON: geo.areas });
        return next;
      });
    }

    // ── レベル法: 観測点の揺れが一定以上なら、震源・Mの推定を待たずに予報(震度5弱程度以上)を出す ──
    // 通常方式の報がまだ無い間の、最初の段階。通常方式の報がすでにある地震では、別の報を出さず、上の通常方式の更新に合流する。
    // すでに震度5弱以上で報に含まれている地域の揺れでは、新たに発表しない(気象庁)。
    if (levelByTest.size > 0) {
      const covered = new Set();
      for (const rec of tracked.values()) {
        if (!rec.state) continue;
        for (const [name, idx] of rec.state.areaClasses) if (idx >= CLASS_INDEX_5_MINUS) covered.add(name);
      }
      for (const lv of levels.values()) if (!lv.cancelled) for (const n of lv.areaNames) covered.add(n);
      for (const [testId, g] of levelByTest) {
        const normalActive = [...tracked.values()].some(r => r.testId === testId && r.state && !r.ended);
        if (normalActive) continue; // 通常方式の報が出ている: 上の更新に合流済み
        const lv = levels.get(testId);
        if (lv && (lv.cancelled || lv.absorbed)) continue;
        const fresh = [...g.areas.keys()].filter(n => !covered.has(n));
        if (fresh.length === 0) continue;
        if (!lv) {
          const eewId = simLevelEewId(testId);
          levels.set(testId, {
            eewId, serial: 1, triggerId: g.first.id,
            hold: new Map(fresh.map(n => [n, { intensity: g.areas.get(n).intensity, key: g.areas.get(n).key }])),
            areaNames: new Set(fresh), issuedAt: now, confirmed: false, cancelled: false, absorbed: false,
          });
          if (shouldRevealIncomingEew({
            selectedQuakeId: selectedQuakeIdRef.current, selectedQuakeOrigin: selectedQuakeOriginRef.current,
            existing: undefined, incoming: { cancelled: false, isWarnLevel: false },
          })) selectQuake(null);
          setTestEews(prev => prev.some(e => e.id === eewId) ? prev
            : [...prev, buildSimLevelCard({ simTestId: testId, station: g.first, areaNames: fresh, nowMs: now })]);
          logs.push(makeSimLogEntry({
            at: now, kind: "発表", method: "レベル法", serial: 1, reasons: ["レベル法による発表"], warn: false,
            note: `観測点の揺れが計測震度${EEW_RULES.LEVEL_INTENSITY}以上(100gal相当)に達したため、震源・Mの推定を待たずに発表。震度5弱程度以上: ${fresh.join("、")}`,
          }));
        } else {
          for (const n of fresh) {
            lv.areaNames.add(n);
            lv.hold.set(n, { intensity: g.areas.get(n).intensity, key: g.areas.get(n).key });
          }
          lv.serial += 1;
          const serial = lv.serial;
          setTestEews(prev => prev.map(e => (e.id === lv.eewId && !e.cancelled)
            ? buildSimLevelFollowUp(e, { areaNames: fresh, nowMs: now }) : e));
          logs.push(makeSimLogEntry({
            at: now, kind: "更新", method: "レベル法", serial, reasons: ["新しい地域で強い揺れを観測"], warn: false,
            note: `震度5弱程度以上に追加: ${fresh.join("、")}`,
          }));
        }
      }
    }
    // レベル法の報は、所定の時間内に2地点目の観測点を検知できなければ取り消す(気象庁のキャンセル報)。
    for (const lv of levels.values()) {
      if (lv.cancelled || lv.absorbed || lv.confirmed) continue;
      const confirmed = (shakeEvents || []).some(ev => Array.isArray(ev.detections) && ev.detections.length >= 2
        && ev.detections.some(d => d.id === lv.triggerId) && isSimulationOnlyEvent(ev, simIds));
      if (confirmed) { lv.confirmed = true; continue; }
      if (now - lv.issuedAt >= EEW_RULES.LEVEL_SECOND_STATION_TIMEOUT_MS) {
        lv.cancelled = true;
        setTestEews(prev => prev.map(e => (e.id === lv.eewId && !e.cancelled)
          ? { ...e, cancelled: true, cancelledLocalAt: now, receivedLocalAt: now } : e));
        logs.push(makeSimLogEntry({
          at: now, kind: "取消", method: "レベル法", serial: lv.serial, warn: false,
          note: "所定の時間内に2地点目の観測点を検知できなかったため取消",
        }));
      }
    }

    // 終了: 最初の検知から一定時間(600秒)、または、揺れが収まって一定時間たった時。最終報の表示にして、しばらく後に消す。
    for (const rec of tracked.values()) {
      if (rec.ended || !rec.state) continue;
      const elapsed = now - rec.firstAt;
      const quiet = now - rec.lastShakingAt;
      if (elapsed >= EEW_RULES.END_MAX_MS || (elapsed >= endMinElapsedMs(rec.state.pub.magnitude) && quiet >= EEW_RULES.END_QUIET_MS)) {
        rec.ended = true;
        const eewId = rec.eewId;
        setTestEews(prev => prev.map(e => (e.id === eewId && !e.cancelled && !e.isFinal)
          ? { ...e, isFinal: true, receivedLocalAt: now, autoRemoveAt: now + SIM_EEW_FINAL_LINGER_MS } : e));
        logs.push(makeSimLogEntry({
          at: now, kind: "最終報", method: "通常", serial: rec.serial, state: rec.state,
          note: elapsed >= EEW_RULES.END_MAX_MS ? "最初の検知から600秒が経過したため終了" : "揺れが収まったため終了",
        }));
      }
    }
    // 発報済みの推定が消えたまま一定時間たったら、誤検知として取消にする(シミュレーションが続いている間だけ)。
    for (const [eventId, rec] of tracked) {
      if (seen.has(eventId)) continue;
      if (now - rec.lastSeenAt < SIM_EEW_VANISH_CANCEL_MS) continue;
      tracked.delete(eventId);
      if (!rec.state || rec.ended) continue;
      const eewId = rec.eewId;
      setTestEews(prev => prev.map(e => (e.id === eewId && !e.cancelled)
        ? { ...e, cancelled: true, cancelledLocalAt: now, receivedLocalAt: now } : e));
      logs.push(makeSimLogEntry({
        at: now, kind: "取消", method: "通常", serial: rec.serial, state: rec.state,
        note: "推定イベントが消失したため(誤検知の想定)取消",
      }));
      // EEWがキャンセルされた地震には、地震情報(震度速報・震源に関する情報・
      // 震源・震度に関する情報)は出さない。既に出ていたらカードも取り消す。
      simInfoSuppressedRef.current.set(eventId, rec.testId);
      const itr = simInfoTrackRef.current.get(eventId);
      if (itr) itr.state.done = true;
      if (simInfoCardsRef.current.delete(eventId)) setSimInfoCards([...simInfoCardsRef.current.values()]);
    }
    // ── 地震情報(震度速報・震源に関する情報・震源・震度に関する情報): 観測結果から出す ──
    // EEW(予測)とは別に、観測した震度と最終推定から、気象庁の地震情報の段階で発表する。
    // 発表判定はsimQuakeInfo.js。ここではイベントごとの材料(観測スナップショット・推定・終了判定)を渡す。
    {
      const infoTrack = simInfoTrackRef.current;
      const stationNames = new Map((realtimeStream.stations || []).map(s => [s.id, s.name]));
      const stationSources = new Map((realtimeStream.stations || []).map(s => [s.id, s.source]));
      const infoEventIds = new Set([...epicenterEstimates.keys(), ...infoTrack.keys()]);
      for (const eventId of infoEventIds) {
        let tr = infoTrack.get(eventId);
        const est = epicenterEstimates.get(eventId) ?? null;
        const ev = eventsById.get(eventId);
        if (!tr) {
          if (simInfoSuppressedRef.current.has(eventId)) continue; // EEWがキャンセルされた地震には出さない
          if (!est || !canIssueFromEstimate(est)) continue;
          if (!isSimulationOnlyEvent(ev, simIds)) continue;
          const owner = findOwnerTest(est, linkedShakeTests, now);
          if (!owner) continue;
          tr = {
            testId: owner.id, state: createSimInfoState(), areaCache: new Map(),
            firstAt: now, lastSeenAt: now, lastShakingAt: now,
            lastGe2At: null, lastGrowthAt: now, lastDetCount: ev?.detections?.length ?? 0,
            originMs: Number.isFinite(est.originTime) ? est.originTime : now,
            lastEst: est, lastDetections: ev?.detections ?? [],
          };
          infoTrack.set(eventId, tr);
        }
        if (est) {
          tr.lastSeenAt = now;
          tr.lastEst = est;
          if (Number.isFinite(est.originTime)) tr.originMs = est.originTime;
        }
        if (ev?.detections) {
          // 検知点が増えている間は、まだ観測が広がっている(確定の20秒を数え直す)。
          if (ev.detections.length > tr.lastDetCount) { tr.lastGrowthAt = now; tr.lastDetCount = ev.detections.length; }
          tr.lastDetections = ev.detections;
        }
        // 確定の判定用: 計測震度2.0以上の観測点が今あるか(EEWの終了条件とは独立に数える)
        let ge2Now = false;
        for (const d of tr.lastDetections) {
          const v = effectiveRealtimeValues.get(d.id);
          if (Number.isFinite(v) && v >= SIM_INFO_RULES.DETAIL_QUIET_INTENSITY) { ge2Now = true; break; }
        }
        if (ge2Now) tr.lastGe2At = now;
        // 最大震度にはS-net等の海底観測点を含めない(陸の観測点の最大が最大震度)。
        const snapshot = buildObservedSnapshot(tr.lastDetections, geo.areas, tr.areaCache, id => stationNames.get(id) ?? null,
          { excludeFromMax: d => stationSources.get(d.id) === "snet" });
        const hypoSrc = est ?? tr.lastEst;
        const place = hypoSrc && geo.epicenters ? findEpicenterNameByPoint(geo.epicenters, hypoSrc.lat, hypoSrc.lon) : null;
        const pub = publishedHypo(hypoSrc, place);
        const elapsed = now - tr.firstAt;
        // 終了(確定の条件): 2.0以上の観測点が無くなり、検知点の増加も止まってから20秒。
        // どちらも起きていない追跡開始直後は、開始時刻を起点に数える。600秒で打ち切る。
        const quietStart = Math.max(tr.lastGe2At ?? -Infinity, tr.lastGrowthAt ?? tr.firstAt);
        const ended = elapsed >= SIM_INFO_RULES.DETAIL_MAX_MS || now - quietStart >= SIM_INFO_RULES.DETAIL_QUIET_MS;
        const gone = !est && !ev;
        if (tr.state.stage === 3 && gone && now - tr.lastSeenAt >= SIM_INFO_RULES.CORRECTION_GRACE_MS) tr.state.done = true;
        const ctx = {
          now, originMs: tr.originMs, snapshot, place, ended,
          est: hypoSrc ? { lat: hypoSrc.lat, lon: hypoSrc.lon, depthKm: hypoSrc.depthKm, magnitude: hypoSrc.magnitude, confirmed: est?.confirmed === true } : null,
          correctionSignature: simInfoSignature(snapshot, pub),
        };
        // 終了時は、震度速報→震源に関する情報→確定を同じタイミングで段階的に出すため繰り返す。
        for (let i = 0; i < 4; i++) {
          const prevStage = tr.state.stage;
          const issuance = advanceSimInfo(tr.state, ctx);
          if (!issuance) break;
          commitSimInfoCard(eventId, buildSimInfoCard({
            stage: issuance.stage, eventId, originMs: tr.originMs, issueMs: now, snapshot, hypo: pub, place,
          }));
          logs.push(makeSimLogEntry({
            at: now,
            kind: issuance.correction ? "訂正" : issuance.stage === "prompt" ? "震度速報" : issuance.stage === "destination" ? "震源情報" : "確定",
            note: issuance.correction
              ? "確定後に発表値・観測結果が変わったため訂正(震源・震度に関する情報)"
              : issuance.stage === "prompt"
                ? (prevStage === 1 ? "震度速報(続報)" : "震度速報")
                : issuance.stage === "destination" ? "震源に関する情報" : "震源・震度に関する情報",
          }));
          if (!ended) break;
        }
      }
    }
    pushSimLog(logs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epicenterEstimates, shakeEvents, linkedShakeTests, hasLinkedShakeTest]);

  // シミュレーションが終わった時のテストEEWの後始末。手動で停止したものは取消、自然終了したものは
  // 最終報にして、しばらく後に自動で消す。
  useEffect(() => {
    const liveIds = new Set(shakeTests.map(t => t.id));
    const tracked = simEewTrackRef.current;
    for (const [eventId, rec] of tracked) if (!liveIds.has(rec.testId)) tracked.delete(eventId);
    let infoRemoved = false;
    for (const [eventId, tr] of simInfoTrackRef.current) {
      if (!liveIds.has(tr.testId)) { simInfoTrackRef.current.delete(eventId); simInfoCardsRef.current.delete(eventId); infoRemoved = true; }
    }
    for (const [eventId, testId] of simInfoSuppressedRef.current) {
      if (!liveIds.has(testId)) simInfoSuppressedRef.current.delete(eventId);
    }
    if (infoRemoved) setSimInfoCards([...simInfoCardsRef.current.values()]);
    for (const id of simLevelRef.current.keys()) if (!liveIds.has(id)) simLevelRef.current.delete(id);
    const endedEews = testEewsRef.current.filter(e => isSimEew(e) && !e.cancelled && !e.isFinal && !liveIds.has(e.simTestId));
    if (endedEews.length === 0) return;
    const now = Date.now();
    pushSimLog(endedEews.map(e => {
      const stopped = stoppedSimTestIdsRef.current.has(e.simTestId);
      return makeSimLogEntry({
        at: now, kind: stopped ? "取消" : "最終報", method: e.isLevel ? "レベル法" : "通常", serial: e.serial, warn: e.isWarnLevel === true,
        note: stopped ? "手動で停止したため取消" : "シミュレーションの終了に伴う最終報",
      });
    }));
    setTestEews(prev => prev.map(e => {
      if (!isSimEew(e) || e.cancelled || e.isFinal || liveIds.has(e.simTestId)) return e;
      if (stoppedSimTestIdsRef.current.has(e.simTestId)) {
        return { ...e, cancelled: true, cancelledLocalAt: now, receivedLocalAt: now };
      }
      // 最終報の表示にする。更新が無いので、報番号は増やさない。
      return { ...e, isFinal: true, receivedLocalAt: now, autoRemoveAt: now + SIM_EEW_FINAL_LINGER_MS };
    }));
  }, [shakeTests]);

  // R3 実EEW優先: 本物の緊急地震速報が発表されたら、連動シミュレーションを中止してテストEEWを全て消す。
  useEffect(() => {
    if (!realEewActive || !hasLinkedShakeTest) return;
    setShakeTests(prev => prev.filter(t => !t.eewLinked));
    setTestEews(prev => prev.filter(e => !isSimEew(e)));
    simEewTrackRef.current.clear();
    simLevelRef.current.clear();
    clearSimInfo();
    pushSimLog([makeSimLogEntry({ at: Date.now(), kind: "中止", note: "実際の緊急地震速報が発表されたため、連動シミュレーションを中止" })]);
    setShakeTestEewNotice("実際の緊急地震速報が発表されたため、連動シミュレーションを中止しました。");
  }, [realEewActive, hasLinkedShakeTest]);

  // 地震検知テストパネルへ渡す、連動の可否と状態。
  const shakeTestEewLink = {
    estimationEnabled: shakeDetectionEnabled && epicenterEstimationEnabled,
    gridMode: shakeDetectionEnabled && gridDetectionEnabled,
    realEewActive,
    notice: shakeTestEewNotice,
    log: simEewLog,
  };

  // テスト配信中は、実際の一覧の先頭にテストデータを合成する。地震タブに関する
  // App側の判定(一覧・選択中の地震・地図表示)は、以降すべてこちらを使う。
  // テスト地震は発生日時を自由に変えられるため、テスト配信中だけ発生日時の新しい順に並べ直して
  // 実データと混ぜる(Array.sortは安定ソートなので、同時刻の実データ同士の順序は変わらない)。

  /* ─────────────────────────────────────────────────────
     実験的機能: 津波警報テスト配信
     設定の「実験的・テスト機能」がONの時だけ使える、UI確認用のダミー津波情報。
     実際のtsunamis(WebSocketで更新され続ける)とは別のstateに持たせ、
     使う場面(effectiveTsunamis)でだけ合成することで、本物のデータ更新に
     巻き込まれて消えてしまわないようにしている。
     ───────────────────────────────────────────────────── */
  const [testTsunami, setTestTsunami] = useState(null); // { ...tsunamiカード, isTest: true } | null
  const [wolfxTsunamiSample, setWolfxTsunamiSample] = useState(null); // { key, raw, nowMs } | null

  function broadcastTestTsunami({ areas, heightOverrides }) {
    const now = new Date();
    const pad2 = n => String(n).padStart(2, "0");
    const timeStr = `${now.getFullYear()}/${pad2(now.getMonth() + 1)}/${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
    const list = (areas && areas.length > 0) ? areas : [{ name: "テスト予報区", grade: "Warning" }];
    // 実際の津波情報(toTsunamiCard)と同じ考え方で、選んだ予報区の中で最も危険度が
    // 高いgradeを代表(maxGrade)として使う。予報区ごとに異なるグレードを選べるため。
    let maxGrade = null;
    let maxWeight = -1;
    list.forEach(a => {
      const w = tsunamiGradeInfo(a.grade).weight;
      if (w > maxWeight) { maxWeight = w; maxGrade = a.grade; }
    });
    // 観測点コード→高さ(m)の対応表。tsunamiHeightByStationの計算で、実際の
    // 潮位データから求めた値より優先して使われる(App側参照)。
    const heightOverridesMap = {};
    (heightOverrides || []).forEach(h => { heightOverridesMap[h.code] = h.heightM; });
    setTestTsunami({
      id: `test_${now.getTime()}`,
      time: timeStr,
      cancelled: false,
      areas: list.map(a => ({
        name: a.name, grade: a.grade,
        immediate: false, firstHeightCondition: null, firstHeightTime: null, maxHeightDescription: null,
      })),
      maxGrade,
      isTest: true,
      heightOverrides: heightOverridesMap,
    });
  }
  function cancelTestTsunami() {
    setTestTsunami(prev => (prev ? { ...prev, cancelled: true, maxGrade: null } : null));
  }
  function clearTestTsunami() {
    setTestTsunami(null);
    setWolfxTsunamiSample(null);
  }

  // Wolfxの実データ形式のサンプルを、本物の取得データの代わりに流し込む(津波警報テスト配信画面から)。
  // keyがnullなら元に戻す。読み込み中に別の操作があっても、最後に選んだものだけを反映する。
  const wolfxSampleReqRef = useRef(0);
  async function selectWolfxTsunamiSample(key) {
    const req = ++wolfxSampleReqRef.current;
    if (!key) { setWolfxTsunamiSample(null); return; }
    try {
      const loaded = await loadWolfxTsunamiSample(key);
      if (req !== wolfxSampleReqRef.current) return;
      setWolfxTsunamiSample(loaded);
    } catch (err) {
      console.warn("Wolfx津波サンプルの読み込みに失敗:", err);
    }
  }

  // テスト配信中は、実際の一覧の先頭にテストデータを合成する。以降、津波タブに
  // 関するApp側の判定(現在有効な津波・選択中の津波・地図表示)は、すべてこちらを使う。
  // 津波情報の取得元がWolfxの時は、Wolfxの「現在の状態」(警報等あり/解除)を先頭に置く。
  // Wolfxの状態が確認できない間(期限切れ・不明・未取得)は、P2P地震情報の一覧をそのまま使い、
  // 「津波の心配なし」とは決して断定しない。過去の津波一覧(tsunamiHistory)は常にP2P/気象庁。
  const wolfxTsunamiLive = useWolfxTsunami(!wolfxTsunamiSample);
  // サンプル選択中は、取得元の設定に関わらず、サンプルを本物のWolfx取得データとして扱う
  // (同じ解析・同じ表示経路を通る)。
  const wolfxSampleActive = !!wolfxTsunamiSample;
  const wolfxTsunami = useMemo(
    () => (wolfxTsunamiSample
      ? { status: "ready", result: parseWolfxTsunami(wolfxTsunamiSample.raw, wolfxTsunamiSample.nowMs) }
      : wolfxTsunamiLive),
    [wolfxTsunamiSample, wolfxTsunamiLive]
  );
  const tsunamisBySource = useMemo(() => {
    const card = wolfxTsunami.result?.card ?? null;
    if (!card) return tsunamis;
    const t0 = new Date(card.time).getTime();
    // 同じ発表がP2P側にも出ている場合は、Wolfx側を採用して重複を除く
    const rest = tsunamis.filter(t => !(Number.isFinite(t0) && Math.abs(new Date(t.time).getTime() - t0) < 60 * 1000));
    return [card, ...rest];
  }, [wolfxTsunami.result, tsunamis]);
  const tsunamiNotice = (() => {
    if (wolfxSampleActive) {
      const label = WOLFX_TSUNAMI_SAMPLES.find(s => s.key === wolfxTsunamiSample.key)?.label ?? "";
      const untrusted = wolfxTsunami.result?.state === "untrusted";
      const expired = wolfxTsunami.result?.state === "expired";
      return {
        uncertain: untrusted,
        expired,
        text: `【テスト】Wolfxの津波情報のサンプル「${label}」を表示しています。実際の津波情報ではありません。` +
          (untrusted ? "状態を確認できない場合の表示を確認するためのサンプルです。" : "") +
          (expired ? "失効した場合の表示を確認するためのサンプルです。" : ""),
      };
    }
    if (wolfxTsunami.result?.state === "expired") {
      // 失効: Wolfxは正常で、最後の発表の有効期限が切れている。「津波なし」とは書かない。
      const last = wolfxTsunami.result.lastReport;
      const m = /^\d{4}\/(\d{2})\/(\d{2}) (\d{2}:\d{2})/.exec(last?.time ?? "");
      const when = m ? `${Number(m[1])}/${Number(m[2])} ${m[3]}の` : "";
      return {
        uncertain: false,
        expired: true,
        text: `Wolfxの津波情報は失効しています(最後の発表: ${when}${last?.title ?? "津波情報"}の有効期限が切れています)。新しい発表があれば自動で更新されます。`,
      };
    }
    if (wolfxTsunami.result?.state === "untrusted") {
      return { uncertain: true, text: "Wolfxの津波情報の現在の状態を確認できないため、P2P地震情報の情報を表示しています。" };
    }
    if (!wolfxTsunami.result && wolfxTsunami.status === "error") {
      return { uncertain: true, text: "Wolfxの津波情報を取得できないため、P2P地震情報の情報を表示しています。" };
    }
    return null;
  })();
  const effectiveTsunamis = testTsunami ? [testTsunami, ...tsunamisBySource] : tsunamisBySource;

  /* ─────────────────────────────────────────────────────
     津波警報テスト配信: 予報区を「地図上の海岸線タップ」で選ぶモード(複数選択・
     予報区ごとに異なるグレードの割り当てが可能)。
     予報区名を手入力する代わりに、地図に表示される津波予報区の海岸線を
     直接タップして選べるようにする。ピックモード中は「今どのグレードで塗るか」を
     activePickGradeで管理し(バナーのパレットで切り替え)、タップした瞬間の
     activePickGradeがその予報区に割り当てられる。
       ・未選択の予報区をタップ → activePickGradeで新規追加
       ・すでにactivePickGradeと同じグレードで選択済みの予報区をタップ → 選択解除
       ・すでに別のグレードで選択済みの予報区をタップ → activePickGradeに塗り替え
     ON中はBottomDock側がフローティングを低くたたんで地図を見せ(BottomDockの
     useEffectでtsunamiAreaPickActiveを監視)、MapCanvas側は全予報区の海岸線を薄く
     表示してタップを受け付け、選択済みの予報区は各自のグレードに応じた実際の
     津波警報と同じ配色で強調表示する(MapCanvas参照。buildTsunamiAreaColorExprを
     そのまま再利用)。
     1回のタップごとに閉じるのではなく、「完了」で確定・「キャンセル」でピック開始時点の
     選択に戻す、という明示的な操作でモードを終える。
     ───────────────────────────────────────────────────── */
  const [tsunamiAreaPickActive, setTsunamiAreaPickActive] = useState(false);
  const [pickedTsunamiAreas, setPickedTsunamiAreas] = useState([]); // [{ name, grade }]
  const [activePickGrade, setActivePickGrade] = useState("Warning"); // 今タップしたら何グレードで塗るか
  const pickedTsunamiAreasSnapshotRef = useRef([]); // キャンセル時に戻す先

  function startTsunamiAreaPick() {
    pickedTsunamiAreasSnapshotRef.current = pickedTsunamiAreas;
    pickedTsunamiHeightsSnapshotRef.current = pickedTsunamiHeights;
    setTsunamiAreaPickActive(true);
  }
  function finishTsunamiAreaPick() {
    setTsunamiAreaPickActive(false);
  }
  function cancelTsunamiAreaPick() {
    setPickedTsunamiAreas(pickedTsunamiAreasSnapshotRef.current);
    setPickedTsunamiHeights(pickedTsunamiHeightsSnapshotRef.current);
    setTsunamiAreaPickActive(false);
  }
  function handlePickTsunamiArea(name) {
    setPickedTsunamiAreas(prev => {
      const idx = prev.findIndex(a => a.name === name);
      if (idx === -1) return [...prev, { name, grade: activePickGrade }]; // 新規選択
      if (prev[idx].grade === activePickGrade) return prev.filter(a => a.name !== name); // 同じグレードの再タップ→解除
      const next = [...prev]; // 別グレードでの再タップ→塗り替え
      next[idx] = { name, grade: activePickGrade };
      return next;
    });
  }
  // テスト配信パネル側の一覧チップの×ボタンから、地図タップ(ピックモード)を
  // 経由せずに直接1件だけ選択解除する。
  function removeTsunamiAreaPick(name) {
    setPickedTsunamiAreas(prev => prev.filter(a => a.name !== name));
  }
  // パネルの一覧チップから、地図に戻らず直接そのグレードを変更する
  // (TEST_TSUNAMI_GRADE_OPTIONSの並び順で次のグレードへ巡回)。
  function cycleTsunamiAreaGrade(name) {
    const order = TEST_TSUNAMI_GRADE_OPTIONS.map(o => o.value);
    setPickedTsunamiAreas(prev => prev.map(a => {
      if (a.name !== name) return a;
      const next = order[(order.indexOf(a.grade) + 1) % order.length];
      return { ...a, grade: next };
    }));
  }

  /* ─────────────────────────────────────────────────────
     津波警報テスト配信: 観測点(潮位計)の「観測された津波の高さ」もテストできるように、
     実在の観測点をタップして高さ(m)を手入力できるようにする。予報区ピックと同じ
     ピックモード・同じ地図タップ操作を共有し(handleSelectTideStationOnMap内で分岐)、
     海岸線をタップすれば予報区、観測点の丸をタップすれば高さ入力、という使い分けに
     なる。ここで設定した値は、実際の潮位データから計算する値の代わりに使われる
     (App側のtsunamiHeightByStation参照)。
     ───────────────────────────────────────────────────── */
  const [pickedTsunamiHeights, setPickedTsunamiHeights] = useState([]); // [{ code, name, heightM }]
  const pickedTsunamiHeightsSnapshotRef = useRef([]); // キャンセル時に戻す先

  const TSUNAMI_HEIGHT_PICK_DEFAULT_M = 1.0;
  function addTsunamiHeightPick(code) {
    if (!code || pickedTsunamiHeights.some(h => h.code === code)) return;
    const st = candidateHeightStations.find(s => s.code === code);
    if (!st) return;
    setPickedTsunamiHeights(prev => [...prev, { code: st.code, name: st.name, heightM: TSUNAMI_HEIGHT_PICK_DEFAULT_M }]);
  }
  function changeTsunamiHeightPick(code, heightM) {
    setPickedTsunamiHeights(prev => prev.map(h => (h.code === code ? { ...h, heightM } : h)));
  }
  function removeTsunamiHeightPick(code) {
    setPickedTsunamiHeights(prev => prev.filter(h => h.code !== code));
  }

  // 津波タブ「過去」モード用。直近一覧(tsunamis)とは別に、/history APIを
  // offsetで遡りながら追加取得した過去の津波情報を保持する(地震タブの
  // searchQuakeと同じ理由でWebSocketの新着・件数上限の影響を受けないようにする)。
  const [tsunamiHistory, setTsunamiHistory] = useState({
    items: [], offset: 0, status: "idle", hasMore: true, debug: "",
  }); // status: idle | loading | ready | error

  async function loadMoreTsunamiHistory() {
    if (tsunamiHistory.status === "loading" || !tsunamiHistory.hasMore) return;
    setTsunamiHistory(prev => ({ ...prev, status: "loading" }));
    const debugParts = [];
    try {
      // 過去の津波の取得元はP2P地震情報に固定(現在発表中の津波はWolfx)。
      // 初回は、P2P地震情報の津波予報専用API(/v2/jma/tsunami)の先頭2ページ(offset 0, 100)を取得する。
      if (tsunamiHistory.offset === 0 && tsunamiHistory.items.length === 0) {
        const [p2pPage1, p2pPage2] = await Promise.all([
          fetchTsunamiHistoryPage(0, TSUNAMI_HISTORY_PAGE_SIZE)
            .then(r => { debugParts.push(`P2P#1:${r.length}件`); return r; })
            .catch(err => { console.error("P2P地震情報 過去の津波情報の取得に失敗:", err); debugParts.push(`P2P#1:失敗(${err.message})`); return []; }),
          fetchTsunamiHistoryPage(TSUNAMI_HISTORY_PAGE_SIZE, TSUNAMI_HISTORY_PAGE_SIZE)
            .then(r => { debugParts.push(`P2P#2:${r.length}件`); return r; })
            .catch(err => { console.error("P2P地震情報 過去の津波情報の取得に失敗:", err); debugParts.push(`P2P#2:失敗(${err.message})`); return []; }),
        ]);
        const p2pItems = [...p2pPage1, ...p2pPage2];
        setTsunamiHistory({
          items: dedupeTsunamiList(p2pItems), // 取得元がP2P1つだけなので、同じidの重複だけ除く
          offset: TSUNAMI_HISTORY_PAGE_SIZE * 2,
          status: "ready",
          hasMore: p2pPage2.length >= TSUNAMI_HISTORY_PAGE_SIZE,
          debug: debugParts.join(" / "),
        });
        return;
      }

      // 2回目以降の「もっと見る」は、P2P地震情報側のoffsetをさらに進めて補う。
      const page = await fetchTsunamiHistoryPage(tsunamiHistory.offset, TSUNAMI_HISTORY_PAGE_SIZE);
      setTsunamiHistory(prev => ({
        items: dedupeTsunamiList([...prev.items, ...page]),
        offset: prev.offset + TSUNAMI_HISTORY_PAGE_SIZE,
        status: "ready",
        hasMore: page.length >= TSUNAMI_HISTORY_PAGE_SIZE,
        debug: `P2P追加:${page.length}件`,
      }));
    } catch (err) {
      console.error("過去の津波情報の取得に失敗:", err);
      setTsunamiHistory(prev => ({ ...prev, status: "error", debug: err.message || String(err) }));
    }
  }

  /* ─────────────────────────────────────────────────────
     潮位計(津波タブ「潮位計」モード)
     ・tsunamiViewModeはBottomDock内のローカルstateなので、地図にピンを出すか
       どうかの判断のためだけに、ここへも同じ値を通知してもらう
       (causingQuakeCardと同じ「report up」パターン)。
     ・観測点一覧(tideStations)は初めて潮位計モードを開いた時に1回だけ取得し、
       以降はキャッシュを使い回す。
     ・観測値(tideObsByStation)は地点コードごとにキャッシュし、選び直しても
       同じ日ならAPIを叩き直さない。
     ───────────────────────────────────────────────────── */
  const [tsunamiViewModeTop, setTsunamiViewModeTop] = useState("recent");
  const showTideGaugeLayer = !eewDetailOpen && activeNav === "tsunami" && tsunamiViewModeTop === "tidegauge";
  // 現在進行形で有効な(解除されていない)津波情報があるかどうか。潮位観測点
  // マスタの取得トリガー・自動表示の判定の両方で使う軽量な判定。
  const hasActiveTsunami = effectiveTsunamis.some(t => !t.cancelled);

  const [tideStations, setTideStations] = useState(EMPTY_EQDB_LIST);
  const [tideStationsStatus, setTideStationsStatus] = useState("idle"); // idle | loading | ready | error
  useEffect(() => {
    // 潮位計モードを開いた時・有効な津波情報がある間に加えて、津波警報テスト配信の
    // 予報区ピックモード中も取得しておく(テスト用の観測点タップ選択で実在の
    // 観測点一覧が必要なため)。
    if ((!showTideGaugeLayer && !hasActiveTsunami && !tsunamiAreaPickActive) || tideStationsStatus !== "idle") return;
    setTideStationsStatus("loading");
    fetchTideStations()
      .then(list => { setTideStations(list); setTideStationsStatus("ready"); })
      .catch(err => { console.error("潮位観測点一覧の取得に失敗:", err); setTideStationsStatus("error"); });
  }, [showTideGaugeLayer, hasActiveTsunami, tsunamiAreaPickActive, tideStationsStatus]);

  const [selectedTideStationCode, setSelectedTideStationCode] = useState(null);
  // 津波タブそのものを離れたら選択を解除する(戻ってきた時に地図のピンと表示が
  // ズレないように)。以前はtidegaugeモードを離れたタイミングで解除していたが、
  // 地図タップでの観測点選択が「潮位計」モードへ切り替えずその場(直近一覧など)で
  // 完結するようになったため、tidegaugeモードの出入りとは切り離す必要がある。
  useEffect(() => {
    if (activeNav !== "tsunami") setSelectedTideStationCode(null);
  }, [activeNav]);

  // 形: { [stationCode]: { date: "YYYYMMDD", days, status: "loading"|"ready"|"error", data } }
  const [tideObsByStation, setTideObsByStation] = useState({});
  // forceがtrueの時は、すでに読み込み済み(status: "ready")でも取得し直す。
  // 津波の観測値表示(観測点詳細)は1回読めば十分だが、地図上の「観測された津波の
  // 高さ」バーは警報等が続く間ずっと最新の最大波を追いたいので、そちらの定期更新
  // からはforce=trueで呼ぶ。
  async function loadTideObs(stationCode, force = false) {
    const dateStr = toTideDateStr(new Date());
    const cur = tideObsByStation[stationCode];
    if (cur && cur.status === "loading") return; // 進行中なら常にスキップ(forceでも二重発火は防ぐ)

    // 現在有効な津波警報・注意報・予報の対象予報区に属する観測点は、最大波の
    // 判定に必要な期間を確実にカバーするため、その現象の第１報の日付〜当日までを
    // 取得する。ただし第１報が当日発表の場合でも、前日分との比較(潮汐の推算誤差
    // チェック等)のため最低2日分(前日+当日)は必ず取得する。
    const isWarnedStation = activeTsunami != null &&
      tideStationsWithGrade.some(st => st.code === stationCode && st.activeGrade);
    // 取得日数には上限を設ける(MAX_TIDE_FETCH_DAYS)。発表が何年も前のサンプルや、時刻が古い津波情報で
    // 「第１報〜今日」を全部取りに行くと、数千日分×観測点数のリクエストになり、アプリが固まるため。
    const MAX_TIDE_FETCH_DAYS = 5;
    const days = isWarnedStation && activeTsunamiEpisodeStartTime
      ? Math.min(MAX_TIDE_FETCH_DAYS, Math.max(2, daysBetweenDates(activeTsunamiEpisodeStartTime, new Date())))
      : 2;

    // 通常時は読み込み済みならスキップ。ただし、以前は非発令(2日分)で読み込んだ
    // 観測点が新たに発令対象になり、必要な日数が増えた場合は、forceでなくても
    // 取得し直す(そうしないと第１報以降の古いデータが欠けたままになるため)。
    if (!force && cur && cur.date === dateStr && cur.status === "ready" && (cur.days || 2) >= days) return;

    setTideObsByStation(prev => ({ ...prev, [stationCode]: { date: dateStr, days, status: "loading", data: null } }));
    try {
      const data = await fetchTideObsRange(stationCode, days);
      setTideObsByStation(prev => ({ ...prev, [stationCode]: { date: dateStr, days, status: "ready", data } }));
    } catch (err) {
      console.error("潮位観測値の取得に失敗:", err);
      setTideObsByStation(prev => ({ ...prev, [stationCode]: { date: dateStr, days, status: "error", data: null } }));
    }
  }

  // 観測点マスタ(緯度経度付き)。points[]との突き合わせに使う。
  const [stations, setStations] = useState(null);

  // 細分区域.json(EEWの地域塗り分けで使っているものと同じデータ)。
  // 震度速報(ScalePrompt)のisArea:trueな点は観測点マスタでは解決できず、
  // 地域名→区域コードのこちらの変換が必要なため、resolveStationPointsに渡す。
  // loadGeoData()はモジュール内でPromiseをキャッシュしているため、地図側で
  // 既に読み込み済みであれば実質即座に解決する。
  const [areasGeoJSON, setAreasGeoJSON] = useState(null);

  // リプレイ時刻での地震タブの並び(「その時刻にMeteoQuakeが動いていたら」の再現)。
  // 設定がONで、リプレイ(震度ファイル)を読み込んでいる間だけ、実際の一覧の代わりに使う。
  // 元データは、リプレイ開始の7日前〜終了の地震(P2P地震情報、無ければeqdb)。
  // リプレイ時間内に発生した地震は、震度速報→震源情報→詳細の順に擬似的な段階を踏んで出す。
  const replayQuakesActive = replayPlayer.loaded && replayPlayer.hasBin && replayPastQuakesEnabled;
  const replayRangeMs = useMemo(() => {
    if (!replayPlayer.loaded || replayPlayer.frames.length === 0) return null;
    const first = replayPlayer.frames[0]?.dataTime?.getTime();
    const last = replayPlayer.frames[replayPlayer.frames.length - 1]?.dataTime?.getTime();
    return first != null && last != null ? { startMs: first, endMs: last } : null;
  }, [replayPlayer.loaded, replayPlayer.frames]);
  const replayQuakeSource = useReplayQuakes({
    enabled: replayQuakesActive && replayRangeMs != null,
    startMs: replayRangeMs?.startMs ?? null,
    endMs: replayRangeMs?.endMs ?? null,
    stations,
    areasGeoJSON,
  });
  const replayQuakeNowMs = replayPlayer.loaded
    ? (replayPlayer.clockMs ?? replayPlayer.frames[replayPlayer.currentIndex]?.dataTime?.getTime() ?? null)
    : null;
  const replayQuakeListRef = useRef([]);
  const replayQuakeList = (() => {
    if (!replayQuakesActive || !replayRangeMs || replayQuakeNowMs == null) return null;
    const next = replayQuakesAt(replayQuakeSource.cards, replayQuakeNowMs, replayRangeMs);
    // 再生時計は頻繁に進むが、一覧の中身(idと段階)が同じなら、前回の配列をそのまま使い、無駄な再描画を避ける。
    if (replayQuakeSignature(next) === replayQuakeSignature(replayQuakeListRef.current)) return replayQuakeListRef.current;
    replayQuakeListRef.current = next;
    return next;
  })();
  // 長周期地震動階級(Wolfx)を、地震カードに重ねる。リプレイ中は、再生時刻より後に出た観測情報は出さない。
  // 長周期の表示と、地震情報のWolfx取得は同じ通信(jma_earthquake_detail)から作る。
  // 気象庁 震度データベース検索から開いた過去の地震(一覧には入らない)
  const [searchQuake, setSearchQuake] = useState(null);
  const wolfxDetail = useWolfxDetail(longPeriodEnabled || quakeSource === "wolfx");
  // Wolfxの直近100件に無い過去の地震は、気象庁の「長周期地震動に関する観測情報(過去の地震)」から補う。
  // Wolfxの取得が終わってから(Wolfxにある地震は取りに行かない)。取得元がP2PでもWolfxでも同じ。
  const wolfxMinuteKeys = useMemo(
    () => new Set([...wolfxDetail.longPeriod.keys()].map(eventIdMinuteKey).filter(Boolean)),
    [wolfxDetail.longPeriod],
  );
  const jmaLpCards = useMemo(
    () => searchQuake ? [...(replayQuakeList ?? quakes), searchQuake] : (replayQuakeList ?? quakes),
    [replayQuakeList, quakes, searchQuake],
  );
  const jmaLongPeriod = useJmaLongPeriod(
    jmaLpCards,
    longPeriodEnabled && (wolfxDetail.status === "ready" || wolfxDetail.status === "error"),
    wolfxMinuteKeys,
  );
  const longPeriodEvents = useMemo(() => {
    if (!longPeriodEnabled) return EMPTY_LONG_PERIOD;
    if (jmaLongPeriod.size === 0) return wolfxDetail.longPeriod;
    const m = new Map(jmaLongPeriod);
    for (const [k, v] of wolfxDetail.longPeriod) m.set(k, v);
    return m;
  }, [longPeriodEnabled, wolfxDetail.longPeriod, jmaLongPeriod]);
  const longPeriodCtxValue = useMemo(() => ({
    enabled: longPeriodEnabled,
    ready: wolfxDetail.status === "ready" || wolfxDetail.status === "error",
    events: longPeriodEvents,
    wolfxMinuteKeys,
  }), [longPeriodEnabled, wolfxDetail.status, longPeriodEvents, wolfxMinuteKeys]);
  const baseQuakes = useMemo(
    () => attachLongPeriod(replayQuakeList ?? quakes, longPeriodEvents, replayQuakeList ? replayQuakeNowMs : null),
    [replayQuakeList, quakes, longPeriodEvents, replayQuakeNowMs],
  );

  // テスト配信中は、実際の一覧の先頭にテストデータを合成する。地震タブに関するApp側の判定
  // (一覧・選択中の地震・地図表示)は、以降すべてこちらを使う。
  // テスト地震は発生日時を自由に変えられるため、テスト配信中だけ発生日時の新しい順に並べ直して
  // 実データと混ぜる(Array.sortは安定ソートなので、同時刻の実データ同士の順序は変わらない)。
  const effectiveQuakes = testQuakes.length > 0 || simInfoCards.length > 0
    ? [...testQuakes.map(g => g.card), ...simInfoCards, ...baseQuakes].sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0))
    : baseQuakes;
  useEffect(() => {
    // サブウィンドウでは細分区域(約8MB)を先読みしない。EEW・地震選択時に
    // 必要になった時点で読み込む(loadGeoDataのオンデマンド経路)。
    if (SUB_WINDOW) return;
    let cancelled = false;
    // 細分区域(約8MB)の先読みは起動のクリティカルパスから外し、アイドル時間に行う
    // (要件R1)。観測点の区域解決はこのデータが届いてから自動でやり直される。
    const cancel = scheduleWhenIdle(() => {
      loadGeoData()
        .then(({ areas }) => { if (!cancelled) setAreasGeoJSON(areas); })
        .catch(err => console.error("細分区域データの取得に失敗:", err));
    });
    return () => { cancelled = true; cancel(); };
  }, []);

  // 気象庁 震度データベース(eqdb)検索で開いた地震。直近一覧(quakes)には混ぜず、
  // ここだけで別管理する(P2P地震情報のWebSocket更新・件数上限に巻き込まれないようにするため)。

  // 震央分布(地図上の丸)。今どの一覧(P2P一覧/近傍地震検索/データベース検索)を
  // 表示中かに応じて、BottomDock側で計算した点の配列をそのまま受け取る。
  const [epicenterPoints, setEpicenterPoints] = useState([]);
  // 震央分布の丸が、まだ全件分バックグラウンド解決しきっていない間true。
  // 地図側でローディング表示を出すために使う。
  const [epicenterLoading, setEpicenterLoading] = useState(false);

  // 震央分布の丸をタップして選択するたびに1増える信号。BottomDock側では
  // この値が変わるたびに、フローティングの高さを「中」に揃える
  // (一覧内から選んだ時のhandleSelectQuakeForScrollと同じ挙動にするため)。
  const [mapSelectSignal, setMapSelectSignal] = useState(0);

  // 震央分布の丸がタップされた時の選択処理。
  // ・P2P地震一覧由来の点(id=通常の地震ID)は、そのままselectedQuakeIdにする。
  // ・近傍地震検索・データベース検索由来の点(id="eqdb_"始まり)は、
  //   プリフェッチ済みのeqdb詳細(_eqdbDetail)を使って即座に検索結果と同じ形の
  //   quakeカードを組み立て、searchQuakeにセットしてから選択する
  //   (座標を取得済みということは詳細も取得済みなので、再取得は不要)。
  function handleSelectEpicenterPoint(id) {
    if (typeof id === "string" && id.startsWith("geppo_")) {
      // 地震月報ナビの震央分布の点。一覧の時点では詳細を持たないため、
      // タップ時に震度詳細を取得してカードを組み立てる。
      const point = epicenterPoints.find(p => p.id === id);
      if (!point || !point._geppoListItem) return;
      Promise.all([fetchGeppoIntensityCached(point._geppoListItem.id), loadGeoData()])
        .then(([intensity, geo]) => {
          if (!intensity) return;
          const card = buildGeppoQuakeCard(intensity, point._geppoListItem, {
            stations,
            areasGeoJSON: geo?.areas,
            resolvePrefCity: resolvePrefCityForEqdbPoint,
            findAreaCode: findAreaCodeByStationName,
          });
          setSearchQuake(card);
          selectQuake(card.id);
          setMapSelectSignal(n => n + 1);
        })
        .catch(err => console.error("地震月報ナビの震度詳細の取得に失敗しました:", err));
      return;
    }
    if (typeof id === "string" && id.startsWith("eqdb_")) {
      const point = epicenterPoints.find(p => p.id === id);
      if (!point || !point._eqdbDetail) return;
      loadGeoData().then(geo => {
        const card = buildEqdbQuakeCard(point._eqdbDetail, point._eqdbListItem, stations, geo?.areas);
        setSearchQuake(card);
        selectQuake(card.id);
        setMapSelectSignal(n => n + 1);
      });
      return;
    }
    selectQuake(id);
    setMapSelectSignal(n => n + 1);
  }

  const toggleLayer = id => {
    // 「推計震度分布」レイヤーだけは、layers配列ではなく設定と共有のestIntensityEnabled側で管理する
    if (id === "estIntensity") {
      handleChangeEstIntensityEnabled(!estIntensityEnabled);
      return;
    }
    setLayers(prev => prev.map(l => l.id === id ? { ...l, on: !l.on } : l));
  };

  // レイヤーパネルに渡す一覧。「推計震度分布」の見た目上のon/offは、layers配列の
  // 初期値ではなく、常にestIntensityEnabled(設定と共有・永続化されている値)を反映させる。
  const layersForPanel = useMemo(
    () => layers.map(l => l.id === "estIntensity" ? { ...l, on: estIntensityEnabled } : l),
    [layers, estIntensityEnabled]
  );

  // 地域データ(細分区域・都道府県)は、テスト波形の海域判定と連動シミュレーションで使う。
  // 起動直後ではなくアイドル時間に先読みする(要件R1)。使う側はデータが無い間も
  // 動作できる作り(海域判定は都道府県データが無ければ陸扱い等)になっている。
  useEffect(() => {
    // サブウィンドウでは連動シミュレーションをメインから共有するため先読みしない
    if (SUB_WINDOW) return;
    const cancel = scheduleWhenIdle(() => {
      const geo = simGeoRef.current;
      if (geo.areas || geo.loading) return;
      geo.loading = true;
      loadGeoData()
        .then(g => { geo.areas = g.areas; geo.prefectures = g.prefectures; })
        .catch(err => { geo.loading = false; console.warn("地域データの先読みに失敗しました(使う時に再度読み込みます):", err); });
      loadEpicenterNamesData().then(g => { geo.epicenters = g; }).catch(() => {});
    });
    return cancel;
  }, []);

  // 観測点マスタは全地震で共通なので、起動時に一度だけ取得する
  useEffect(() => {
    let cancelled = false;
    loadStations()
      .then(list => { if (!cancelled) setStations(list); })
      .catch(err => console.error("観測点マスタの取得に失敗:", err));
    return () => { cancelled = true; };
  }, []);

  // JMA2001走時表(震源推定とP波/S波の予報円)も起動時に一度だけ取得する。
  // ファイルが無い(scripts/build-jma-travel-time.mjsを実行していない)場合は
  // 404になるが、epicenterEstimation.ts側も予報円も自動的に従来の定速モデルに
  // フォールバックするため、エラーはログに出すだけで動作は継続する。
  // サブウィンドウでも読む: 検知・推定はメインから共有するが、予報円の半径は
  // 各ウィンドウのMapCanvasが走時表を逆引きして描くため(表は約378KB)。
  useEffect(() => {
    let cancelled = false;
    loadJmaTravelTimeTable()
      .then(json => { if (!cancelled) setJmaTravelTimeTable(tableFromJSON(json)); })
      .catch(err => console.warn("JMA2001走時表を取得できませんでした(定速モデルにフォールバックします):", err));
    return () => { cancelled = true; };
  }, []);

  /* ─────────────────────────────────────────────────────
     気象タブ(MeteoQuakeから統合)。雨雲レーダー・降水量・天気分布・台風・現在地の
     状態。BottomDock側のメニューで切り替えた内容が、ここへ伝わって地図に反映される。
     ───────────────────────────────────────────────────── */
  // 気象タブ「地点」モードでGPS取得できている間だけBottomDock側から伝わってくる、
  // 現在地の緯度経度(地図の青丸表示用)。それ以外は常にnull。
  const [currentLocationPoint, setCurrentLocationPoint] = useState(null);
  // 雨雲レーダーがON中の現在の時刻コマ({basetime, validtime})。BottomDock側から
  // 伝わってくる。OFFの間・未読込の間はnull。
  const [nowcastFrame, setNowcastFrame] = useState(null);
  // 前後の先読み対象コマ(コマ切り替え時に一瞬レーダーが消えないよう、地図側で
  // バックグラウンドにタイルを読み込んでおくために使う)。
  const [nowcastPreloadFrames, setNowcastPreloadFrames] = useState([]);
  // 実況+予測の全validtime一覧(5分おきに更新される)。地図側のキャッシュのうち、
  // もうどのコマにも該当しなくなった(=特に予測コマは更新のたびにほぼ丸ごと
  // 入れ替わる)ものを掃除するために使う。
  const [nowcastKnownValidtimes, setNowcastKnownValidtimes] = useState([]);
  // BottomDock側のonNowcastChangeは{frame, preloadFrames, knownValidtimes} | nullを渡してくる。
  // 3つのstateへ振り分ける。
  const handleNowcastChange = useCallback((payload) => {
    setNowcastFrame(payload ? payload.frame : null);
    setNowcastPreloadFrames(payload ? payload.preloadFrames : []);
    setNowcastKnownValidtimes(payload ? payload.knownValidtimes : []);
  }, []);
  // 1/3/24時間降水量がON中の現在のモード・時刻コマ。BottomDock側から伝わってくる。
  // 雨雲レーダーとは排他なので、オンになるのはどちらか一方だけ。
  const [precipMode, setPrecipMode] = useState(null);
  const [precipFrame, setPrecipFrame] = useState(null);
  // 現在のモードの全validtime一覧(5分おきの一覧更新で変わる)。地図側のキャッシュの
  // うち、もうどのコマにも該当しなくなったレイヤーの掃除に使う(雨雲レーダーの
  // nowcastKnownValidtimesと同じ考え方)。
  const [precipKnownValidtimes, setPrecipKnownValidtimes] = useState([]);
  const handlePrecipChange = useCallback((payload) => {
    setPrecipMode(payload ? payload.mode : null);
    setPrecipFrame(payload ? payload.frame : null);
    setPrecipKnownValidtimes(payload ? payload.knownValidtimes : []);
  }, []);
  // 天気分布予報がON中の現在のモード・時刻コマ。BottomDock側から伝わってくる。
  // 雨雲レーダー・降水量とは排他なので、オンになるのはどれか1つだけ。
  const [wdistMode, setWdistMode] = useState(null);
  const [wdistFrame, setWdistFrame] = useState(null);
  const [wdistKnownValidtimes, setWdistKnownValidtimes] = useState([]);
  const handleWdistChange = useCallback((payload) => {
    setWdistMode(payload ? payload.mode : null);
    setWdistFrame(payload ? payload.frame : null);
    setWdistKnownValidtimes(payload ? payload.knownValidtimes : []);
  }, []);
  // アメダス観測値がON中の状態({elementId, geojson, timeMs, latestMs, data, table})。
  // BottomDock側から伝わってくる。OFFの間(または気象タブ以外)はnull。
  const [amedas, setAmedas] = useState(null);
  const [selectedAmedasCode, setSelectedAmedasCode] = useState(null);
  const handleAmedasChange = useCallback((payload) => setAmedas(payload), []);
  const handleSelectAmedasStation = useCallback((code) => setSelectedAmedasCode(code), []);
  const selectedAmedasStation = useMemo(() => (
    amedas?.elementId && selectedAmedasCode && amedas.table?.[selectedAmedasCode]
      ? {
          station: amedas.table[selectedAmedasCode],
          entry: amedas.data?.[selectedAmedasCode] ?? null,
          timeMs: amedas.timeMs,
          latestMs: amedas.latestMs,
        }
      : null
  ), [amedas, selectedAmedasCode]);
  const handleClearAmedasStation = useCallback(() => setSelectedAmedasCode(null), []);
  useEffect(() => {
    if (!amedas || !amedas.elementId) setSelectedAmedasCode(null);
  }, [amedas]);
  // 台風情報がON中の現在のgeojson。BottomDock側から伝わってくる。OFFの間はnull。
  const [typhoonGeojson, setTyphoonGeojson] = useState(null);
  const handleTyphoonChange = useCallback((geojson) => {
    setTyphoonGeojson(geojson);
  }, []);

  // 台風の中心点/予報円をタップした時のproperties。BottomDock側のTyphoonDetailCardで
  // 表示する(時刻チップ=予報円タップ、台風一覧タップの両方でここに入る)。
  const [selectedTyphoonInfo, setSelectedTyphoonInfo] = useState(null);
  const handleSelectTyphoonCenter = useCallback((properties) => {
    setSelectedTyphoonInfo(properties || null);
  }, []);
  // 台風詳細の選択解除。「戻る」ボタン、およびフローティングを閉じた時にBottomDock側
  // から呼ばれる。
  const handleClearSelectedTyphoon = useCallback(() => {
    setSelectedTyphoonInfo(null);
  }, []);
  // 台風一覧の項目をタップした時、地図をその台風の強風域(無ければ暴風域、それも
  // 無ければ中心のみ)が画面に収まるズーム倍率でflyToするためのリクエスト。
  // {lon, lat, areaRadiusKm, areaLon, areaLat, nonce} | null。nonceは同じ地点を
  // 連続でタップしても毎回flyToが起きるようにするための単純カウンタ。
  const [typhoonFlyToRequest, setTyphoonFlyToRequest] = useState(null);
  const handleSelectTyphoon = useCallback((typhoon) => {
    if (!typhoon) return;
    setSelectedTyphoonInfo(typhoon);
    if (typhoon.lon != null && typhoon.lat != null) {
      setTyphoonFlyToRequest({
        lon: typhoon.lon, lat: typhoon.lat,
        areaRadiusKm: typhoon.areaRadiusKm ?? null,
        areaLon: typhoon.areaLon ?? typhoon.lon,
        areaLat: typhoon.areaLat ?? typhoon.lat,
        nonce: Date.now(),
      });
    }
  }, []);

  /* ── 警報タブ(MeteoQuakeから統合): 警報・注意報、キキクル、河川水位 ── */
  // 警報タブ: 気象警報・注意報。regioncode → {level, kinds} のマップ。
  // 警報タブを開いている間だけ10分おきにポーリングする(EEW等の常時監視系と違い、
  // 警報・注意報は数分単位で急変するものではないため)。
  const [warningLevelMap, setWarningLevelMap] = useState({});
  // 直近の取得時刻。タブを行ったり来たりするたびに毎回APIを叩き直さないよう、
  // 直近1分以内に取得済みなら再取得をスキップする(定期ポーリングのタイマーは
  // forceで無視する)。
  const warningLevelMapFetchedAtRef = useRef(0);
  useEffect(() => {
    if (activeNav !== "alert") return;
    let cancelled = false;
    const refresh = (force = false) => {
      if (!force && Date.now() - warningLevelMapFetchedAtRef.current < 60 * 1000) return;
      fetchWarningLevelMap_combined()
        .then((map) => {
          if (cancelled) return;
          warningLevelMapFetchedAtRef.current = Date.now();
          setWarningLevelMap(map);
        })
        .catch((err) => console.error("警報・注意報データの取得に失敗しました:", err));
    };
    refresh();
    const intervalId = setInterval(() => refresh(true), 10 * 60 * 1000);
    return () => { cancelled = true; clearInterval(intervalId); };
  }, [activeNav]);

  // 警報タブ: 市区町村の名称インデックス(1,821件、regioncode→{name, geometry})。
  // 以前はloadWarningAreaMunicipalities()(1,821件全部のcentroidを毎回計算する
  // 重い版、五十音ピッカー専用)を流用していたが、警報タブを開いた瞬間に
  // 発表の有無に関わらず全市区町村分の座標計算が走ってしまい、体感の重さの
  // 原因になっていた。ここでは名称とジオメトリを受け渡すだけの軽量版
  // loadWarningAreaNameIndex()を使い、座標(centroid)は下のuseMemoで
  // 「実際に発表中の数件」だけ遅延計算する。
  const [warningAreaNameIndex, setWarningAreaNameIndex] = useState(null);
  const warningAreaNameIndexLoadedRef = useRef(false);
  useEffect(() => {
    if (activeNav !== "alert" || warningAreaNameIndexLoadedRef.current) return;
    warningAreaNameIndexLoadedRef.current = true;
    loadWarningAreaNameIndex()
      .then(setWarningAreaNameIndex)
      .catch((err) => {
        console.error("警報エリアの名称マスタの読み込みに失敗しました:", err);
        warningAreaNameIndexLoadedRef.current = false; // 失敗時は次回開いた時に再試行できるようにする
      });
  }, [activeNav]);
  // regioncode → {name, lat, lon} の逆引きテーブル。一覧表示・詳細カードの
  // 両方で使う。centroid計算は「現在warningLevelMapに載っている(=発表中の)
  // regioncodeだけ」に絞ることで、全1,821件分の計算を避けている。
  const warningAreaByRegioncode = useMemo(() => {
    const map = {};
    if (!warningAreaNameIndex) return map;
    // 名称は全1,821件分マップしておく(地図タップは発表の有無を問わず全国が
    // 対象になったため、発表なしのエリアでも名前だけは詳細カードで出したい)。
    // centroid計算(polygonRoughCentroid)は依然として重いので、一覧・flyToで
    // 実際に必要になる「発表中」の分だけに絞って計算する。
    for (const regioncode of Object.keys(warningAreaNameIndex)) {
      const entry = warningAreaNameIndex[regioncode];
      if (!entry) continue;
      const centroid = warningLevelMap[regioncode] ? polygonRoughCentroid(entry.geometry) : null;
      map[regioncode] = { name: entry.name, regionname: entry.regionname, lat: centroid?.lat ?? null, lon: centroid?.lon ?? null };
    }
    return map;
  }, [warningLevelMap, warningAreaNameIndex]);

  // 警報タブ: タップ/一覧選択中のエリア(regioncode) | null。
  // タブを離れたら選択解除する(津波タブの選択解除と同じ考え方)。
  const [selectedWarningArea, setSelectedWarningArea] = useState(null);
  useEffect(() => {
    if (activeNav !== "alert") setSelectedWarningArea(null);
  }, [activeNav]);
  // 一覧の項目をタップした時のflyTo先。{lon, lat, nonce} | null
  // (nonceは同じエリアを連続でタップしても再度flyToが発火するようにするため)。
  const [warningAreaFlyToRequest, setWarningAreaFlyToRequest] = useState(null);
  // 地図の塗り分けをタップした時。地図タップは警報レイヤーの全ポリゴン
  // (発表の有無を問わず日本全国)に対して判定される。以前は発表中でない
  // エリアのタップを無視していたが、warningAreaByRegioncodeが名称だけは
  // 全件分持つようになったため、発表なしのエリアもそのまま選択して
  // 詳細カード側で「発表中の警報・注意報はありません」と出す。
  function handleSelectWarningArea(regioncode) {
    setSelectedWarningArea(regioncode);
  }
  // 一覧の項目をタップした時。選択に加えて、代表座標が分かっていればflyToする。
  // useCallbackで参照を安定させ、WarningAreaListPanel(memo化済み)がBottomDockの
  // 再レンダー(ドラッグ中のアニメーション等)のたびに再レンダーされるのを防ぐ。
  const handleSelectWarningAreaFromList = useCallback((regioncode) => {
    setSelectedWarningArea(regioncode);
    const area = warningAreaByRegioncode[regioncode];
    if (area && area.lat != null && area.lon != null) {
      setWarningAreaFlyToRequest({ lon: area.lon, lat: area.lat, nonce: Date.now() });
    }
  }, [warningAreaByRegioncode]);
  // 詳細カードの「戻る」ボタン。
  function handleBackFromWarningArea() {
    setSelectedWarningArea(null);
  }

  // 警報タブのくの字メニューで選択中のキキクル(土砂/浸水)。BottomDock側から
  // {mode, frame, knownValidtimes} | null で伝わってくる(1/3/24時間降水量と
  // 全く同じ形)。MapCanvas側のriskVisible/riskMode/riskFrame/riskKnownValidtimes
  // に振り分ける。
  // 「今どの項目が選ばれているか」(alertLayerMode)は、キキクルの時刻コマの
  // 有無に関係なく常に正しく分かる必要がある(河川水位選択中は時刻コマが
  // そもそも存在しないため)。そのため、キキクルの時刻コマ通知
  // (handleAlertLayerChange)とは別経路(handleAlertModeChange)で管理する。
  const [alertLayerMode, setAlertLayerMode] = useState(null);
  const [alertLayerFrame, setAlertLayerFrame] = useState(null);
  const [alertLayerKnownValidtimes, setAlertLayerKnownValidtimes] = useState([]);
  const handleAlertModeChange = useCallback((mode) => {
    setAlertLayerMode(mode);
  }, []);
  const handleAlertLayerChange = useCallback((payload) => {
    setAlertLayerFrame(payload ? payload.frame : null);
    setAlertLayerKnownValidtimes(payload ? payload.knownValidtimes : []);
  }, []);

  // 警報タブのくの字メニューで選択中の「河川水位」。BottomDock側からGeoJSON
  // FeatureCollection | null で伝わってくる。MapCanvas側のriverVisible/
  // riverStationsに振り分ける。タップ中の観測所(詳細カード用)もここで持つ。
  const [riverStations, setRiverStations] = useState(null);
  const handleRiverLayerChange = useCallback((geojson) => {
    setRiverStations(geojson);
  }, []);
  const [selectedRiverStation, setSelectedRiverStation] = useState(null); // properties | null
  const handleSelectRiverStation = useCallback((properties) => {
    setSelectedRiverStation(properties || null);
  }, []);
  useEffect(() => {
    if (alertLayerMode !== "riverLevel") setSelectedRiverStation(null);
  }, [alertLayerMode]);

  // 地震タブで選んだ地震はリアルタイムタブに、リアルタイムタブで選んだ地震は
  // 地震タブに、それぞれ反映しない(要件)。selectedQuakeOriginが「今見ている
  // タブ」と一致する場合だけ、実際に選択中として扱う。地震タブ・リアルタイム
  // タブ以外(設定タブなど)では、従来どおりorigin区別なく常に反映する。
  const quakeTabSelectedQuakeId = selectedQuakeOrigin === "realtime" ? null : selectedQuakeId;
  const realtimeTabSelectedQuakeId = selectedQuakeOrigin === "realtime" ? selectedQuakeId : null;
  const quakeSelectionRelevantToCurrentView =
    effectiveNav === "realtime" ? realtimeTabSelectedQuakeId
    : effectiveNav === "quake" ? quakeTabSelectedQuakeId
    : selectedQuakeId;

  // 緊急地震速報の発表中に、リアルタイムタブの一覧から地震を選択した場合は、EEWの表示(P波・S波の円・
  // 予想震度の塗り分け・EEWカード・予想震度凡例)を隠し、選んだ地震の表示(震源・観測点・震度塗り分け・
  // 震度凡例・戻るボタン)に集中させる。選択を解除(戻る)すれば、発表中のEEWが元どおり表示される。
  // 以前は、EEWの表示が残る上に、新規の速報で自動的にtrueになるeewDetailOpenが、リアルタイムタブでは
  // 閉じる手段が無くtrueのまま残るため、選んだ地震自体が地図に出ず、戻るボタンも出なかった。
  // 隠れている間に、新しい速報が来た時は、選択を解除して表示する(handleIncomingEew)。
  // ここより下(地図・BottomDockへ渡す値)は、元のeffectiveEews・eewDetailOpenではなく、この値を使う。
  const { displayedEews, displayedEewDetailOpen } = computeEewVisibility({
    effectiveNav, effectiveEews, realtimeTabSelectedQuakeId, eewDetailOpen,
  });

  // 選択中の地震 + 観測点マスタが揃ったら、観測点ごとの震度に緯度経度を割り当てる。
  // 気象庁 震度データベース検索から開いた地震(searchQuake)は quakes には入っていないため、
  // そちらも見つからなかった場合のフォールバックとして探す。
  // (effectiveQuakesを使うことで、地震情報テスト配信中のダミー地震も選択・表示できる)
  // 検索から開いた過去の地震にも、長周期地震動階級(Wolfx/気象庁の過去データ)を重ねる。
  const searchQuakeWithLp = useMemo(
    () => searchQuake ? attachLongPeriod([searchQuake], longPeriodEvents)[0] : null,
    [searchQuake, longPeriodEvents],
  );
  const selectedQuake = effectiveQuakes.find(q => q.id === quakeSelectionRelevantToCurrentView)
    || (searchQuakeWithLp && searchQuakeWithLp.id === quakeSelectionRelevantToCurrentView ? searchQuakeWithLp : null);

  // 地図の表示モードの実効値。選択中の地震が変わったら通常表示に戻す。
  // 選んだモードのデータが無い地震では通常表示(各地の震度)として扱う。
  const hasLpInfo = !!selectedQuake?.longPeriodInfo && (selectedQuake.longPeriodInfo.areas || []).length > 0;
  const hasInstrumental = hasStationMetric(selectedQuake?.resolvedPoints, "instrumental");
  const hasPga = hasStationMetric(selectedQuake?.resolvedPoints, "pga");
  const effectiveMapViewMode =
    (quakeMapViewMode === "longPeriod" && hasLpInfo) ? "longPeriod"
    : (quakeMapViewMode === "instrumental" && hasInstrumental) ? "instrumental"
    : (quakeMapViewMode === "pga" && hasPga) ? "pga"
    : "intensity";
  const lpViewActive = effectiveMapViewMode === "longPeriod";
  const metricViewActive = effectiveMapViewMode === "instrumental" || effectiveMapViewMode === "pga";
  const maxInstrumental = hasInstrumental
    ? Math.max(...selectedQuake.resolvedPoints.map(pt => pt.instrumentalIntensity).filter(v => typeof v === "number" && Number.isFinite(v)))
    : null;
  useEffect(() => { setQuakeMapViewMode("intensity"); }, [selectedQuake?.id]);
  const lpViewAreas = useMemo(
    () => lpViewActive ? selectedQuake.longPeriodInfo.areas.map(a => ({ name: a.name, grade: a.lg })) : [],
    [lpViewActive, selectedQuake?.longPeriodInfo]
  );

  // 観測点データが多い地震(震度データベース検索由来ではない、通常の地震一覧からの選択)は、
  // 観測点マスタとの突き合わせ(resolveStationPoints)が重くなり、選択直後に一瞬固まって
  // 見えることがある。selectedQuakeが変わった直後にまずローディング表示を出し、
  // 次のタスクにずらして計算することで、その間に「観測点データを処理中…」を描画させる。
  const [selectedQuakePoints, setSelectedQuakePoints] = useState([]);
  const [stationPointsProcessing, setStationPointsProcessing] = useState(false);
  // 各地の震度の表で観測点名をタッチした時の、地図への視点移動+名前チップ表示の依頼
  const [stationFocusRequest, setStationFocusRequest] = useState(null);
  const handleFocusStation = useCallback((point) => setStationFocusRequest({ point, nonce: Date.now() }), []);
  useEffect(() => {
    if (!selectedQuake) {
      setSelectedQuakePoints([]);
      setStationPointsProcessing(false);
      return;
    }
    // eqdb由来の地震は、観測点の緯度経度を自前で解決済み(resolvedPoints)なのでそのまま使う。
    if (selectedQuake.resolvedPoints) {
      setSelectedQuakePoints(selectedQuake.resolvedPoints);
      setStationPointsProcessing(false);
      return;
    }
    if (!stations) {
      setSelectedQuakePoints([]);
      return;
    }
    setStationPointsProcessing(true);
    const points = selectedQuake.points;
    const timer = setTimeout(() => {
      setSelectedQuakePoints(resolveStationPoints(points, stations, areasGeoJSON));
      setStationPointsProcessing(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedQuake, stations, areasGeoJSON]);

  // サブウィンドウでは細分区域を先読みしない代わりに、地震選択時に読み込む
  useEffect(() => {
    if (!SUB_WINDOW || !selectedQuake || areasGeoJSON) return;
    let cancelled = false;
    loadGeoData()
      .then(({ areas }) => { if (!cancelled) setAreasGeoJSON(areas); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selectedQuake, areasGeoJSON]);

  // 震源(バツ印表示・ズーム用)。複数震源(eqdbのhypocenters)があればその全件、
  // 無ければ従来通り単一のlatitude/longitudeを1件だけの配列にして使う。
  // 緯度経度が無い地震(震源不明)では空配列のまま。
  const selectedHypocenters = useMemo(() => {
    if (!selectedQuake) return [];
    if (Array.isArray(selectedQuake.hypocenters) && selectedQuake.hypocenters.length > 0) {
      return selectedQuake.hypocenters;
    }
    if (selectedQuake.latitude == null || selectedQuake.longitude == null) return [];
    return [{ latitude: selectedQuake.latitude, longitude: selectedQuake.longitude }];
  }, [selectedQuake]);

  // 津波タブの「↪︎津波を引き起こした地震」で見つかった地震(BottomDock内の
  // ローカルなcausingQuakeStateから、表示中の1件だけをここに通知してもらう)。
  // 地震タブのselectedQuakeとは別に持ち、津波タブを見ている間だけ地図に
  // 震源のバツ印・観測点の震度を表示するために使う。
  const [causingQuakeCard, setCausingQuakeCard] = useState(null);
  // 津波タブを離れたら、地図に出している「引き起こした地震」の表示は必ずクリアする。
  // これをやらないと、地震タブに移った時にそちらで選択中の地震ではなく、
  // 津波タブで最後に見ていた地震の震源・観測点が残って表示されてしまう。
  useEffect(() => {
    if (activeNav !== "tsunami") setCausingQuakeCard(null);
  }, [activeNav]);
  // 市区町村単位の震度塗りの対象かどうか。旧震度階級(1996年10月より前)の地震と、テスト配信は
  // 対象外(従来どおり細分区域塗りのまま)。津波タブで表示中の「引き起こした地震」も同じ基準。
  const cityFillCard = causingQuakeCard || selectedQuake;
  const cityFillEligible = !!cityFillCard && !cityFillCard.legacyIntensityScale && !cityFillCard.isTest;
  const causingQuakeHypocenters = useMemo(() => {
    if (!causingQuakeCard) return [];
    if (Array.isArray(causingQuakeCard.hypocenters) && causingQuakeCard.hypocenters.length > 0) {
      return causingQuakeCard.hypocenters;
    }
    if (causingQuakeCard.latitude == null || causingQuakeCard.longitude == null) return [];
    return [{ latitude: causingQuakeCard.latitude, longitude: causingQuakeCard.longitude }];
  }, [causingQuakeCard]);

  // 地図上の観測点マーカーの表示/非表示。地震タブ・津波タブ(引き起こした地震表示中)の
  // 両方で共有する(パネルの外に浮かぶ丸ボタンから切り替える)。
  const [stationMarkersVisible, setStationMarkersVisible] = useState(true);
  // 地震タブで地震を開くたびに、必ず「表示」状態からスタートする。
  useEffect(() => {
    if (selectedQuakeId != null) setStationMarkersVisible(true);
  }, [selectedQuakeId]);
  // 津波タブで「引き起こした地震」が見つかった時は、逆に「非表示」状態からスタートする
  // (津波タブでは観測点よりも津波の予報区の塗り分けを見たいことが多いため)。
  useEffect(() => {
    if (causingQuakeCard != null) setStationMarkersVisible(false);
  }, [causingQuakeCard]);

  // 起動時に /history で最新一覧を1回だけ取得し、以降はWebSocketで新着分を随時追加する。
  // quakeFetchLimit(設定タブで変更可能)が変わった場合も、この効果全体をやり直して
  // 新しい件数で一覧を取得し直す。
  const [wsStatus, setWsStatus] = useState("connecting"); // connecting | open | closed
  const prevQuakeSourceRef = useRef(quakeSource);
  useEffect(() => {
    let cancelled = false;
    // 地震情報の取得元がWolfxの間は、P2P地震情報の地震一覧(/history・WebSocketの地震)は使わない。
    // (津波情報・緊急地震速報は、P2P地震情報のWebSocketをこれまでどおり使う)
    const useP2pQuakes = quakeSource !== "wolfx";
    if (prevQuakeSourceRef.current !== quakeSource) {
      // 取得元を切り替えた時は、前の取得元の一覧を引き継がない(同じ地震が別idで重複するため)。
      prevQuakeSourceRef.current = quakeSource;
      setQuakes([]);
      setQuakeStatus("loading");
    }

    (useP2pQuakes ? fetchRecentQuakes(quakeFetchLimit) : Promise.resolve(null))
      .then(list => {
        if (list == null) return;
        if (cancelled) return;
        setQuakes(prev => {
          // /historyの完了より先にWebSocketで新着が届いていた場合、
          // ここで単純に上書き(setQuakes(list))してしまうと、
          // 「WebSocketで先に届いて選択していた地震」が/historyの
          // レスポンスにまだ反映されていない(配信の遅延)ことがあり、
          // 選択中の地震ごと一覧から消えてしまうことがあった。
          // → prev(それまでの一覧、WebSocket分を含む)とlist(/history)を
          //   idで統合し、どちらか一方にしか無い分もすべて残す。
          const byId = new Map();
          for (const q of list) byId.set(q.id, q);
          for (const q of prev) if (!byId.has(q.id)) byId.set(q.id, q);
          const merged = Array.from(byId.values())
            .sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0))
            .slice(0, quakeFetchLimit);
          const result = dedupeQuakeList(merged);

          // 選択中の地震が、統合後もなお一覧に存在しない場合の後始末。
          // ただし気象庁 震度データベース検索由来(id が "eqdb_" 始まり)の地震は
          // そもそもこの一覧(P2P地震情報)には入らないため、対象外にする。
          // WebSocket受信時(下のconnectQuakeWebSocket側)と同じ理由で、
          // dedupeQuakeList側が「同じ地震のより情報量の多いレコード」を優先して
          // 別idを採用することがある(アプリを開いている間に新着地震を選択した
          // 直後、/historyの取得が完了してより詳細なレコードに差し替わる場合など)。
          // ここでも同様に、消えたレコードのidだけを見て即座に選択解除するのでは
          // なく、まず「同じ発生時刻」の後継レコードを探し、見つかれば
          // そちらに選択を引き継ぐ(見つからない場合だけ選択解除する)。これが
          // 無いと、新着地震を選んだ直後に選択が解除され、詳細画面が一覧表示に
          // 戻ってしまう(ボタンバーは出たまま、戻るボタンは出ない)不具合になる。
          // (以前はtime+placeの一致で判定していたが、震度速報→震源に関する情報の
          // 間でplaceが「震源地不明」→実際の地名に変わるため、時刻のみで判定する)
          const selId = selectedQuakeIdRef.current;
          if (selId != null && !String(selId).startsWith("eqdb_") && !result.some(q => q.id === selId)) {
            const prevSelected = prev.find(q => q.id === selId) || null;
            const successor = prevSelected
              ? result.find(q => q.time === prevSelected.time)
              : null;
            console.log("[quake-select-diag][history-merge] 選択中の地震が一覧から消失", {
              selId,
              prevSelected: prevSelected && { id: prevSelected.id, time: prevSelected.time, place: prevSelected.place },
              successor: successor ? { id: successor.id, time: successor.time, place: successor.place } : null,
              引き継ぎ結果: successor ? `成功(id=${successor.id}へ引き継ぎ)` : "失敗(選択解除)",
            });
            selectQuake(successor ? successor.id : null);
          }

          return result;
        });
        setQuakeStatus("ready");
      })
      .catch(err => {
        console.error("地震情報の取得に失敗:", err);
        if (cancelled) return;
        setQuakeStatus("error");
      });

    fetchRecentTsunamis(TSUNAMI_FETCH_LIMIT)
      .then(list => {
        if (cancelled) return;
        setTsunamis(prev => {
          // 地震情報と同じ理由(WebSocketの新着が/historyより先に届くことがある)で、
          // idで統合してどちらか一方にしか無い分も残す。
          const byId = new Map();
          for (const t of list) byId.set(t.id, t);
          for (const t of prev) if (!byId.has(t.id)) byId.set(t.id, t);
          return dedupeTsunamiList(Array.from(byId.values())).slice(0, TSUNAMI_FETCH_LIMIT);
        });
        setTsunamiStatus("ready");
      })
      .catch(err => {
        console.error("津波情報の取得に失敗:", err);
        if (cancelled) return;
        setTsunamiStatus("error");
      });

    // 緊急地震速報の起動時バックフィル。アプリを開いた時点で既にEEWが発表されて
    // いた場合、WebSocketは「接続後に届いたもの」しか拾えず、次の続報が来るまで
    // 何も表示されないという抜けが起きる。それを防ぐため、/historyを1回だけ見て、
    // 十分新しければ(EEW_HISTORY_FRESHNESS_MS以内)通常のWebSocket受信と同じ経路
    // (handleIncomingEew)に流し込む。以降の続報・取消はWebSocketで通常通り届く。
    // P2P地震情報・Wolfxの両方から同時に取りに行き、どちらが先に届いても
    // handleIncomingEew側のマージロジックがWolfx優先で正しく解決する。
    fetchLatestFreshEew()
      .then(eew => {
        if (cancelled || !eew) return;
        handleIncomingEew(eew);
      })
      .catch(err => {
        console.error("緊急地震速報の起動時取得(P2P地震情報)に失敗:", err);
        // ここで失敗しても、以降のWebSocketライブ受信には影響しない。
      });
    fetchLatestFreshEewFromWolfx()
      .then(eew => {
        if (cancelled || !eew) return;
        handleIncomingEew(eew);
      })
      .catch(err => {
        console.error("緊急地震速報の起動時取得(Wolfx)に失敗:", err);
      });

    const socket = connectQuakeWebSocket(
      (newQuake) => {
        if (cancelled || !useP2pQuakes) return;
        console.log("[quake-select-diag][ws-receive] 新着地震をWebSocketで受信", {
          id: newQuake.id, time: newQuake.time, place: newQuake.place,
          pointsCount: Array.isArray(newQuake.points) ? newQuake.points.length : 0,
          現在選択中のid: selectedQuakeIdRef.current,
        });
        setQuakes(prev => {
          // 選択中の地震(あれば)を、差し替え前に控えておく。
          // dedupeQuakeList等で「同じ地震の新しいレコード」に統合された場合、
          // 選択状態をそちらへ引き継ぐために使う。
          const prevSelected = prev.find(q => q.id === selectedQuakeIdRef.current) || null;

          // 同一idの重複配信を除外しつつ、新着を先頭に追加する。
          // 件数は/historyの初期取得と揃えて設定値(quakeFetchLimit)までに抑える。
          const deduped = prev.filter(q => q.id !== newQuake.id);
          const merged = [newQuake, ...deduped].slice(0, quakeFetchLimit);
          // 同じ地震の「震度を持つレコード」と「震源だけの空レコード」が
          // 別々に届くことがあるため、都度まとめて重複排除しておく。
          const result = dedupeQuakeList(merged);

          // 選択中だった地震が、上記の処理で一覧から消えていないか確認する。
          // 消えていて、かつ「同じ発生時刻」の後継レコードが
          // 残っている場合は、そちらに選択状態を引き継ぐ(カード表示が
          // 突然一覧表示に戻ってしまう・戻るボタンだけ残る、といった
          // ズレを防ぐため)。完全に消えた(後継も無い)場合は選択解除する。
          // (M・深さ・placeは電文の段階が進むにつれて修正・確定されることが
          // あるため、一致条件には含めず時刻のみで判定する)
          if (prevSelected && !result.some(q => q.id === prevSelected.id)) {
            const successor = result.find(q => q.time === prevSelected.time);
            console.log("[quake-select-diag][ws-receive] 選択中の地震が一覧から消失", {
              prevSelected: { id: prevSelected.id, time: prevSelected.time, place: prevSelected.place },
              newQuake: { id: newQuake.id, time: newQuake.time, place: newQuake.place },
              successor: successor ? { id: successor.id, time: successor.time, place: successor.place } : null,
              引き継ぎ結果: successor ? `成功(id=${successor.id}へ引き継ぎ)` : "失敗(選択解除)",
            });
            selectQuake(successor ? successor.id : null);
          }

          return result;
        });
        setQuakeStatus("ready");
      },
      (newTsunami) => {
        if (cancelled) return;
        setTsunamis(prev => {
          const deduped = prev.filter(t => t.id !== newTsunami.id);
          return dedupeTsunamiList([newTsunami, ...deduped]).slice(0, TSUNAMI_FETCH_LIMIT);
        });
        setTsunamiStatus("ready");
      },
      (newEew) => {
        if (cancelled) return;
        handleIncomingEew(newEew);
      },
      (status) => { if (!cancelled) setWsStatus(status); }
    );

    return () => { cancelled = true; socket.close(); };
  }, [quakeFetchLimit, quakeSource]);

  // 地震情報の取得元がWolfxの時は、Wolfxから作った地震カードを一覧にする。
  // (idは電文が増えても変わらないので、選択中の地震が途中で外れることはない)
  useEffect(() => {
    if (quakeSource !== "wolfx") return;
    if (wolfxDetail.status === "ready") {
      setQuakes(wolfxDetail.quakeCards.slice(0, quakeFetchLimit));
      setQuakeStatus("ready");
    } else if (wolfxDetail.status === "error") {
      setQuakeStatus("error");
    }
  }, [quakeSource, wolfxDetail.status, wolfxDetail.quakeCards, quakeFetchLimit]);

  // Wolfxの緊急地震速報WebSocket。P2P地震情報とは完全に別のドメイン・接続なので、
  // 専用のuseEffectで独立して繋ぐ(quakeFetchLimitの変更などで無駄に再接続
  // されないよう、依存配列は空にしている)。
  useEffect(() => {
    let cancelled = false;
    const wolfxSocket = connectWolfxEewWebSocket(
      (newEew) => {
        if (cancelled) return;
        handleIncomingEew(newEew);
      },
      () => {} // 接続状態の表示は今のところP2P側(wsStatus)のみを見せているため無視
    );
    return () => { cancelled = true; wolfxSocket.close(); };
  }, []);

  // 断層・プレート境界・観測点マーカー・推計震度分布・震央分布など、地震情報に
  // 関する地図表示は、地震タブ・設定タブを見ている間だけ出す。津波・気象・警報
  // タブを開いている間は表示をクリアする。ここで切り替えているのはMapCanvasに
  // 渡す「実効値」だけで、faultsEnabled等の設定値そのものは変えない
  // (地震タブに戻れば、元の設定のまま再び表示される)。
  // ただし津波タブで「↪︎津波を引き起こした地震」を表示している間だけは例外的に、
  // その地震の震源・観測点を地図に出す(causingQuakeCard参照)。
  // どちらのタブを見ていても、緊急地震速報の詳細画面(eewDetailOpen)を開いている
  // 間はEEW以外の表示を一切出さない(震源・観測点・断層・津波予報区の色分け等、
  // 緊急地震速報の内容に集中してもらうため)。
  // リアルタイムタブの「直近の地震一覧」から地震を選んだ場合も、地震タブと同じく
  // 震源・観測点・震度塗り分けを地図に出す(realtimeTabSelectedQuakeIdで判定する
  // ことで、地震タブ側で選んだ地震がリアルタイムタブに漏れて表示されないようにする)。
  const showQuakeMapLayers = !displayedEewDetailOpen && (
    effectiveNav === "quake"
    || activeNav === "settings"
    || (activeNav === "tsunami" && causingQuakeCard != null)
    || (effectiveNav === "realtime" && realtimeTabSelectedQuakeId != null)
  );

  // 断層・プレート境界だけは例外。showQuakeMapLayers(震源・観測点・震度塗り分け等)は
  // 緊急地震速報の表示中はすべて隠すが、断層・プレート境界は地理的な背景情報であり、
  // EEWの震源位置を見る上でもむしろ有用なため、EEW表示中でも(元のタブに関わらず)
  // 設定のON/OFF(faultsEnabled/plateBoundariesEnabled)に従って表示できるようにする。
  const showFaultPlateLayers = showQuakeMapLayers || displayedEewDetailOpen;

  // 津波予報区の色分けは、津波タブ・設定タブを見ている間に出す。
  // 実際にどの回の予報区を塗るかはtsunamiForMapDisplay(下)が決める。
  const showTsunamiMapLayers = !displayedEewDetailOpen && (activeNav === "tsunami" || activeNav === "settings");

  // MapCanvasに渡す「実質的なeewDetailOpen」。リアルタイムタブでは、FABを
  // タップして開く操作(eewDetailOpen state)を経由せず、アクティブな緊急地震
  // 速報がある間は常にフローティングへそのまま表示する(BottomDock側の
  // `active === "realtime" && hasActiveEew`と同じ考え方)。MapCanvas側の
  // 予想震度凡例(EEW_FILL_LEGEND_ORDER)もeewDetailOpenプロパティ1つだけで
  // 表示可否を判定しているため、他タブと同様にリアルタイムタブでもこの
  // タイミングで凡例が出るよう、ここでeewDetailOpen stateそのものではなく
  // 合成した値をMapCanvasへ渡す。
  const eewMapLegendVisible = displayedEewDetailOpen
    || (effectiveNav === "realtime" && displayedEews.some(e => !e.cancelled));

  // リアルタイムタブ(強震モニタ/S-net)の推計震度分布は、以前はリアルタイム
  // タブを見ている間だけ表示していたが、常時バックグラウンドで見られるように
  // 全タブ共通(設定タブ含む)で表示するよう変更した。ただし地震・津波・
  // 潮位観測点のいずれかを選択して詳細を見ている間は、その情報に集中できる
  // よう非表示にする。緊急地震速報の詳細表示中は、以前は他タブと同様に隠して
  // いたが、緊急地震速報の最大予測震度エリアと合わせて見たい場面が多いため
  // 隠さないようにした。
  // 地震の選択は、quakeSelectionRelevantToCurrentView(タブごとに反映範囲を
  // 分けたもの)で判定する。たとえば地震タブで地震を選んでいても、今
  // リアルタイムタブを見ているなら、その選択はリアルタイムタブには関係ないため
  // 推計震度分布を隠さない。
  const showRealtimeMapLayers =
    !inWeatherOrAlert
    && quakeSelectionRelevantToCurrentView == null
    && selectedTsunamiId == null
    && selectedTideStationCode == null;
  const selectedFromRecent = effectiveTsunamis.find(t => t.id === selectedTsunamiId) || null;
  const selectedFromHistory = !selectedFromRecent
    ? (tsunamiHistory.items.find(t => t.id === selectedTsunamiId) || null)
    : null;
  const selectedTsunami = selectedFromRecent || selectedFromHistory;

  // 現在進行形で有効な(解除されていない)、一番新しい津波情報。
  // effectiveTsunamisは新しい順にソート済みなので、先頭の1件だけを見る。以前は
  // find(t => !t.cancelled)としており、一番新しい報が「解除」だった場合に
  // それを読み飛ばして1つ前の(すでに解除済みの)警報を「現在進行形」として
  // 扱ってしまっていた(解除後も地図の塗り分けが古い警報のまま残り続けるバグ)。
  const newestTsunami = effectiveTsunamis[0] || null;
  const activeTsunami = newestTsunami && !newestTsunami.cancelled ? newestTsunami : null;

  // 地図に出す海岸線の色分けは「直近一覧・履歴を問わず、何か選んでいればそれを
  // 最優先」する。選んでいる間は必ずその回の予報区が出る(=他の過去の津波を
  // 開けば、現在発表中の警報ではなくその回自体が表示される)。何も選んでいない
  // (一覧を眺めているだけ)時だけ、現在進行形で有効なactiveTsunamiを自動的に
  // 見せる。
  const tsunamiForMapDisplay = selectedTsunami || activeTsunami;

  // 今見せているのが「現在進行形で有効な津波情報(activeTsunami)」そのものか
  // どうか。潮位観測点ピン・観測された津波の高さバー(下のshowActiveTsunamiTideStations
  // 参照)は、リアルタイム観測データなので、activeTsunami以外(=他の過去の津波を
  // 見ている間)には出さない。
  const isViewingActiveTsunami =
    activeTsunami != null && (!selectedTsunami || selectedTsunami.id === activeTsunami.id);

  // activeTsunamiが属する「一連の現象」の第１報(最初の発表)の時刻。
  // TsunamiTab側の「引き起こした地震」検索(handleFindCausingQuake)と同じ
  // ヒューリスティック(隣り合う発表の間隔が24時間以内なら同じ現象とみなす)を使う。
  // 潮位データの取得範囲・最大波の探索開始時刻の両方の起点として使う
  // (続報のたびにactiveTsunami.timeは新しくなってしまうため、それをそのまま
  // 使うと第１報〜続報までの間の最大波を取りこぼす)。
  //
  // 直近一覧(effectiveTsunamis、最大50件)だけで24時間以内の間隔が一覧の先頭まで
  // 途切れず続いていた場合は、現象がその50件より前から続いている可能性がある
  // (=第１報を取りこぼす)ため、/jma/tsunami の履歴APIをページングして遡って
  // 本当の第１報を探す(レート制限が厳しいAPIのため、遡るページ数には上限を設ける)。
  function walkTsunamiEpisodeBack(sortedAsc, idx) {
    const GAP_LIMIT_MS = 24 * 60 * 60 * 1000; // 24時間以上の空きで別の現象とみなす
    let episodeStart = new Date(sortedAsc[idx].time);
    for (let i = idx; i > 0; i--) {
      const cur = new Date(sortedAsc[i].time);
      const prevTime = new Date(sortedAsc[i - 1].time);
      if (cur.getTime() - prevTime.getTime() > GAP_LIMIT_MS) return { episodeStart, reachedBoundary: true };
      episodeStart = prevTime;
    }
    return { episodeStart, reachedBoundary: false }; // 一覧の先頭に達してもなお空きが見つからなかった
  }

  // walkTsunamiEpisodeBackの逆(先へ辿る)版。過去の津波情報を選んで見ている時、
  // 「一連の現象」の解除時刻を求めるために使う(同じ24時間ギリギリのヒューリスティック)。
  // 解除(cancelled)報が見つかればそこで確定、見つからないまま一覧の末尾(=最新)に
  // 達した場合はreachedBoundary:falseを返す(=まだ解除報を確認できていない=
  // 現象が継続中の可能性がある、という意味)。
  function walkTsunamiEpisodeForward(sortedAsc, idx) {
    const GAP_LIMIT_MS = 24 * 60 * 60 * 1000;
    if (sortedAsc[idx].cancelled) return { episodeEnd: new Date(sortedAsc[idx].time), reachedBoundary: true };
    let cur = sortedAsc[idx];
    for (let i = idx; i < sortedAsc.length - 1; i++) {
      const next = sortedAsc[i + 1];
      if (new Date(next.time).getTime() - new Date(cur.time).getTime() > GAP_LIMIT_MS) {
        return { episodeEnd: null, reachedBoundary: true }; // ここで現象が途切れた=解除報を伴わずに終わった
      }
      cur = next;
      if (cur.cancelled) return { episodeEnd: new Date(cur.time), reachedBoundary: true };
    }
    return { episodeEnd: null, reachedBoundary: false }; // 一覧の末尾に達してもなお解除報が見つからなかった
  }

  const effectiveTsunamisRef = useRef(effectiveTsunamis);
  effectiveTsunamisRef.current = effectiveTsunamis;

  const tsunamiHistoryItemsRef = useRef(tsunamiHistory.items);
  tsunamiHistoryItemsRef.current = tsunamiHistory.items;

  const [activeTsunamiEpisodeStartTime, setActiveTsunamiEpisodeStartTime] = useState(null);
  useEffect(() => {
    if (!activeTsunami) { setActiveTsunamiEpisodeStartTime(null); return; }
    let cancelled = false;

    async function resolve() {
      let pool = dedupeTsunamiList(effectiveTsunamisRef.current);
      let sorted = [...pool].sort((a, b) => new Date(a.time) - new Date(b.time));
      let idx = sorted.findIndex(t => t.id === activeTsunami.id);
      if (idx < 0) { if (!cancelled) setActiveTsunamiEpisodeStartTime(new Date(activeTsunami.time)); return; }

      let { episodeStart, reachedBoundary } = walkTsunamiEpisodeBack(sorted, idx);

      const MAX_HISTORY_PAGES = 5; // 10リクエスト/分の制限があるAPIなので、遡りすぎないよう上限を設ける
      let offset = 0;
      while (!reachedBoundary && !cancelled && offset / TSUNAMI_HISTORY_PAGE_SIZE < MAX_HISTORY_PAGES) {
        let older;
        try {
          older = await fetchTsunamiHistoryPage(offset, TSUNAMI_HISTORY_PAGE_SIZE);
        } catch {
          break; // 取得に失敗したら、それまでに分かっている範囲で確定させる
        }
        if (!older || older.length === 0) break;
        const beforeCount = pool.length;
        pool = dedupeTsunamiList([...pool, ...older]);
        if (pool.length === beforeCount) break; // 追加分が全部重複だった→これ以上遡っても無駄
        sorted = [...pool].sort((a, b) => new Date(a.time) - new Date(b.time));
        idx = sorted.findIndex(t => t.id === activeTsunami.id);
        if (idx < 0) break;
        ({ episodeStart, reachedBoundary } = walkTsunamiEpisodeBack(sorted, idx));
        offset += TSUNAMI_HISTORY_PAGE_SIZE;
      }
      if (!cancelled) setActiveTsunamiEpisodeStartTime(episodeStart);
    }
    resolve();
    return () => { cancelled = true; };
  }, [activeTsunami?.id]);

  // 今見せているのが、activeTsunamiではない「過去の津波情報」かどうか。
  // (選んでいない=activeTsunamiをそのまま自動表示している間はfalse)
  const isViewingPastTsunami =
    selectedTsunami != null && (!activeTsunami || selectedTsunami.id !== activeTsunami.id);

  // 過去の津波情報を選んで見ている間、その「一連の現象」の開始(第１報)〜
  // 終了(解除報)の日時。潮位データの取得範囲(=第１報〜解除まで)と、その中での
  // 最大波の探索に使う。解除報が見つからない場合はend:null(=解除されないまま
  // 一覧が途切れている。まれなケースだが、その場合は「開始から一覧にある最後の
  // 報の時刻まで」を範囲とみなす)。
  const [selectedTsunamiEpisodeRange, setSelectedTsunamiEpisodeRange] = useState(null); // {start, end} | null
  useEffect(() => {
    if (!isViewingPastTsunami || !selectedTsunami) { setSelectedTsunamiEpisodeRange(null); return; }
    let cancelled = false;

    async function resolve() {
      let pool = dedupeTsunamiList([...effectiveTsunamisRef.current, ...tsunamiHistoryItemsRef.current]);
      let sorted = [...pool].sort((a, b) => new Date(a.time) - new Date(b.time));
      let idx = sorted.findIndex(t => t.id === selectedTsunami.id);
      if (idx < 0) {
        if (!cancelled) {
          const t = new Date(selectedTsunami.time);
          setSelectedTsunamiEpisodeRange({ start: t, end: selectedTsunami.cancelled ? t : t });
        }
        return;
      }

      let { episodeStart, reachedBoundary: startBoundary } = walkTsunamiEpisodeBack(sorted, idx);
      let { episodeEnd, reachedBoundary: endBoundary } = walkTsunamiEpisodeForward(sorted, idx);

      const MAX_HISTORY_PAGES = 5; // 10リクエスト/分の制限があるAPIなので、遡りすぎないよう上限を設ける
      let offset = 0;
      while ((!startBoundary || !endBoundary) && !cancelled && offset / TSUNAMI_HISTORY_PAGE_SIZE < MAX_HISTORY_PAGES) {
        let older;
        try {
          older = await fetchTsunamiHistoryPage(offset, TSUNAMI_HISTORY_PAGE_SIZE);
        } catch {
          break; // 取得に失敗したら、それまでに分かっている範囲で確定させる
        }
        if (!older || older.length === 0) break;
        const beforeCount = pool.length;
        pool = dedupeTsunamiList([...pool, ...older]);
        if (pool.length === beforeCount) break; // 追加分が全部重複だった→これ以上遡っても無駄
        sorted = [...pool].sort((a, b) => new Date(a.time) - new Date(b.time));
        idx = sorted.findIndex(t => t.id === selectedTsunami.id);
        if (idx < 0) break;
        if (!startBoundary) ({ episodeStart, reachedBoundary: startBoundary } = walkTsunamiEpisodeBack(sorted, idx));
        if (!endBoundary) ({ episodeEnd, reachedBoundary: endBoundary } = walkTsunamiEpisodeForward(sorted, idx));
        offset += TSUNAMI_HISTORY_PAGE_SIZE;
      }
      // 解除報がどうしても見つからない場合は、一覧にある最後(=一連の現象の中で
      // 一番新しい)報の時刻を終了時刻の代わりに使う(潮位データを取りこぼさないため、
      // 少し余裕を持たせた範囲になる)。
      if (!episodeEnd) {
        idx = sorted.findIndex(t => t.id === selectedTsunami.id);
        if (idx < 0) {
          episodeEnd = episodeStart; // 見失った場合は開始時刻をそのまま終了時刻とする
        } else {
          let lastIdx = idx;
          for (let i = idx; i < sorted.length - 1; i++) {
            if (new Date(sorted[i + 1].time).getTime() - new Date(sorted[i].time).getTime() > 24 * 60 * 60 * 1000) break;
            lastIdx = i + 1;
          }
          episodeEnd = new Date(sorted[lastIdx].time);
        }
      }
      if (!cancelled) setSelectedTsunamiEpisodeRange({ start: episodeStart, end: episodeEnd });
    }
    resolve();
    return () => { cancelled = true; };
  }, [isViewingPastTsunami, selectedTsunami?.id]);

  const tsunamiAreasForMap =
    !showTsunamiMapLayers || !tsunamiForMapDisplay || tsunamiForMapDisplay.cancelled
      ? EMPTY_EQDB_LIST
      : tsunamiForMapDisplay.areas;

  // 潮位観測点ごとに「一番近い津波予報区」を、都道府県名などのあいまいな情報ではなく、
  // 地図の海岸線描画に実際使っているtsunami-areas.json(座標データ)との距離計算で
  // 幾何学的に求める。観測点は動かないため、1回計算できればあとは使い回せる。
  const [tsunamiAreasGeoData, setTsunamiAreasGeoData] = useState(null);
  useEffect(() => {
    if (tideStations.length === 0 || tsunamiAreasGeoData) return;
    loadTsunamiAreasData()
      .then(setTsunamiAreasGeoData)
      .catch(err => console.error("津波予報区データ(座標)の取得に失敗:", err));
  }, [tideStations.length, tsunamiAreasGeoData]);

  const tideStationsWithArea = useMemo(() => {
    if (!tsunamiAreasGeoData || tideStations.length === 0) return tideStations;
    return tideStations.map(st => {
      const nearest = findNearestTsunamiArea(st.lat, st.lon, tsunamiAreasGeoData);
      return nearest ? { ...st, tsunamiAreaName: nearest.name, tsunamiAreaCode: nearest.code } : st;
    });
  }, [tideStations, tsunamiAreasGeoData]);

  // 津波警報テスト配信で「予報区」として選んでいる(まだ配信前の作業中の)ものに
  // 実際に属する観測点の候補一覧。地図タップではなく、この一覧からプルダウンで
  // 選べるようにすることで、配信後に必ずactiveGradeが付く(=バーがちゃんと出る)
  // 組み合わせだけを選ばせられる。
  const candidateHeightStations = useMemo(() => {
    const areaNames = new Set(pickedTsunamiAreas.map(a => a.name));
    if (areaNames.size === 0) return EMPTY_EQDB_LIST;
    return tideStationsWithArea.filter(st => st.tsunamiAreaName && areaNames.has(st.tsunamiAreaName));
  }, [pickedTsunamiAreas, tideStationsWithArea]);

  // 予報区の選択を後から変えて、既に高さを設定していた観測点が対象外になった場合は
  // 一覧からも取り除く(配信しても反映されない設定が残り続けるのを防ぐ)。
  useEffect(() => {
    setPickedTsunamiHeights(prev => {
      const validCodes = new Set(candidateHeightStations.map(st => st.code));
      const next = prev.filter(h => validCodes.has(h.code));
      return next.length === prev.length ? prev : next;
    });
  }, [candidateHeightStations]);

  // 潮位観測点に、現在有効な津波情報の警報グレードを対応付ける。上で求めた
  // 「一番近い予報区の正式名称」と、津波情報側のareas[].nameを完全一致で照合するため、
  // 都道府県名だけで大まかに合わせていた以前の方式より正確なはず。
  const tideStationsWithGrade = useMemo(() => {
    if (!activeTsunami || activeTsunami.cancelled || !Array.isArray(activeTsunami.areas) || activeTsunami.areas.length === 0) {
      return tideStationsWithArea;
    }
    return tideStationsWithArea.map(st => {
      if (!st.tsunamiAreaName) return st;
      const match = activeTsunami.areas.find(a => a.name === st.tsunamiAreaName);
      return match ? { ...st, activeGrade: match.grade } : st;
    });
  }, [tideStationsWithArea, activeTsunami]);

  // 過去の(activeTsunamiではない)津波情報を選んで見ている間、その回の対象予報区に
  // 属する観測点一覧。tideStationsWithGradeはactiveTsunami(ライブ監視)専用なので、
  // 過去分はここで別途、selectedTsunami.areasと照合して求める。
  const selectedTsunamiTideStations = useMemo(() => {
    if (!isViewingPastTsunami || !selectedTsunami || !Array.isArray(selectedTsunami.areas) || selectedTsunami.areas.length === 0) {
      return EMPTY_EQDB_LIST;
    }
    const result = [];
    for (const st of tideStationsWithArea) {
      if (!st.tsunamiAreaName) continue;
      const match = selectedTsunami.areas.find(a => a.name === st.tsunamiAreaName);
      if (match) result.push({ ...st, activeGrade: match.grade });
    }
    return result;
  }, [isViewingPastTsunami, selectedTsunami, tideStationsWithArea]);

  // 潮位観測点(発令中の予報区分)の表示/非表示。地震タブの観測点表示ボタンと
  // 同じ考え方で、パネルの外に浮かぶ丸ボタンから切り替える。
  const [tideStationMarkersVisible, setTideStationMarkersVisible] = useState(true);
  // 新しく津波情報が有効になるたびに、必ず「表示」状態からスタートする
  // (前回OFFにしたまま覚えておくと、次の警報で見落とす恐れがあるため)。
  useEffect(() => {
    if (activeTsunami != null) setTideStationMarkersVisible(true);
  }, [activeTsunami?.id]);

  // 潮位観測点ピンの自動表示: 有効な津波情報がある間・かつ「引き起こした地震」を
  // 見ていない間だけ(その間は震度観測点の表示に専念させたいため、地震タブ同様
  // stationMarkersVisibleがfalseから始まる=causingQuakeCardのuseEffect参照)。
  // それに加えて、今見ている津波情報がactiveTsunami自身である間だけに限定する
  // (isViewingActiveTsunami)。これが無いと、他の過去の津波を開いている間も
  // activeTsunami分の観測点ピンが残ってしまう。
  // 潮位計モード(手動で観測点一覧を見ている間)は、そちらの全件表示が優先されるため
  // ここでは判定しない(下のtideStationPoints算出側でshowTideGaugeLayerを優先している)。
  const showActiveTsunamiTideStations =
    showTsunamiMapLayers && causingQuakeCard == null && isViewingActiveTsunami && tideStationMarkersVisible;

  /* ─────────────────────────────────────────────────────
     観測された津波の高さ(地図上のバー表示)。
     気象庁の電文(有料)は使わず、既に取得している潮位観測データ(潮位偏差=
     実測潮位−天文潮位。TideStationDetailで表示しているものと同じ値)から、
     警報等の発表時刻以降で絶対値が最大になった値を「観測された津波の高さ」として
     使う(computeMaxTsunamiHeightCm参照。気象庁の考え方に沿った近似値)。
     ・対象は発令中の予報区の観測点のみ(全国の観測点を取りに行くと重くなるため)。
     ・同時リクエスト数を絞ったワーカープールで順に取得する(fetchTideStations等と
       同じ考え方)。
     ・警報等が続く間は最大波が更新され得るので、数分おきに再取得する。
     ・±0.2m未満は「微弱」として扱い、バー自体を表示しない
       (気象庁も同程度の小さい値は数値を出さない運用のため)。
     ───────────────────────────────────────────────────── */
  const warnedStationCodesKey = useMemo(
    () => tideStationsWithGrade.filter(s => s.activeGrade).map(s => s.code).sort().join(","),
    [tideStationsWithGrade]
  );
  useEffect(() => {
    if (!activeTsunami || !warnedStationCodesKey) return;
    // 取得元がWolfxの津波情報は、最大波を気象庁の観測報(Wolfx経由)から取るので、警報対象の全観測点の
    // 潮位データを先に取りに行く必要がない(観測点をタップした時に、その1地点だけ読み込まれる)。
    if (activeTsunami.source === "wolfx") return;
    const overrides = activeTsunami.heightOverrides || null;
    // テスト配信で手入力の高さを設定済みの観測点は、実データが無くても表示できるので
    // 取得をスキップする(無駄なリクエストを増やさないため)。
    const codes = warnedStationCodesKey.split(",").filter(code => !(overrides && overrides[code] != null));
    if (codes.length === 0) return;
    let cancelled = false;
    const CONCURRENCY = 4; // 同時に投げる数を絞って、重くならないようにする

    async function runPool(force) {
      let nextIndex = 0;
      async function worker() {
        while (!cancelled) {
          const i = nextIndex++;
          if (i >= codes.length) return;
          await loadTideObs(codes[i], force);
        }
      }
      const workers = [];
      for (let i = 0; i < CONCURRENCY; i++) workers.push(worker());
      await Promise.all(workers);
    }

    runPool(false); // 初回は「未取得の分だけ」取得する

    // 警報等が続いている間、最大波が更新されていないか3分おきに取得し直す。
    const REFRESH_MS = 3 * 60 * 1000;
    const intervalId = setInterval(() => { if (!cancelled) runPool(true); }, REFRESH_MS);

    return () => { cancelled = true; clearInterval(intervalId); };
  }, [warnedStationCodesKey, activeTsunami != null]);

  // 観測点コードごとの、観測された津波の高さ(メートル、符号付き)。
  // ±0.2m未満は「微弱」としてnull扱いにする(バーを出さない)。
  const TSUNAMI_HEIGHT_NEGLIGIBLE_M = 0.2;
  const tsunamiHeightByStation = useMemo(() => {
    if (!activeTsunami) return {};
    const startMs = new Date(activeTsunami.time).getTime(); // テスト配信の手入力値用の近似時刻
    // 実データの最大波探索は、続報のたびに更新されるactiveTsunami.timeではなく、
    // 一連の現象の第１報の時刻を起点にする(そうしないと第１報〜続報までの間の
    // 最大波を取りこぼすため)。
    const episodeStartMs = activeTsunamiEpisodeStartTime ? activeTsunamiEpisodeStartTime.getTime() : startMs;
    if (!Number.isFinite(startMs)) return {};
    const overrides = activeTsunami.heightOverrides || null; // テスト配信用の手入力値(App側参照)
    const result = {};
    // 津波情報の取得元がWolfxの時は、潮位データからの独自算出ではなく、気象庁の津波観測報(Wolfx経由)の
    // 観測値に従う。潮位計の観測点とは名前で対応づける(コード体系が違うため)。
    if (activeTsunami.source === "wolfx") {
      const { observed } = mergeWolfxObservations(activeTsunami.observations);
      observed.forEach(o => {
        if (o.maxHeightM == null || Math.abs(o.maxHeightM) < TSUNAMI_HEIGHT_NEGLIGIBLE_M) return;
        const st = matchTideStationByName(tideStationsWithGrade, o.areaName, o.name);
        if (st && st.activeGrade) result[st.code] = o.maxHeightM;
      });
      return result;
    }
    tideStationsWithGrade.forEach(st => {
      if (!st.activeGrade) return;
      if (overrides && overrides[st.code] != null) {
        const m = overrides[st.code];
        if (Math.abs(m) >= TSUNAMI_HEIGHT_NEGLIGIBLE_M) result[st.code] = m; // 手入力値も微弱ルールは同様に適用
        return;
      }
      const obs = tideObsByStation[st.code];
      if (!obs || obs.status !== "ready" || !obs.data) return;
      const max = computeMaxTsunamiHeightCm(obs.data, episodeStartMs);
      if (max == null) return;
      const m = max.cm / 100;
      if (Math.abs(m) < TSUNAMI_HEIGHT_NEGLIGIBLE_M) return; // 微弱
      result[st.code] = m;
    });
    return result;
  }, [activeTsunami, activeTsunamiEpisodeStartTime, tideStationsWithGrade, tideObsByStation]);

  // 観測点コードごとの、最大波を観測した時刻(エポックms)。テスト配信の手入力値には
  // 実際の観測時刻が無いため、代わりに配信時刻(activeTsunami.time)を使う
  // (近似だが、テスト用途としては十分)。
  const tsunamiHeightTimeByStation = useMemo(() => {
    if (!activeTsunami) return {};
    const startMs = new Date(activeTsunami.time).getTime();
    if (!Number.isFinite(startMs)) return {};
    const episodeStartMs = activeTsunamiEpisodeStartTime ? activeTsunamiEpisodeStartTime.getTime() : startMs;
    const overrides = activeTsunami.heightOverrides || null;
    const result = {};
    // Wolfxの津波観測報の時は、観測報に書かれている最大波の時刻を使う。
    if (activeTsunami.source === "wolfx") {
      const { observed } = mergeWolfxObservations(activeTsunami.observations);
      observed.forEach(o => {
        if (o.maxHeightM == null || o.maxTimeMs == null) return;
        const st = matchTideStationByName(tideStationsWithGrade, o.areaName, o.name);
        if (st && tsunamiHeightByStation[st.code] != null) result[st.code] = o.maxTimeMs;
      });
      return result;
    }
    tideStationsWithGrade.forEach(st => {
      if (!st.activeGrade || tsunamiHeightByStation[st.code] == null) return;
      if (overrides && overrides[st.code] != null) {
        result[st.code] = startMs; // テスト配信: 配信時刻を代わりに使う
        return;
      }
      const obs = tideObsByStation[st.code];
      if (!obs || obs.status !== "ready" || !obs.data) return;
      const max = computeMaxTsunamiHeightCm(obs.data, episodeStartMs);
      if (max?.timeMs != null) result[st.code] = max.timeMs;
    });
    return result;
  }, [activeTsunami, activeTsunamiEpisodeStartTime, tideStationsWithGrade, tideObsByStation, tsunamiHeightByStation]);

  /* ─────────────────────────────────────────────────────
     過去の津波情報を選んで見ている間の潮位データ・最大波。
     activeTsunami用(tideObsByStation)は「当日を含む直近日」しか取得しないため、
     過去の任意の期間には使えない。ここでは、対象観測点それぞれについて
     「一連の現象」の第１報の日〜解除の日までを個別に取得し(historicalTideObsByStation、
     `${tsunamiId}::${code}`をキーにしてactiveTsunami用のキャッシュとは独立させる)、
     その範囲内で潮位偏差が正の値(山)の最大のものを最大波として計算する。
     ───────────────────────────────────────────────────── */
  // 形: { "tsunamiId::stationCode": { status: "loading"|"ready"|"error", data } }
  const [historicalTideObsByStation, setHistoricalTideObsByStation] = useState({});
  const historicalTideObsRequestedRef = useRef(new Set()); // 取得を開始済みのキー(重複フェッチ防止)
  useEffect(() => {
    if (!isViewingPastTsunami || !selectedTsunami || !selectedTsunamiEpisodeRange || selectedTsunamiTideStations.length === 0) return;
    let cancelled = false;
    const { start, end } = selectedTsunamiEpisodeRange;
    const endDate = end || new Date(); // 稀に解除が確認できなかった場合は現在時刻まで
    const tsunamiId = selectedTsunami.id;

    async function run() {
      for (const st of selectedTsunamiTideStations) {
        if (cancelled) return;
        const key = `${tsunamiId}::${st.code}`;
        if (historicalTideObsRequestedRef.current.has(key)) continue; // 取得済み・取得中ならスキップ
        historicalTideObsRequestedRef.current.add(key);
        setHistoricalTideObsByStation(prev => ({ ...prev, [key]: { status: "loading", data: null } }));
        try {
          const data = await fetchTideObsForDateRange(st.code, start, endDate);
          if (cancelled) return;
          setHistoricalTideObsByStation(prev => ({ ...prev, [key]: { status: "ready", data } }));
        } catch (err) {
          console.error(`過去の津波の潮位観測値の取得に失敗(${st.code}):`, err);
          if (cancelled) return;
          setHistoricalTideObsByStation(prev => ({ ...prev, [key]: { status: "error", data: null } }));
        }
      }
    }
    run();
    return () => { cancelled = true; };
  }, [isViewingPastTsunami, selectedTsunami, selectedTsunamiEpisodeRange, selectedTsunamiTideStations]);

  // 観測点コードごとの、過去の津波で観測された最大波(メートル、正の値のみ)。
  const historicalTsunamiHeightByStation = useMemo(() => {
    if (!isViewingPastTsunami || !selectedTsunami || !selectedTsunamiEpisodeRange) return {};
    const startMs = selectedTsunamiEpisodeRange.start.getTime();
    const result = {};
    selectedTsunamiTideStations.forEach(st => {
      const entry = historicalTideObsByStation[`${selectedTsunami.id}::${st.code}`];
      if (!entry || entry.status !== "ready" || !entry.data) return;
      const max = computeMaxTsunamiHeightCm(entry.data, startMs);
      if (max == null) return;
      const m = max.cm / 100;
      if (m < TSUNAMI_HEIGHT_NEGLIGIBLE_M) return; // 微弱
      result[st.code] = m;
    });
    return result;
  }, [isViewingPastTsunami, selectedTsunami, selectedTsunamiEpisodeRange, selectedTsunamiTideStations, historicalTideObsByStation]);

  // 観測点コードごとの、過去の津波で最大波を観測した時刻(エポックms)。
  const historicalTsunamiHeightTimeByStation = useMemo(() => {
    if (!isViewingPastTsunami || !selectedTsunami || !selectedTsunamiEpisodeRange) return {};
    const startMs = selectedTsunamiEpisodeRange.start.getTime();
    const result = {};
    selectedTsunamiTideStations.forEach(st => {
      if (historicalTsunamiHeightByStation[st.code] == null) return;
      const entry = historicalTideObsByStation[`${selectedTsunami.id}::${st.code}`];
      if (!entry || entry.status !== "ready" || !entry.data) return;
      const max = computeMaxTsunamiHeightCm(entry.data, startMs);
      if (max?.timeMs != null) result[st.code] = max.timeMs;
    });
    return result;
  }, [isViewingPastTsunami, selectedTsunami, selectedTsunamiEpisodeRange, selectedTsunamiTideStations, historicalTideObsByStation, historicalTsunamiHeightByStation]);

  // 地図に表示する観測点一覧。丸の色(dotColor)は、予報区の公式グレードではなく
  // 実際に観測された津波の高さ(tsunamiHeightByStation)から決める
  // (tsunamiHeightBandColor参照。未観測・微弱の間は薄グレー)。
  const tideStationsForMap = useMemo(() => {
    return tideStationsWithGrade.map(st => ({
      ...st,
      dotColor: tsunamiHeightBandColor(tsunamiHeightByStation[st.code]),
    }));
  }, [tideStationsWithGrade, tsunamiHeightByStation]);

  // 発令中の予報区の観測点一覧(地図の自動表示用)。選択中の観測点は、続報の
  // 反映タイミング等で一瞬対象予報区から外れても一覧に残すようにする。そうしないと
  // 選択中の丸が地図から消えてしまい、「タップしても強調されない」ように見えるため。
  const warnedTideStationsForMap = useMemo(() => {
    const warned = tideStationsForMap.filter(s => s.activeGrade);
    if (selectedTideStationCode != null && !warned.some(s => s.code === selectedTideStationCode)) {
      const selected = tideStationsForMap.find(s => s.code === selectedTideStationCode);
      if (selected) return [...warned, selected];
    }
    return warned;
  }, [tideStationsForMap, selectedTideStationCode]);

  // 地図に描く「観測された津波の高さ」バー。高さ(m)を0〜1に正規化した値(heightT)に
  // しておき、実際のピクセル上のバーの長さはMapCanvas側で決める(ズームで見た目の
  // 長さが変わらないよう、アイコンのピクセルサイズとして描画するため)。色は観測点の
  // 丸と同じtsunamiHeightBandColorを使い、2つのレイヤーの色がズレないようにする。
  const TSUNAMI_HEIGHT_BAR_MAX_M = 10;
  const tsunamiHeightBars = useMemo(() => {
    return tideStationsWithGrade
      .filter(st => st.activeGrade && tsunamiHeightByStation[st.code] != null)
      .map(st => {
        const heightM = tsunamiHeightByStation[st.code];
        const clamped = Math.min(Math.abs(heightM), TSUNAMI_HEIGHT_BAR_MAX_M);
        const heightT = (clamped - TSUNAMI_HEIGHT_NEGLIGIBLE_M) / (TSUNAMI_HEIGHT_BAR_MAX_M - TSUNAMI_HEIGHT_NEGLIGIBLE_M);
        return {
          code: st.code,
          name: st.name,
          heightM,
          heightT,
          color: tsunamiHeightBandColor(heightM),
          lng: st.lon,
          lat: st.lat,
        };
      });
  }, [tideStationsWithGrade, tsunamiHeightByStation]);

  // 過去の津波を選んで見ている間に地図に出す観測点(丸)・バー。ライブ監視用の
  // tideStationsForMap/tsunamiHeightBarsと全く同じ組み立て方を、対象データだけ
  // selectedTsunamiTideStations/historicalTsunamiHeightByStationに差し替えて使う。
  // 潮位データが取得できていない(未取得・取得中・失敗)観測点は表示しない
  // ——ライブ監視と違い、過去分は「観測点はあるが値はまだ来ていない」という
  // 状態が長く続くことは無い(取得済みか失敗かのどちらか)ため、取得できたものだけに絞る。
  const historicalTideStationsForMap = useMemo(() => {
    return selectedTsunamiTideStations
      .filter(st => {
        const entry = historicalTideObsByStation[`${selectedTsunami?.id}::${st.code}`];
        return entry?.status === "ready";
      })
      .map(st => ({
        ...st,
        dotColor: tsunamiHeightBandColor(historicalTsunamiHeightByStation[st.code]),
      }));
  }, [selectedTsunamiTideStations, historicalTsunamiHeightByStation, historicalTideObsByStation, selectedTsunami]);

  const historicalTsunamiHeightBars = useMemo(() => {
    return selectedTsunamiTideStations
      .filter(st => historicalTsunamiHeightByStation[st.code] != null)
      .map(st => {
        const heightM = historicalTsunamiHeightByStation[st.code];
        const clamped = Math.min(heightM, TSUNAMI_HEIGHT_BAR_MAX_M);
        const heightT = (clamped - TSUNAMI_HEIGHT_NEGLIGIBLE_M) / (TSUNAMI_HEIGHT_BAR_MAX_M - TSUNAMI_HEIGHT_NEGLIGIBLE_M);
        return {
          code: st.code,
          name: st.name,
          heightM,
          heightT,
          color: tsunamiHeightBandColor(heightM),
          lng: st.lon,
          lat: st.lat,
        };
      });
  }, [selectedTsunamiTideStations, historicalTsunamiHeightByStation]);

  // 過去の津波の観測点・バーを地図に出すかどうか。ライブ監視用のshowActiveTsunamiTideStations
  // と同じ考え方で、こちらはisViewingPastTsunamiの間だけ出す。
  // 過去分は参照専用の表示なので、観測点の表示/非表示ボタン(tideStationMarkersVisible)は
  // 関与させない(常にオンとして扱い、ボタン自体は無効化してタップできないようにする
  // ——後述のStationMarkerToggleButton側の対応、及びMapCanvas側のタップ無効化と対)。
  const showHistoricalTsunamiTideStations =
    showTsunamiMapLayers && causingQuakeCard == null && isViewingPastTsunami && selectedTsunamiTideStations.length > 0;

  // 津波タブの予報区一覧(TsunamiAreaRow)に渡す「観測点ごとの最大波」データ。
  // 過去の津波を選んで見ている間はhistorical側(第１報〜解除の期間で計算したもの)、
  // それ以外(ライブ監視中)は従来通りactiveTsunami用の値を使う。
  const tsunamiHeightByStationForDisplay = isViewingPastTsunami ? historicalTsunamiHeightByStation : tsunamiHeightByStation;
  const tsunamiHeightTimeByStationForDisplay = isViewingPastTsunami ? historicalTsunamiHeightTimeByStation : tsunamiHeightTimeByStation;

  // 潮位観測点ピン(発令中の予報区分。潮位計モードでない間に表示しているもの)を
  // 地図上でタップした時、手動で潮位計モードに入って観測点を選んだ時と同じ体験に
  // したいので、選択だけでなく「潮位計モードに切り替えてほしい」という信号も
  // 一緒に送る。mapSelectSignal(震央分布の丸タップ)と同じ「タップのたびに1増える
  // だけの値」パターンを踏襲し、BottomDock側のuseEffectで実際の切り替えを行う。
  const [tideStationSelectSignal, setTideStationSelectSignal] = useState(0);
  function handleSelectTideStationOnMap(code) {
    setSelectedTideStationCode(code);
    setTideStationSelectSignal(n => n + 1);
  }

  return (
    <ThemeContext.Provider value={themeContextValue}>
    <GlassOpaqueContext.Provider value={glassOpaqueContextValue}>
    <QuakeColorSchemeContext.Provider value={quakeColorScheme}>
    <LongPeriodContext.Provider value={longPeriodCtxValue}>
    <NowcastColorSchemeContext.Provider value={nowcastColorScheme}>
      <GlobalStyles tokens={themeContextValue.tokens}/>
      <Filters/>

      {/* サブウィンドウ: 通常時は地図のみ。EEW/検知時だけカードを
          フローティングの一部として表示する */}
      {SUB_WINDOW && (
        <SubWindowEventCards
          eews={effectiveEews}
          shakeEvents={shakeEvents}
          shakeEventCardsEnabled={shakeEventCardsEnabled}
        />
      )}

      {/* 別ウィンドウを開けなかった時のエラー表示 (メインのみ) */}
      {!SUB_WINDOW && subWindowError && (
        <div style={{ position: "fixed", top: 10, right: 10, zIndex: 90 }}>
          <Glass radius={12} style={{ padding: "8px 12px", maxWidth: 320 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: themeContextValue.tokens.text }}>
              {subWindowError}
            </span>
          </Glass>
        </div>
      )}

      {!isConsentUpToDate(consent) && (
        <ConsentGate storedConsent={consent} onAgree={onAgreeConsent}/>
      )}

      {displayAreaEditing && (
        <DisplayAreaEditor insets={displayInsets} onDone={handleApplyDisplayInsets} onCancel={() => setDisplayAreaEditing(false)}/>
      )}

      <div style={isFullScreen(displayInsets)
        ? { height: "100%", position: "relative", overflow: "hidden", background: themeContextValue.tokens.pageBg }
        : {
            // 表示領域を狭めている間。領域の大きさをそのまま「画面の大きさ」として扱う(拡大縮小はしない)。
            // 横画面レイアウトへの切り替えなど、元々ある画面サイズ依存の配置計算が、この大きさで働く。
            // contain:layoutで、position:fixedの子要素(フローティング等)もこの領域を基準に配置される。
            position: "absolute", left: areaLayout.left, top: areaLayout.top,
            width: areaLayout.width, height: areaLayout.height,
            contain: "layout", overflow: "hidden", background: themeContextValue.tokens.pageBg,
          }}>

        {/* ── Layer 1: 地図（Liquid Glassが透かす背景） ── */}
        <MapCanvas
          onReady={setMap}
          currentLocationPoint={currentLocationPoint}
          nowcastVisible={activeNav === "weather" && !!nowcastFrame}
          nowcastFrame={nowcastFrame}
          nowcastPreloadFrames={nowcastPreloadFrames}
          nowcastKnownValidtimes={nowcastKnownValidtimes}
          nowcastColorSchemeId={nowcastColorScheme}
          precipVisible={activeNav === "weather" && !!precipFrame}
          precipMode={precipMode}
          precipFrame={precipFrame}
          precipKnownValidtimes={precipKnownValidtimes}
          wdistVisible={activeNav === "weather" && !!wdistFrame}
          wdistMode={wdistMode}
          wdistFrame={wdistFrame}
          wdistKnownValidtimes={wdistKnownValidtimes}
          amedasVisible={activeNav === "weather" && !!amedas?.geojson}
          amedasGeoJson={amedas?.geojson ?? null}
          amedasElementId={amedas?.elementId ?? null}
          selectedAmedasCode={selectedAmedasCode}
          onSelectAmedasStation={handleSelectAmedasStation}
          typhoonVisible={activeNav === "weather" && !!typhoonGeojson}
          typhoonGeojson={typhoonGeojson}
          onSelectTyphoonCenter={handleSelectTyphoonCenter}
          typhoonFlyToRequest={typhoonFlyToRequest}
          warningVisible={activeNav === "alert"}
          warningLevelMap={warningLevelMap}
          selectedWarningArea={selectedWarningArea}
          onSelectWarningArea={handleSelectWarningArea}
          warningAreaFlyToRequest={warningAreaFlyToRequest}
          riskVisible={activeNav === "alert" && !!alertLayerFrame}
          riskMode={alertLayerMode}
          riskFrame={alertLayerFrame}
          riskKnownValidtimes={alertLayerKnownValidtimes}
          riverVisible={activeNav === "alert" && alertLayerMode === "riverLevel" && !!riverStations}
          riverStations={riverStations}
          selectedRiverStation={selectedRiverStation}
          onSelectRiverStation={handleSelectRiverStation}
          stationPointMode={metricViewActive ? effectiveMapViewMode : "intensity"}
          stationPoints={showQuakeMapLayers && !lpViewActive ? (causingQuakeCard ? causingQuakeCard.resolvedPoints || EMPTY_EQDB_LIST : selectedQuakePoints) : EMPTY_EQDB_LIST}
          stationMarkersVisible={showQuakeMapLayers && stationMarkersVisible}
          stationFocusRequest={stationFocusRequest}
          maxZoom={mapMaxZoom}
          tideStationPoints={
            showTideGaugeLayer ? tideStationsForMap
            : showActiveTsunamiTideStations ? warnedTideStationsForMap
            : showHistoricalTsunamiTideStations ? historicalTideStationsForMap
            : EMPTY_EQDB_LIST
          }
          onSelectTideStation={handleSelectTideStationOnMap}
          selectedTideStationCode={selectedTideStationCode}
          tsunamiHeightBars={
            showActiveTsunamiTideStations ? tsunamiHeightBars
            : showHistoricalTsunamiTideStations ? historicalTsunamiHeightBars
            : EMPTY_EQDB_LIST
          }
          tideStationBarsMode={showActiveTsunamiTideStations || showHistoricalTsunamiTideStations}
          // 過去の津波の観測点・バーは参照専用の表示なので、タップ(選択・詳細表示)を
          // 無効にする。ライブ監視中(showActiveTsunamiTideStations)・潮位計モードでは
          // 従来通りタップ可能。
          tideStationsInteractive={!showHistoricalTsunamiTideStations}
          hypocenters={showQuakeMapLayers ? (causingQuakeCard ? causingQuakeHypocenters : selectedHypocenters) : EMPTY_EQDB_LIST}
          isWide={isWide}
          quakeTimeStr={causingQuakeCard ? causingQuakeCard.time : selectedQuake?.time}
          maxIntensityKey={causingQuakeCard ? causingQuakeCard.maxIntensity : selectedQuake?.maxIntensity}
          estIntensityEnabled={showQuakeMapLayers && estIntensityEnabled && !lpViewActive && !metricViewActive}
          areaFillEnabled={showQuakeMapLayers && areaFillEnabled && !metricViewActive}
          quakeCityFillEligible={cityFillEligible}
          cityFillZoom={cityFillZoom}
          faultsEnabled={showFaultPlateLayers && faultsEnabled}
          plateBoundariesEnabled={showFaultPlateLayers && plateBoundariesEnabled}
          boundaryLineColorId={boundaryLineColorId}
          epicenterPoints={showQuakeMapLayers ? epicenterPoints : EMPTY_EQDB_LIST}
          onSelectEpicenterPoint={handleSelectEpicenterPoint}
          pointsLoading={showQuakeMapLayers && stationPointsProcessing}
          epicenterLoading={showQuakeMapLayers && epicenterLoading}
          tsunamiAreas={tsunamiAreasForMap}
          tsunamiAreaPickActive={tsunamiAreaPickActive}
          onPickTsunamiArea={handlePickTsunamiArea}
          pickedTsunamiAreas={pickedTsunamiAreas}
          eews={displayedEews}
          eewEpicenterPickActive={eewEpicenterPickActive}
          onPickEewEpicenter={handlePickEewEpicenter}
          quakeEpicenterPickActive={quakeEpicenterPickActive}
          quakeLpPickActive={quakeLpPickActive}
          onPickQuakeEpicenter={handlePickQuakeEpicenter}
          quakeLongPeriodPickActive={quakeLpPickActive}
          onPickQuakeLongPeriodArea={handlePickQuakeLpArea}
          quakeLongPeriodFillActive={lpViewActive && !quakeLpPickActive}
          quakeLongPeriodPickAreas={quakeLpPickActive ? quakeTestForm.longPeriodAreas : lpViewAreas}
          shakeTestEpicenterPickActive={shakeTestEpicenterPickActive}
          onPickShakeTestEpicenter={handlePickShakeTestEpicenter}
          eewDetailOpen={eewMapLegendVisible}
          showRealtimeMapLayers={showRealtimeMapLayers}
          realtimeStations={realtimeStream.stations}
          realtimeValues={displayRealtimeValues}
          displayType={displayType}
          displayColors={realtimeStream.displayColors}
          onDisplayTypeChange={handleDisplayTypeChange}
          displayMenuEnabled={isTauri()}
          onOpenSubWindow={!SUB_WINDOW && isTauri() ? handleOpenSubWindow : undefined}
          realtimeIntensityThreshold={realtimeIntensityThreshold}
          realtimeRisingEnabled={realtimeRisingEnabled}
          replayJmaColorEnabled={replayPlayer.loaded && replayJmaColorEnabled}
          replayActive={replayPlayer.loaded}
          replaySpeed={replayPlayer.speed}
          replayPlaying={replayPlayer.isPlaying}
          replayDataTimeMs={replayPlayer.loaded ? (replayPlayer.frames[replayPlayer.currentIndex]?.dataTime?.getTime() ?? null) : null}
          replayClockMs={replayPlayer.loaded ? replayPlayer.clockMs : null}
          shakeDetectionEnabled={shakeDetectionEnabled}
          weakArrayDetectionEnabled={weakArrayDetectionEnabled}
          cameraSettings={mapCameraSettings}
          onShakeEventsChange={SUB_WINDOW ? undefined : setShakeEvents}
          sharedAnalysis={sharedAnalysis}
          panelHidden={!!SUB_WINDOW && !subSettingsOpen}
          lightweight={!!SUB_WINDOW}
          clockToggle={SUB_WINDOW ? { enabled: showSubClock, onToggle: () => setShowSubClock((v) => !v) } : null}
          settingsToggle={SUB_WINDOW ? {
            enabled: subSettingsOpen,
            onToggle: () => {
              const next = !subSettingsOpen;
              setSubSettingsOpen(next);
              setActiveNav(next ? "settings" : "quake");
            },
          } : null}
          epicenterEstimationEnabled={epicenterEstimationEnabled}
          epicenterMagnitudeUnlimited={hasLinkedShakeTest}
          gridDetectionEnabled={shakeDetectionEnabled && gridDetectionEnabled}
          gridCellsVisible={gridCellsVisible}
          detectedOutlineEnabled={detectedOutlineEnabled}
          showLowConfidenceEstimates={showLowConfidenceEstimates}
          onEpicenterEstimateChange={SUB_WINDOW ? undefined : setEpicenterEstimates}
          shakeTestTrueEpicenters={shakeTestTrueEpicenters}
          hideEstimateWaveCircles={hasLinkedShakeTest}
          includeOceanBottomStations={hasLinkedShakeTest}
          showTrueEpicenterMark={shakeTestForm.showTrueEpicenter !== false}
        />

        {/* 震度凡例 — 地震を選択している間だけ、画面右上に縦並びで浮かぶ。
            緊急地震速報の詳細を表示中(eewDetailOpen)は、EEW側に別の凡例
            (震度の予測範囲の凡例)があるため、こちらは隠す。これが無いと、
            地震タブで地震を選択したまま緊急地震速報が開いた時、地震の震度凡例が
            EEWの表示に重なって残ってしまっていた。 */}
        {!displayedEewDetailOpen && (effectiveNav === "quake" || effectiveNav === "realtime") && selectedQuake && (
          <div style={{
            position: "absolute",
            top: "calc(16px + env(safe-area-inset-top))",
            right: 16,
            zIndex: 30,
          }}>
            {lpViewActive
              ? <LongPeriodLegend maxLg={Math.max(...selectedQuake.longPeriodInfo.areas.map(a => a.lg))}/>
              : metricViewActive
                ? <StationMetricLegend mode={effectiveMapViewMode} maxInstrumental={maxInstrumental}/>
                : <QuakeIntensityLegend maxIntensity={selectedQuake.maxIntensity} legacyIntensityScale={selectedQuake.legacyIntensityScale}/>}
          </div>
        )}

        {/* 津波予報凡例 — 津波の予報区を地図に塗っている間だけ、画面右上に浮かぶ(震度凡例と対の構成) */}
        {activeNav === "tsunami" && tsunamiAreasForMap.length > 0 && (
          <div style={{
            position: "absolute",
            top: "calc(16px + env(safe-area-inset-top))",
            right: 16,
            zIndex: 30,
          }}>
            <TsunamiGradeLegend areas={tsunamiAreasForMap} tsunamiHeightByStation={tsunamiHeightByStation}/>
          </div>
        )}

        {/* 雨雲レーダー凡例 — レーダーレイヤーを表示している間だけ、画面右上に浮かぶ
            (震度凡例・津波凡例と対の構成)。 */}
        {activeNav === "weather" && nowcastFrame && (
          <div style={{
            position: "absolute",
            top: "calc(16px + env(safe-area-inset-top))",
            right: 16,
            zIndex: 30,
          }}>
            <NowcastLegend/>
          </div>
        )}

        {/* 1/3/24時間降水量の凡例 — 雨雲レーダーとは排他なので同時には出ないが、
            同じ位置・同じ構成で出す。 */}
        {activeNav === "weather" && precipMode && precipFrame && (
          <div style={{
            position: "absolute",
            top: "calc(16px + env(safe-area-inset-top))",
            right: 16,
            zIndex: 30,
          }}>
            <PrecipLegend mode={precipMode}/>
          </div>
        )}

        {/* 天気分布予報の凡例 — 他とは全て排他なので同時には出ないが、
            同じ位置に出す。 */}
        {activeNav === "weather" && wdistFrame && (
          <div style={{
            position: "absolute",
            top: "calc(16px + env(safe-area-inset-top))",
            right: 16,
            zIndex: 30,
          }}>
            <WdistLegend mode={wdistMode}/>
          </div>
        )}

        {/* アメダスの凡例 — 右上。雨雲レーダーと併用中はレーダー凡例の下に出す。
            観測点の詳細は下のフローティング(BottomDock)に出す。 */}
        {activeNav === "weather" && amedas?.elementId && (
          <div style={{
            position: "absolute",
            top: `calc(${nowcastFrame ? 150 : 16}px + env(safe-area-inset-top))`,
            right: 16,
            zIndex: 30,
            display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8,
            maxWidth: "calc(100% - 32px)",
          }}>
            <AmedasLegend elementId={amedas.elementId}/>
          </div>
        )}

        {/* 警報凡例 — 警報タブで警報・注意報レイヤーを地図に塗っている間だけ、
            画面右上に浮かぶ(震度凡例・津波凡例と対の構成)。キキクル・河川水位
            表示中は警報の塗り分け自体を非表示にしているので、この凡例も出さない
            (代わりにRiskLegend/RiverLegendを出す)。 */}
        {activeNav === "alert" && !alertLayerMode && Object.keys(warningLevelMap).length > 0 && (
          <div style={{
            position: "absolute",
            top: "calc(16px + env(safe-area-inset-top))",
            right: 16,
            zIndex: 30,
          }}>
            <WarningLegend warningLevelMap={warningLevelMap}/>
          </div>
        )}

        {/* キキクル(土砂/浸水)凡例 — 警報タブでキキクルレイヤーを表示している間、
            画面右上に浮かぶ(警報凡例・河川水位凡例と排他)。 */}
        {activeNav === "alert" && alertLayerMode && alertLayerMode !== "riverLevel" && alertLayerFrame && (
          <div style={{
            position: "absolute",
            top: "calc(16px + env(safe-area-inset-top))",
            right: 16,
            zIndex: 30,
          }}>
            <RiskLegend mode={alertLayerMode}/>
          </div>
        )}

        {/* 河川水位凡例 — 警報タブで河川水位レイヤーを表示している間、
            画面右上に浮かぶ(警報凡例・キキクル凡例と排他)。 */}
        {activeNav === "alert" && alertLayerMode === "riverLevel" && (
          <div style={{
            position: "absolute",
            top: "calc(16px + env(safe-area-inset-top))",
            right: 16,
            zIndex: 30,
          }}>
            <RiverLegend/>
          </div>
        )}

        {/* 震度しきい値バー — 強震モニタ/S-netの震度凡例を兼ねた、表示しきい値
            スライダー。時刻バッジと同じく全タブ共通(地震・津波・潮位観測点を
            選択している間は showRealtimeMapLayers 自体がfalseになるため非表示)。
            EEWの予想震度凡例・地震/津波の凡例は画面右上、このバーは縦画面で
            左上・横画面(isWide)で右下と、位置が分かれているため重ならない。
            そのため緊急地震速報の表示中も隠さず、常時表示する。

            津波テスト配信・緊急地震速報テスト配信・地震検知テストの「地図を
            タップして選択」バナーは、以前は画面上部中央に単独で浮かべていたが、
            この震度しきい値バー(震度凡例のカラーバー)のすぐ上に積み上げる形に
            変更した。バー自体と同じコンテナ内でflex columnとして並べているため、
            (a) 位置(縦画面=左上/横画面=右下)が自動的にバーと揃い、
            (b) バーが無い場合(showRealtimeMapLayersがfalse)でもバナー単独で
            正しい位置に表示できる。表示条件はバー単独の場合
            (showRealtimeMapLayers)とバナー単独の場合(pick中)の両方をORで
            まとめてコンテナごと出し分けている。 */}
        {(showRealtimeMapLayers || tsunamiAreaPickActive || eewEpicenterPickActive || quakeLpPickActive || shakeTestEpicenterPickActive || hasLinkedShakeTest || (SUB_WINDOW && showSubClock)) && (
          <div style={isWide ? {
            position: "absolute",
            right: 16,
            // 横画面の左のフローティング(パネル・時刻バッジ)は bottom:16 固定なので、下端を揃えるため
            // ここにも安全領域(env)を足さない。
            bottom: 16,
            zIndex: 30,
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-end",
            gap: 8,
          } : {
            position: "absolute",
            top: "calc(16px + env(safe-area-inset-top))",
            left: 16,
            zIndex: 30,
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-start",
            gap: 8,
          }}>
            {/* 津波テスト配信「地図タップで選択」中のバナー。
                上段: 指示文・選択件数・キャンセル/完了ボタン。
                下段: 「今タップしたらどのグレードで塗るか」を選ぶパレット。予報区ごとに
                違うグレードを割り当てたいので、パレットで切り替えてからタップする方式。
                複数の予報区を選べるようにするため、1回タップしただけではモードを終えず、
                「完了」を押すまで何度でもタップし直せる。「キャンセル」はピック開始時点の
                選択に戻す。 */}
            {tsunamiAreaPickActive && (
              <Glass radius={22} style={{
                display: "flex", flexDirection: "column", gap: 8,
                padding: "10px 12px",
                maxWidth: "calc(100vw - 32px)",
                animation: "appear 0.3s cubic-bezier(.25,1,.5,1)",
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: themeContextValue.tokens.text, flex: 1 }}>
                    海岸線をタップして予報区を選択
                    {pickedTsunamiAreas.length > 0 && `(${pickedTsunamiAreas.length}件選択中)`}
                  </span>
                  <PressableButton
                    type="button"
                    onClick={cancelTsunamiAreaPick}
                    style={{
                      flexShrink: 0, padding: "6px 12px", borderRadius: 999, border: "none", cursor: "pointer",
                      background: `rgba(${themeContextValue.tokens.ink},0.08)`,
                      fontSize: 12, fontWeight: 700, color: themeContextValue.tokens.textSecondary,
                    }}
                  >
                    キャンセル
                  </PressableButton>
                  <PressableButton
                    type="button"
                    onClick={finishTsunamiAreaPick}
                    style={{
                      flexShrink: 0, padding: "6px 14px", borderRadius: 999, border: "none", cursor: "pointer",
                      background: "#0A84FF",
                      fontSize: 12, fontWeight: 700, color: "#fff",
                    }}
                  >
                    完了
                  </PressableButton>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, color: themeContextValue.tokens.textSecondary, flexShrink: 0 }}>
                    塗るグレード:
                  </span>
                  {TEST_TSUNAMI_GRADE_OPTIONS.map(opt => {
                    const active = activePickGrade === opt.value;
                    const color = tsunamiGradeInfo(opt.value).color;
                    return (
                      <PressableButton
                        key={opt.value}
                        type="button"
                        onClick={() => setActivePickGrade(opt.value)}
                        style={{
                          display: "inline-flex", alignItems: "center", gap: 5,
                          padding: "5px 10px 5px 8px", borderRadius: 999, cursor: "pointer",
                          border: active ? `1.5px solid ${color}` : "1.5px solid transparent",
                          background: active ? `${color}26` : `rgba(${themeContextValue.tokens.ink},0.05)`,
                          fontSize: 11, fontWeight: 700,
                          color: active ? themeContextValue.tokens.text : themeContextValue.tokens.textSecondary,
                        }}
                      >
                        <span style={{ width: 8, height: 8, borderRadius: 999, background: color, flexShrink: 0 }}/>
                        {opt.label}
                      </PressableButton>
                    );
                  })}
                </div>
              </Glass>
            )}

            {/* 地震情報テスト: 長周期地震動階級を割り当てる地域を地図タップで選ぶモードのバナー。
                下段で「今タップしたら付ける階級」を切り替えられる。同じ階級の地域をもう一度タップすると外れる。 */}
            {quakeLpPickActive && (
              <Glass radius={22} style={{
                display: "flex", flexDirection: "column", gap: 8,
                padding: "10px 12px",
                maxWidth: "calc(100vw - 32px)",
                animation: "appear 0.3s cubic-bezier(.25,1,.5,1)",
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: themeContextValue.tokens.text, flex: 1 }}>
                    地図をタップして地域に長周期階級を割り当て
                    {(quakeTestForm.longPeriodAreas || []).length > 0 && `(${quakeTestForm.longPeriodAreas.length}地域)`}
                  </span>
                  <PressableButton
                    type="button"
                    onClick={() => handleTestQuakeAction("clearLpAreas")}
                    style={{
                      flexShrink: 0, padding: "6px 12px", borderRadius: 999, border: "none", cursor: "pointer",
                      background: `rgba(${themeContextValue.tokens.ink},0.08)`,
                      fontSize: 12, fontWeight: 700, color: themeContextValue.tokens.textSecondary,
                    }}
                  >
                    クリア
                  </PressableButton>
                  <PressableButton
                    type="button"
                    onClick={() => handleTestQuakeAction("finishLpPick")}
                    style={{ flexShrink: 0, padding: "6px 14px", borderRadius: 999, border: "none", cursor: "pointer", background: "#0A84FF", fontSize: 12, fontWeight: 700, color: "#fff" }}
                  >
                    完了
                  </PressableButton>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, color: themeContextValue.tokens.textSecondary, flexShrink: 0 }}>付ける階級:</span>
                  {[1, 2, 3, 4].map(g => {
                    const active = quakeTestForm.longPeriod === g;
                    const st = getLongPeriodStyleFromScheme(QUAKE_COLOR_SCHEMES[quakeColorScheme] || QUAKE_COLOR_SCHEMES.fill, g);
                    return (
                      <PressableButton
                        key={g}
                        type="button"
                        onClick={() => handleTestQuakeAction("patchForm", { longPeriod: g })}
                        style={{
                          display: "inline-flex", alignItems: "center", gap: 5,
                          padding: "5px 10px 5px 8px", borderRadius: 999, cursor: "pointer",
                          border: active ? `1.5px solid ${st.bg}` : "1.5px solid transparent",
                          background: active ? `${st.bg}33` : `rgba(${themeContextValue.tokens.ink},0.05)`,
                          fontSize: 11, fontWeight: 700,
                          color: active ? themeContextValue.tokens.text : themeContextValue.tokens.textSecondary,
                        }}
                      >
                        <span style={{ width: 8, height: 8, borderRadius: 999, background: st.bg, flexShrink: 0 }}/>
                        階級{g}
                      </PressableButton>
                    );
                  })}
                </div>
              </Glass>
            )}

            {/* 緊急地震速報テスト配信「地図をタップして震源を指定」中のバナー。
                震源は1点だけなので津波の予報区ピックと違って複数タップの積み上げは不要
                ─ タップした瞬間に確定し、自動的にモードを終える(MapCanvas側のクリック
                ハンドラ→handlePickEewEpicenterでeewEpicenterPickActiveをfalseに戻している)。
                ここでは「今からタップする」ことを案内し、途中でやめられるように
                キャンセルボタンだけ出す。 */}
            {eewEpicenterPickActive && (
              <Glass radius={22} style={{
                display: "flex", alignItems: "center", gap: 10,
                padding: "10px 12px",
                maxWidth: "calc(100vw - 32px)",
                animation: "appear 0.3s cubic-bezier(.25,1,.5,1)",
              }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: themeContextValue.tokens.text }}>
                  地図をタップして震源を指定
                </span>
                <PressableButton
                  type="button"
                  onClick={() => handleTestEewAction("cancelEpicenterPick")}
                  style={{
                    flexShrink: 0, padding: "6px 12px", borderRadius: 999, border: "none", cursor: "pointer",
                    background: `rgba(${themeContextValue.tokens.ink},0.08)`,
                    fontSize: 12, fontWeight: 700, color: themeContextValue.tokens.textSecondary,
                  }}
                >
                  キャンセル
                </PressableButton>
              </Glass>
            )}

            {/* 緊急地震速報連動シミュレーション中の表示。注意事項は載せず、状態(実データ遮断中)だけを小さく示す。 */}
            {hasLinkedShakeTest && (
              <Glass radius={18} style={{
                padding: "6px 12px",
                maxWidth: "calc(100vw - 32px)",
                animation: "appear 0.3s cubic-bezier(.25,1,.5,1)",
              }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: themeContextValue.tokens.text }}>
                  EEW連動中(実際の観測データは遮断中)
                </span>
              </Glass>
            )}

            {/* 地震検知テスト「地図をタップして震源を指定」中のバナー。EEWの震源ピックと同じ構成。 */}
            {shakeTestEpicenterPickActive && (
              <Glass radius={22} style={{
                display: "flex", alignItems: "center", gap: 10,
                padding: "10px 12px",
                maxWidth: "calc(100vw - 32px)",
                animation: "appear 0.3s cubic-bezier(.25,1,.5,1)",
              }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: themeContextValue.tokens.text }}>
                  地図をタップして震源を指定(地震検知テスト)
                </span>
                <PressableButton
                  type="button"
                  onClick={() => handleShakeTestAction("cancelEpicenterPick")}
                  style={{
                    flexShrink: 0, padding: "6px 12px", borderRadius: 999, border: "none", cursor: "pointer",
                    background: `rgba(${themeContextValue.tokens.ink},0.08)`,
                    fontSize: 12, fontWeight: 700, color: themeContextValue.tokens.textSecondary,
                  }}
                >
                  キャンセル
                </PressableButton>
              </Glass>
            )}

            {isTauri() && showRealtimeMapLayers && displayType !== "jma_s" && (
              <div style={{ marginBottom: -4, order: isWide ? 1 : 3 }}>
                <DisplayTypeBadge label={displayTypeChipLabel(displayType)}/>
              </div>
            )}
            {SUB_WINDOW && showSubClock && (
              <div style={{ marginBottom: -4, order: 2 }}>
                <SubWindowClock dataTime={realtimeDataTimeForMap}/>
              </div>
            )}
            {showRealtimeMapLayers && (
              <div style={{ order: isWide ? 3 : 1 }}>
                <RealtimeIntensityThresholdBar
                  threshold={realtimeIntensityThreshold}
                  onChangeThreshold={handleChangeRealtimeIntensityThreshold}
                  displayType={displayType}
                />
              </div>
            )}
          </div>
        )}

        {/* ── Layer 2: Glass UI（透明ガラスが地図に浮かぶ） ── */}

        {/* ボトムドック — ナビバーと地図レイヤーパネルをひとつのGlassに統合。
            レイヤーを開くと、このガラス自体の高さ・角丸が滑らかに変化し、
            ナビバーの内側からパネルが伸びて生まれてくるように見せる。
            広い画面(isWide)では、SideNavRail(タブ列)とBottomDockの中身を
            1つの共有Glassの中に並べて描画し、継ぎ目の無い1枚のガラスに
            見せる(BottomDock自身はisWideの時、自前のGlassを持たず透明な
            中身だけを返す)。 */}
        {/* ドックの下端より下(ホームインジケータ側の余白)は、地図を操作できないようにする。
            ドック自身のbottomと同じ値の高さの透明な帯で、地図へのタッチを受け止める。 */}
        {/* バージョン表記もこの帯の中に置く(帯はドックの下端より下の余白と同じ高さなので、
            端末ごとの余白の差に関わらず、ドックに隠れたり画面外に見切れたりしない)。
            縦向きは右寄せ、横向き(広い画面)は左寄せ。 */}
        <div
          aria-hidden="true"
          style={{
            position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 39,
            height: isWide ? 16 : (isStandalonePwa ? "max(0px, calc(env(safe-area-inset-bottom) - 10px))" : "calc(env(safe-area-inset-bottom) + 10px)"),
            touchAction: "none",
            display: "flex", alignItems: "center", boxSizing: "border-box",
            justifyContent: isWide ? "flex-start" : "flex-end",
            padding: isWide ? "0 0 0 40px" : "0 28px 0 0",
          }}
        >
          <span className="app-version-mark" style={{ color: `rgba(${themeContextValue.tokens.ink},0.32)` }}>v{APP_VERSION}</span>
        </div>
        {(!SUB_WINDOW || subSettingsOpen) && (<div style={isWide ? {
          position: "fixed",
          left: 12, top: 16, bottom: 16,
          zIndex: 40,
        } : {
          position: "absolute",
          bottom: isStandalonePwa
            ? "calc(env(safe-area-inset-bottom) - 10px)"
            : "calc(env(safe-area-inset-bottom) + 10px)",
          left: 0, right: 0,
          display: "flex", justifyContent: "center", alignItems: "flex-end",
          zIndex: 40, padding: "0 16px",
        }}>
          {isWide ? (
              <div style={{ height: "100%", animation: "appear 0.4s cubic-bezier(.25,1,.5,1) 0.1s backwards" }}>
                <Glass radius={tabPlacement === "corner" ? WIDE_PANEL_RADIUS_ATTACHED : 28} rimClip={tabPlacement === "corner" ? widePanelRimClip(CORNER_TAB_STACK_HEIGHT) : undefined} style={{ height: "100%" }}>
                  <div style={{ display: "flex", alignItems: "stretch", height: "100%" }}>
                    {tabPlacement !== "corner" && !SUB_WINDOW && (
                      <>
                        <div style={{ width: WIDE_RAIL_WIDTH, flexShrink: 0, position: "relative" }}>
                          <SideNavRail active={activeNav} onNav={handleNavTap} uiScale={wideUIScale}/>
                        </div>
                        <div style={{ width: 1, alignSelf: "stretch", background: `rgba(${tokens.ink},0.14)` }}/>
                      </>
                    )}
                    <Suspense fallback={null}>
                    <BottomDock
                      active={effectiveNav}
                      navActive={activeNav}
                      quakeViewMode={effectiveQuakeViewMode}
                      onQuakeViewModeChange={setQuakeViewMode}
                      onNav={handleNavTap}
                      hideNavBar={!!SUB_WINDOW}
                      navCollapseSignal={navCollapseSignal}
                      navDoubleTapSignal={navDoubleTapSignal}
                      layerOpen={layerOpen}
                      layers={layersForPanel}
                      onToggleLayer={toggleLayer}
                      onLayerOpenChange={setLayerOpen}
                      onCurrentLocationChange={setCurrentLocationPoint}
                      onNowcastChange={handleNowcastChange}
                      onPrecipChange={handlePrecipChange}
                      onWdistChange={handleWdistChange}
                      onAmedasChange={handleAmedasChange}
                      selectedAmedasStation={selectedAmedasStation}
                      onClearAmedasStation={handleClearAmedasStation}
                      onTyphoonChange={handleTyphoonChange}
                      onSelectTyphoon={handleSelectTyphoon}
                      selectedTyphoonInfo={selectedTyphoonInfo}
                      onClearSelectedTyphoon={handleClearSelectedTyphoon}
                      onSelectTyphoonDetail={handleSelectTyphoonCenter}
                      warningLevelMap={warningLevelMap}
                      warningAreaByRegioncode={warningAreaByRegioncode}
                      selectedWarningArea={selectedWarningArea}
                      onSelectWarningAreaFromList={handleSelectWarningAreaFromList}
                      onBackFromWarningArea={handleBackFromWarningArea}
                      onAlertLayerChange={handleAlertLayerChange}
                      onAlertModeChange={handleAlertModeChange}
                      onRiverLayerChange={handleRiverLayerChange}
                      selectedRiverStation={selectedRiverStation}
                      onSelectRiverStation={handleSelectRiverStation}
                      onChangeNowcastColorScheme={handleChangeNowcastColorScheme}
                      uiScale={wideUIScale}
                      quakes={effectiveQuakes}
                  quakeStatus={quakeStatus}
                  selectedQuakeId={quakeSelectionRelevantToCurrentView}
                  onSelectQuake={selectQuake}
                  tsunamis={effectiveTsunamis}
                  tsunamiStatus={tsunamiStatus}
                  tsunamiNotice={tsunamiNotice}
                  selectedTsunamiId={selectedTsunamiId}
                  onSelectTsunami={setSelectedTsunamiId}
                  isViewingPastTsunami={isViewingPastTsunami}
                  tsunamiHistory={tsunamiHistory}
                  onLoadMoreTsunamiHistory={loadMoreTsunamiHistory}
                  onTsunamiViewModeChange={setTsunamiViewModeTop}
                  tideStations={tideStationsWithGrade}
                  tideStationsStatus={tideStationsStatus}
                  selectedTideStationCode={selectedTideStationCode}
                  onSelectTideStation={setSelectedTideStationCode}
                  tideStationSelectSignal={tideStationSelectSignal}
                  tsunamiHeightByStation={tsunamiHeightByStationForDisplay}
                  tsunamiHeightTimeByStation={tsunamiHeightTimeByStationForDisplay}
                  tideObsByStation={tideObsByStation}
                  onLoadTideObs={loadTideObs}
                  onCausingQuakeChange={setCausingQuakeCard}
                  stationMarkersVisible={stationMarkersVisible}
                  onToggleStationMarkersVisible={() => setStationMarkersVisible(v => !v)}
                  tideStationMarkersVisible={tideStationMarkersVisible}
                  onToggleTideStationMarkersVisible={() => setTideStationMarkersVisible(v => !v)}
                  stationPoints={selectedQuakePoints}
                  onFocusStation={handleFocusStation}
                  maxZoom={mapMaxZoom}
                  onChangeMaxZoom={handleChangeMaxZoom}
                  onChangeQuakeColorScheme={handleChangeQuakeColorScheme}
                  estIntensityEnabled={estIntensityEnabled}
                  onChangeEstIntensityEnabled={handleChangeEstIntensityEnabled}
                  areaFillEnabled={areaFillEnabled}
                  onChangeAreaFillEnabled={handleChangeAreaFillEnabled}
                  cityFillZoom={cityFillZoom}
                  onChangeCityFillZoom={handleChangeCityFillZoom}
                  faultsEnabled={faultsEnabled}
                  onChangeFaultsEnabled={handleChangeFaultsEnabled}
                  plateBoundariesEnabled={plateBoundariesEnabled}
                  onChangePlateBoundariesEnabled={handleChangePlateBoundariesEnabled}
                  epicenterCirclesEnabled={epicenterCirclesEnabled}
                  onChangeEpicenterCirclesEnabled={handleChangeEpicenterCirclesEnabled}
                  boundaryLineColorId={boundaryLineColorId}
                  onChangeBoundaryLineColorId={handleChangeBoundaryLineColorId}
                  mapColorOverrides={mapColorOverrides}
                  onChangeMapColor={handleChangeMapColor}
                  onResetMapColor={handleResetMapColor}
                  onResetAllMapColors={handleResetAllMapColors}
                  quakeFetchLimit={quakeFetchLimit}
                  onChangeQuakeFetchLimit={handleChangeQuakeFetchLimit}
                  stationListDisplayMode={stationListDisplayMode}
                  onChangeStationListDisplayMode={handleChangeStationListDisplayMode}
                  experimentalFeaturesEnabled={experimentalFeaturesEnabled}
                  onChangeExperimentalFeaturesEnabled={handleChangeExperimentalFeaturesEnabled}
                  /* realtimeApiToken={realtimeApiToken} */
                  replayPlayer={replayPlayer}
                  /* onChangeRealtimeApiToken={updateRealtimeApiToken} */
                  realtimeRisingEnabled={realtimeRisingEnabled}
                  onChangeRealtimeRisingEnabled={handleChangeRealtimeRisingEnabled}
                  replayJmaColorEnabled={replayJmaColorEnabled}
                  onChangeReplayJmaColorEnabled={handleChangeReplayJmaColorEnabled}
                  replayPastQuakesEnabled={replayPastQuakesEnabled}
                  onChangeReplayPastQuakesEnabled={handleChangeReplayPastQuakesEnabled}
                  shakeDetectionEnabled={shakeDetectionEnabled}
                  onChangeShakeDetectionEnabled={handleChangeShakeDetectionEnabled}
                  weakArrayDetectionEnabled={weakArrayDetectionEnabled}
                  onChangeWeakArrayDetectionEnabled={handleChangeWeakArrayDetectionEnabled}
                  displayInsets={displayInsets}
                  onOpenDisplayAreaEditor={() => setDisplayAreaEditing(true)}
                  tabPlacement={tabPlacement}
                  onChangeTabPlacement={handleChangeTabPlacement}
                  shakeEventCardsEnabled={shakeEventCardsEnabled}
                  longPeriodEnabled={longPeriodEnabled}
                  quakeSource={quakeSource}
                  onChangeQuakeSource={handleChangeQuakeSource}
                  tsunamiNotice={tsunamiNotice}
                  onChangeLongPeriodEnabled={handleChangeLongPeriodEnabled}
                  onChangeShakeEventCardsEnabled={handleChangeShakeEventCardsEnabled}
                  cameraSettings={cameraSettings}
                  onChangeCameraSettings={handleChangeCameraSettings}
                  epicenterEstimationEnabled={epicenterEstimationEnabled}
                  onChangeEpicenterEstimationEnabled={handleChangeEpicenterEstimationEnabled}
                  gridDetectionEnabled={gridDetectionEnabled}
                  onChangeGridDetectionEnabled={handleChangeGridDetectionEnabled}
                  gridCellsVisible={gridCellsVisible}
                  detectedOutlineEnabled={detectedOutlineEnabled}
                  onChangeGridCellsVisible={handleChangeGridCellsVisible}
                  onChangeDetectedOutlineEnabled={handleChangeDetectedOutlineEnabled}
                  cmtFetchSources={cmtFetchSources}
                  onChangeCmtFetchSources={handleChangeCmtFetchSources}
                  showLowConfidenceEstimates={showLowConfidenceEstimates}
                  onChangeShowLowConfidenceEstimates={handleChangeShowLowConfidenceEstimates}
                  shakeEvents={shakeEvents}
                  realtimeDataTime={realtimeDataTimeForMap}
                  testTsunami={testTsunami}
                  onBroadcastTestTsunami={broadcastTestTsunami}
                  onCancelTestTsunami={cancelTestTsunami}
                  onClearTestTsunami={clearTestTsunami}
                  wolfxTsunamiSampleKey={wolfxTsunamiSample?.key ?? null}
                  onSelectWolfxTsunamiSample={selectWolfxTsunamiSample}
                  testEews={testEews}
                  onTestEewAction={handleTestEewAction}
                  eewTestForm={eewTestForm}
                  eewEpicenterPickActive={eewEpicenterPickActive}
                  eews={displayedEews}
                  eewIssued={eewActive}
                  eewDetailOpen={displayedEewDetailOpen}
                  eewOpenSignal={eewOpenSignal}
                  onOpenEewDetail={() => { setEewDetailOpen(true); setEewOpenSignal(s => s + 1); }}
                  onCloseEewDetail={() => setEewDetailOpen(false)}
                  testQuakes={testQuakes}
                  onTestQuakeAction={handleTestQuakeAction}
                  quakeTestForm={quakeTestForm}
                  quakeEpicenterPickActive={quakeEpicenterPickActive}
                  quakeLpPickActive={quakeLpPickActive}
                  quakeMapViewMode={effectiveMapViewMode} onSetQuakeMapViewMode={setQuakeMapViewMode}
                  quakeTestAutoPlaying={quakeTestAutoPlaying}
                  shakeTests={shakeTests}
                  onShakeTestAction={handleShakeTestAction}
                  shakeTestForm={shakeTestForm}
                  shakeTestEpicenterPickActive={shakeTestEpicenterPickActive}
                  shakeTestEewLink={shakeTestEewLink}
                  epicenterEstimates={epicenterEstimates}
                  tsunamiAreaPickActive={tsunamiAreaPickActive}
                  onStartTsunamiAreaPick={startTsunamiAreaPick}
                  pickedTsunamiAreas={pickedTsunamiAreas}
                  onRemoveTsunamiAreaPick={removeTsunamiAreaPick}
                  onCycleTsunamiAreaGrade={cycleTsunamiAreaGrade}
                  pickedTsunamiHeights={pickedTsunamiHeights}
                  onChangeTsunamiHeightPick={changeTsunamiHeightPick}
                  onRemoveTsunamiHeightPick={removeTsunamiHeightPick}
                  candidateHeightStations={candidateHeightStations}
                  onAddTsunamiHeightPick={addTsunamiHeightPick}
                  stations={stations}
                  searchQuake={searchQuakeWithLp}
                  onFoundSearchQuake={setSearchQuake}
                  onEpicenterPointsChange={setEpicenterPoints}
                  onEpicenterLoadingChange={setEpicenterLoading}
                  mapSelectSignal={mapSelectSignal}
                />
                    </Suspense>
              </div>
            </Glass>
              {/* タブボタンを「フローティングの右上」に出す設定: パネルの右辺につなげて(右上に)縦並びで置く。 */}
              {tabPlacement === "corner" && (
                <>
                  {/* パネルの右辺にぴったりつなげる(上端も揃え、パネルの右上の角はタブ群と一体になる)。 */}
                  <CornerTabButtons
                    active={activeNav}
                    onNav={handleNavTap}
                    radius={CORNER_TAB_ATTACHED_RADIUS}
                    rimClip={CORNER_TAB_RIM_CLIP_WIDE}
                    style={{ position: "absolute", left: "100%", top: 0 }}
                  />
                  {/* 接合部の内側の角を、なめらかにつなぐ。 */}
                  <CornerTabFillet style={{ position: "absolute", left: "100%", top: CORNER_TAB_STACK_HEIGHT }}/>
                </>
              )}
              </div>
          ) : (
            <Suspense fallback={null}>
            <BottomDock
              active={effectiveNav}
              navActive={activeNav}
              quakeViewMode={effectiveQuakeViewMode}
              onQuakeViewModeChange={setQuakeViewMode}
              onNav={handleNavTap}
              hideNavBar={!!SUB_WINDOW}
              navCollapseSignal={navCollapseSignal}
              navDoubleTapSignal={navDoubleTapSignal}
              layerOpen={layerOpen}
              layers={layersForPanel}
              onToggleLayer={toggleLayer}
              onLayerOpenChange={setLayerOpen}
              onCurrentLocationChange={setCurrentLocationPoint}
              onNowcastChange={handleNowcastChange}
              onPrecipChange={handlePrecipChange}
              onWdistChange={handleWdistChange}
                      onAmedasChange={handleAmedasChange}
                      selectedAmedasStation={selectedAmedasStation}
                      onClearAmedasStation={handleClearAmedasStation}
              onTyphoonChange={handleTyphoonChange}
              onSelectTyphoon={handleSelectTyphoon}
              selectedTyphoonInfo={selectedTyphoonInfo}
              onClearSelectedTyphoon={handleClearSelectedTyphoon}
              onSelectTyphoonDetail={handleSelectTyphoonCenter}
              warningLevelMap={warningLevelMap}
              warningAreaByRegioncode={warningAreaByRegioncode}
              selectedWarningArea={selectedWarningArea}
              onSelectWarningAreaFromList={handleSelectWarningAreaFromList}
              onBackFromWarningArea={handleBackFromWarningArea}
              onAlertLayerChange={handleAlertLayerChange}
              onAlertModeChange={handleAlertModeChange}
              onRiverLayerChange={handleRiverLayerChange}
              selectedRiverStation={selectedRiverStation}
              onSelectRiverStation={handleSelectRiverStation}
              onChangeNowcastColorScheme={handleChangeNowcastColorScheme}
              quakes={effectiveQuakes}
              quakeStatus={quakeStatus}
              selectedQuakeId={quakeSelectionRelevantToCurrentView}
              onSelectQuake={selectQuake}
              tsunamis={effectiveTsunamis}
              tsunamiStatus={tsunamiStatus}
              tsunamiNotice={tsunamiNotice}
              selectedTsunamiId={selectedTsunamiId}
              onSelectTsunami={setSelectedTsunamiId}
              isViewingPastTsunami={isViewingPastTsunami}
              tsunamiHistory={tsunamiHistory}
              onLoadMoreTsunamiHistory={loadMoreTsunamiHistory}
              onTsunamiViewModeChange={setTsunamiViewModeTop}
              tideStations={tideStationsWithGrade}
              tideStationsStatus={tideStationsStatus}
              selectedTideStationCode={selectedTideStationCode}
              onSelectTideStation={setSelectedTideStationCode}
              tideStationSelectSignal={tideStationSelectSignal}
              tsunamiHeightByStation={tsunamiHeightByStationForDisplay}
              tsunamiHeightTimeByStation={tsunamiHeightTimeByStationForDisplay}
              tideObsByStation={tideObsByStation}
              onLoadTideObs={loadTideObs}
              onCausingQuakeChange={setCausingQuakeCard}
              stationMarkersVisible={stationMarkersVisible}
              onToggleStationMarkersVisible={() => setStationMarkersVisible(v => !v)}
              tideStationMarkersVisible={tideStationMarkersVisible}
              onToggleTideStationMarkersVisible={() => setTideStationMarkersVisible(v => !v)}
              stationPoints={selectedQuakePoints}
              onFocusStation={handleFocusStation}
                  maxZoom={mapMaxZoom}
                  onChangeMaxZoom={handleChangeMaxZoom}
              onChangeQuakeColorScheme={handleChangeQuakeColorScheme}
              estIntensityEnabled={estIntensityEnabled}
              onChangeEstIntensityEnabled={handleChangeEstIntensityEnabled}
              areaFillEnabled={areaFillEnabled}
              onChangeAreaFillEnabled={handleChangeAreaFillEnabled}
              cityFillZoom={cityFillZoom}
              onChangeCityFillZoom={handleChangeCityFillZoom}
              faultsEnabled={faultsEnabled}
              onChangeFaultsEnabled={handleChangeFaultsEnabled}
              plateBoundariesEnabled={plateBoundariesEnabled}
              onChangePlateBoundariesEnabled={handleChangePlateBoundariesEnabled}
              epicenterCirclesEnabled={epicenterCirclesEnabled}
              onChangeEpicenterCirclesEnabled={handleChangeEpicenterCirclesEnabled}
              boundaryLineColorId={boundaryLineColorId}
              onChangeBoundaryLineColorId={handleChangeBoundaryLineColorId}
              mapColorOverrides={mapColorOverrides}
              onChangeMapColor={handleChangeMapColor}
              onResetMapColor={handleResetMapColor}
              onResetAllMapColors={handleResetAllMapColors}
              quakeFetchLimit={quakeFetchLimit}
              onChangeQuakeFetchLimit={handleChangeQuakeFetchLimit}
              stationListDisplayMode={stationListDisplayMode}
              onChangeStationListDisplayMode={handleChangeStationListDisplayMode}
              experimentalFeaturesEnabled={experimentalFeaturesEnabled}
              onChangeExperimentalFeaturesEnabled={handleChangeExperimentalFeaturesEnabled}
              /* realtimeApiToken={realtimeApiToken} */
              replayPlayer={replayPlayer}
              /* onChangeRealtimeApiToken={updateRealtimeApiToken} */
              realtimeRisingEnabled={realtimeRisingEnabled}
              onChangeRealtimeRisingEnabled={handleChangeRealtimeRisingEnabled}
              replayJmaColorEnabled={replayJmaColorEnabled}
              onChangeReplayJmaColorEnabled={handleChangeReplayJmaColorEnabled}
              replayPastQuakesEnabled={replayPastQuakesEnabled}
              onChangeReplayPastQuakesEnabled={handleChangeReplayPastQuakesEnabled}
              shakeDetectionEnabled={shakeDetectionEnabled}
              onChangeShakeDetectionEnabled={handleChangeShakeDetectionEnabled}
              weakArrayDetectionEnabled={weakArrayDetectionEnabled}
              onChangeWeakArrayDetectionEnabled={handleChangeWeakArrayDetectionEnabled}
              displayInsets={displayInsets}
              onOpenDisplayAreaEditor={() => setDisplayAreaEditing(true)}
              tabPlacement={tabPlacement}
              onChangeTabPlacement={handleChangeTabPlacement}
              shakeEventCardsEnabled={shakeEventCardsEnabled}
              longPeriodEnabled={longPeriodEnabled}
              quakeSource={quakeSource}
              onChangeQuakeSource={handleChangeQuakeSource}
              onChangeLongPeriodEnabled={handleChangeLongPeriodEnabled}
              onChangeShakeEventCardsEnabled={handleChangeShakeEventCardsEnabled}
              cameraSettings={cameraSettings}
              onChangeCameraSettings={handleChangeCameraSettings}
              epicenterEstimationEnabled={epicenterEstimationEnabled}
              onChangeEpicenterEstimationEnabled={handleChangeEpicenterEstimationEnabled}
              gridDetectionEnabled={gridDetectionEnabled}
              onChangeGridDetectionEnabled={handleChangeGridDetectionEnabled}
              gridCellsVisible={gridCellsVisible}
              detectedOutlineEnabled={detectedOutlineEnabled}
              onChangeGridCellsVisible={handleChangeGridCellsVisible}
              onChangeDetectedOutlineEnabled={handleChangeDetectedOutlineEnabled}
              cmtFetchSources={cmtFetchSources}
              onChangeCmtFetchSources={handleChangeCmtFetchSources}
              showLowConfidenceEstimates={showLowConfidenceEstimates}
              onChangeShowLowConfidenceEstimates={handleChangeShowLowConfidenceEstimates}
              shakeEvents={shakeEvents}
              realtimeDataTime={realtimeDataTimeForMap}
              testTsunami={testTsunami}
              onBroadcastTestTsunami={broadcastTestTsunami}
              onCancelTestTsunami={cancelTestTsunami}
              onClearTestTsunami={clearTestTsunami}
              wolfxTsunamiSampleKey={wolfxTsunamiSample?.key ?? null}
              onSelectWolfxTsunamiSample={selectWolfxTsunamiSample}
              testEews={testEews}
              onTestEewAction={handleTestEewAction}
              eewTestForm={eewTestForm}
              eewEpicenterPickActive={eewEpicenterPickActive}
              eews={displayedEews}
              eewIssued={eewActive}
              eewDetailOpen={displayedEewDetailOpen}
              eewOpenSignal={eewOpenSignal}
              onOpenEewDetail={() => { setEewDetailOpen(true); setEewOpenSignal(s => s + 1); }}
              onCloseEewDetail={() => setEewDetailOpen(false)}
              testQuakes={testQuakes}
              onTestQuakeAction={handleTestQuakeAction}
              quakeTestForm={quakeTestForm}
              quakeEpicenterPickActive={quakeEpicenterPickActive}
              quakeLpPickActive={quakeLpPickActive}
              quakeMapViewMode={effectiveMapViewMode} onSetQuakeMapViewMode={setQuakeMapViewMode}
              quakeTestAutoPlaying={quakeTestAutoPlaying}
              shakeTests={shakeTests}
              onShakeTestAction={handleShakeTestAction}
              shakeTestForm={shakeTestForm}
              shakeTestEpicenterPickActive={shakeTestEpicenterPickActive}
              shakeTestEewLink={shakeTestEewLink}
              epicenterEstimates={epicenterEstimates}
              tsunamiAreaPickActive={tsunamiAreaPickActive}
              onStartTsunamiAreaPick={startTsunamiAreaPick}
              pickedTsunamiAreas={pickedTsunamiAreas}
              onRemoveTsunamiAreaPick={removeTsunamiAreaPick}
              onCycleTsunamiAreaGrade={cycleTsunamiAreaGrade}
              pickedTsunamiHeights={pickedTsunamiHeights}
              onChangeTsunamiHeightPick={changeTsunamiHeightPick}
              onRemoveTsunamiHeightPick={removeTsunamiHeightPick}
              candidateHeightStations={candidateHeightStations}
              onAddTsunamiHeightPick={addTsunamiHeightPick}
              stations={stations}
              searchQuake={searchQuakeWithLp}
              onFoundSearchQuake={setSearchQuake}
              onEpicenterPointsChange={setEpicenterPoints}
              onEpicenterLoadingChange={setEpicenterLoading}
              mapSelectSignal={mapSelectSignal}
            />
            </Suspense>
          )}
        </div>)}

      </div>

    </NowcastColorSchemeContext.Provider>
    </LongPeriodContext.Provider>
    </QuakeColorSchemeContext.Provider>
    </GlassOpaqueContext.Provider>
    </ThemeContext.Provider>
  );
}

/* ─────────────────────────────────────────────────────
   APP WRAPPER
   Windows版(Tauri)では、規約への同意が済むまで本体(AppMain)を
   マウントしない。以前は同意画面の裏で地図・各種フィードまで起動して
   おり、同意画面の時点でも重く、メモリも本体並みに使っていた。
   Web版は従来どおり本体の上に同意画面を重ねる。
   ───────────────────────────────────────────────────── */
export default function App() {
  const [consent, setConsent] = useState(loadStoredConsent);
  const themeModePref = loadStoredThemeModePref();
  const systemThemeMode = useSystemThemeMode();
  const themeMode = themeModePref === "system" ? systemThemeMode : themeModePref;
  const tokens = THEME_TOKENS[themeMode] || THEME_TOKENS.dark;

  function handleAgreeConsent(nextConsent) {
    setConsent(nextConsent);
    saveConsent(nextConsent);
  }

  // 同意文書は先読みしておく(タブ切り替え・設定画面での再読を待たせない)。
  useEffect(() => {
    CONSENT_DOCS.forEach(doc => { loadMarkdownFile(doc.fileName).catch(() => {}); });
  }, []);

  if (isTauri() && !isConsentUpToDate(consent)) {
    return (
      <ThemeContext.Provider value={{ tokens, mode: themeMode }}>
        <GlobalStyles tokens={tokens}/>
        <ConsentGate storedConsent={consent} onAgree={handleAgreeConsent}/>
      </ThemeContext.Provider>
    );
  }

  return <AppMain consent={consent} onAgreeConsent={handleAgreeConsent}/>;
}
