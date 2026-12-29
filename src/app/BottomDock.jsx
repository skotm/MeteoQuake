import { useLogicalViewport } from "./viewportScale";
import { useCallback, useContext, useRef, useState, useEffect, useLayoutEffect, useMemo, Fragment, lazy, Suspense } from "react";
import { createPortal } from "react-dom";
import { EMPTY_EQDB_LIST, buildEqdbQuakeCard, fetchEqdbEventCached, fetchEqdbSearch, shouldShowNearbyQuakeButton } from "./eqdb";
import { ThemeContext, touchGlassBackdropFilter } from "./theme";
import { Glass, GlassOpaqueContext, PressableButton } from "./glass";
import { useIsWideLayout } from "./layoutHooks";
import { QUAKE_COLOR_SCHEMES, QuakeColorSchemeContext } from "./colorSchemes";
import { dedupeTsunamiList } from "./tsunamiData";
import { loadGeoData } from "./mapDataLoaders";
import { findCausingQuakeFromP2p } from "./quakeCards";
import { resolveStationPoints } from "./stations";
import { NearbyQuakesPanel, QuakeListRow, QuakeListToolbar, QuakeSearchPanel, TSUNAMI_TOOLBAR_ITEMS, defaultEqdbDateRange } from "./quakeSearchUi";
import { CORNER_TAB_ATTACHED_RADIUS_PORTRAIT, CORNER_TAB_SIZE, CORNER_TAB_PAD, CORNER_TAB_FILLET, CORNER_TAB_RIM_CLIP_PORTRAIT, CORNER_TAB_ROW_HEIGHT, CORNER_TAB_STACK_HEIGHT, CornerTabButtons, CornerTabFillet, NAV_ICONS, WIDE_PANEL_RADIUS_ATTACHED, portraitPanelRimClip, useSnapDrag } from "./navUi";
import { NAV } from "./navigation";
import { HamburgerExpandButton, HamburgerLayer } from "./hamburgerUi";
import { HAM_NOTICE_MS, HAM_TOP_GAP, detectNewActiveEew } from "./hamburgerLayout";
import { BackToListButton, RealtimeDataTimeBadge, SearchFabButton, ShakeEventCard, ShakeTestRunningBadge, StationMarkerToggleButton } from "./mapOverlayUi";
import { EewDetailFloatingCard, EewFabButton } from "./eewUi";
import { LongPeriodCard, PanelDragHandoffCard, QuakeDetailCard, QuakeMapViewToggle, QuakeMechDetailPanel, QuakeMessageCard, StationMetricList, StationPointsList } from "./quakeDetailUi";
import { hasStationMetric } from "./stationMetric";
import { TsunamiTabBody } from "./tsunamiTideUi";
import { SettingsBody } from "./SettingsBody";
import { derivePrefFromEewAreaName } from "./eewUi";
import { fastDist2 } from "./geo";
import { shouldShowMechanismButton } from "./cmt";
import { NowcastColorSchemeContext, formatWdistFrameLabel, loadNowcastFrames, loadPrecipFrames, nowcastValidtimeToMs, loadStoredTyphoonForecastInterval, loadWdistFrames, nowcastNearestIndexToNow, saveTyphoonForecastInterval } from "./weather/nowcast";
import { fetchActiveTyphoonExists, fetchTyphoonData } from "./weather/typhoon";
import { fetchAreaTimeSeries, fetchCurrentLocationForecast } from "./weather/location";
import { findMunicipalityAtPoint, groupMunicipalitiesByKana, loadWarningAreaMunicipalities } from "./warnings";
import { AlertMenuFloating, WeatherMenuFloating } from "./weatherPanels";
import { loadRiskFrames, loadRiverOverview, formatRiskFrameLabel } from "./weather/risk";
import { RiverStationDetailCard, WarningAreaDetailCard, WarningAreaListPanel } from "./warningPanels";
import { TyphoonDetailCard, TyphoonListPanel } from "./TyphoonPanel";
import { WeatherLocationPanel } from "./WeatherLocationPanel";
import { startVisiblePolling } from "./visiblePolling";
import { getTileStatus, prefetchAllowed, subscribeTileStatus } from "./weather/tileFetch";
import { AMEDAS_ELEMENTS, buildAmedasFrames, buildAmedasGeoJson, floorToHourMs, loadAmedasFrame, loadAmedasLatestMs, loadAmedasTable, loadStoredAmedasChartRange, loadStoredAmedasSliderRange, saveAmedasChartRange, saveAmedasSliderRange } from "./weather/amedas";
import { AmedasDetailPanel, AmedasTimeSlider } from "./amedasUi";
import { NowcastTimeSlider, PrecipTimeSlider } from "./weatherLegends";
// デバッグ表示パネルはONにしたときだけ読み込む。
const DebugPanel = lazy(() => import("./debugInspector"));
const DebugEdgeList = lazy(() => import("./debugInspector").then(m => ({ default: m.DebugEdgeList })));


/* ─────────────────────────────────────────────────────
   BOTTOM DOCK
   ナビバーと地図レイヤーパネルを「ひとつの液体ガラス」として統合する。
   分割した2枚のGlassを並べるのではなく、単一のGlass表面の
   高さ・角丸だけを変化させることで、ナビバーのガラス素材そのものが
   下から上へ伸びて、内側からパネルが生まれてくるように見せる。

   - 高さ: useSnapDrag により、低(閉)・中・中高・中中高・高(従来の全開)・全画面の
     4段階のスナップ位置のどれかに固定される。先頭の白いハンドルを
     ドラッグすると、指の動きにリアルタイムで追従し、離した位置に
     最も近いスナップへ収まる。画面上部近くまで引き上げ続けると、
     そのまま画面いっぱいに広がる「全画面」状態まで連続的に伸びる。
   - 角丸: 高さの開き具合に応じて連続的に補間する。閉時は四隅とも
     ナビバー本来のピル(33px)、開くにつれて上だけ26pxへ柔らかく変化。
     999pxのような巨大な値は使わない(箱のサイズを超えてクランプされ、
     歪な円形になるのを防ぐため)。
   ───────────────────────────────────────────────────── */
export function BottomDock({
  // active は「実際に表示している内容」(地震タブのバーが「リアルタイム」の間は"realtime")、
  // navActive はナビ行でハイライトするタブ(リアルタイムでも"quake")。
  // quakeViewMode("realtime" | "search")はApp側で保持する。
  // 気象タブ(雨雲レーダー・降水量・天気分布・台風・地点の天気予報)用。App側(地図レイヤー)へ伝えるコールバック。
  onCurrentLocationChange, onNowcastChange, onPrecipChange, onWdistChange, onAmedasChange, selectedAmedasStation = null, onClearAmedasStation, onTyphoonChange,
  onSelectTyphoon, selectedTyphoonInfo, onClearSelectedTyphoon, onSelectTyphoonDetail,
  // 警報タブ(警報・注意報、キキクル、河川水位)用。
  warningLevelMap = {}, warningAreaByRegioncode = {}, selectedWarningArea, onSelectWarningAreaFromList, onBackFromWarningArea,
  onAlertLayerChange, onAlertModeChange, onRiverLayerChange, selectedRiverStation = null, onSelectRiverStation,
  active, navActive = active, quakeViewMode, onQuakeViewModeChange, onNav, navCollapseSignal, navDoubleTapSignal, layerOpen, layers, onToggleLayer, onLayerOpenChange,
  quakes, quakeStatus, selectedQuakeId, onSelectQuake, stationPoints = [], onFocusStation, maxZoom, onChangeMaxZoom,
  tsunamis = [], tsunamiStatus = "loading", selectedTsunamiId, onSelectTsunami,
  isViewingPastTsunami = false,
  tsunamiHistory, onLoadMoreTsunamiHistory, onCausingQuakeChange,
  onTsunamiViewModeChange,
  tideStations = EMPTY_EQDB_LIST, tideStationsStatus = "idle",
  selectedTideStationCode, onSelectTideStation, tideObsByStation = {}, onLoadTideObs,
  tideStationSelectSignal, tsunamiHeightByStation = {}, tsunamiHeightTimeByStation = {},
  stationMarkersVisible = true, onToggleStationMarkersVisible,
  tideStationMarkersVisible = true, onToggleTideStationMarkersVisible,
  onChangeQuakeColorScheme,
  onChangeNowcastColorScheme,
  estIntensityEnabled, onChangeEstIntensityEnabled,
  areaFillEnabled, onChangeAreaFillEnabled,
  cityFillZoom, onChangeCityFillZoom,
  faultsEnabled, onChangeFaultsEnabled,
  plateBoundariesEnabled, onChangePlateBoundariesEnabled,
  epicenterCirclesEnabled, onChangeEpicenterCirclesEnabled,
  boundaryLineColorId, onChangeBoundaryLineColorId,
  mapColorOverrides, onChangeMapColor, onResetMapColor, onResetAllMapColors,
  quakeFetchLimit, onChangeQuakeFetchLimit,
  stationListDisplayMode, onChangeStationListDisplayMode,
  experimentalFeaturesEnabled, onChangeExperimentalFeaturesEnabled,
  debugInspectorEnabled = false, onChangeDebugInspectorEnabled = () => {},
  debugDisplayMode = "both", onChangeDebugDisplayMode = () => {},
  debugSelectedId = null, onDebugSelect = () => {},
  // realtimeApiToken, onChangeRealtimeApiToken, // 【廃止】APIトークン入力機能廃止に伴いコメントアウト
  replayPlayer,
  realtimeRisingEnabled, onChangeRealtimeRisingEnabled,
  replayJmaColorEnabled, onChangeReplayJmaColorEnabled,
  replayPastQuakesEnabled, onChangeReplayPastQuakesEnabled,
  shakeDetectionEnabled, onChangeShakeDetectionEnabled,
  weakArrayDetectionEnabled, onChangeWeakArrayDetectionEnabled,
  shakeEventCardsEnabled = true, onChangeShakeEventCardsEnabled,
  longPeriodEnabled = true, onChangeLongPeriodEnabled,
  quakeSource = "p2p", onChangeQuakeSource,
  tsunamiNotice = null,
  displayInsets, onOpenDisplayAreaEditor,
  tabPlacement = "slide", onChangeTabPlacement,
  cameraSettings, onChangeCameraSettings,
  epicenterEstimationEnabled, onChangeEpicenterEstimationEnabled,
  gridDetectionEnabled, onChangeGridDetectionEnabled, gridCellsVisible, onChangeGridCellsVisible, detectedOutlineEnabled, onChangeDetectedOutlineEnabled,
  cmtFetchSources = { jma: true, usgs: true }, onChangeCmtFetchSources,
  showLowConfidenceEstimates, onChangeShowLowConfidenceEstimates,
  shakeEvents = EMPTY_EQDB_LIST,
  realtimeDataTime,
  testTsunami, onBroadcastTestTsunami, onCancelTestTsunami, onClearTestTsunami,
  wolfxTsunamiSampleKey = null, onSelectWolfxTsunamiSample,
  testEews = EMPTY_EQDB_LIST, onTestEewAction,
  eewTestForm, eewEpicenterPickActive,
  testQuakes, onTestQuakeAction, quakeTestForm, quakeEpicenterPickActive, quakeLpPickActive, quakeMapViewMode = "intensity", onSetQuakeMapViewMode, quakeTestAutoPlaying,
  shakeTests, onShakeTestAction, shakeTestForm, shakeTestEpicenterPickActive, shakeTestEewLink,
  epicenterEstimates,
  eews = EMPTY_EQDB_LIST, eewIssued = false, eewDetailOpen, eewOpenSignal, onOpenEewDetail, onCloseEewDetail,
  tsunamiAreaPickActive, onStartTsunamiAreaPick, pickedTsunamiAreas,
  onRemoveTsunamiAreaPick, onCycleTsunamiAreaGrade,
  pickedTsunamiHeights, onChangeTsunamiHeightPick, onRemoveTsunamiHeightPick,
  candidateHeightStations, onAddTsunamiHeightPick,
  stations, searchQuake, onFoundSearchQuake,
  onEpicenterPointsChange,
  onEpicenterLoadingChange,
  mapSelectSignal,
  uiScale = 1,
}) {
  const { tokens, mode } = useContext(ThemeContext);
  const { opaque: glassOpaque } = useContext(GlassOpaqueContext);

  const HANDLE_HEIGHT = 18; // ハンドル行の固定高さ(スクロールに巻き込まれず常に上部に固定)。
                            // 津波タブでは直下のQuakeListToolbarが縦ドラッグをこのハンドルへ
                            // 引き渡す(onHandoffToPanelDrag)ため、ハンドル自体を広げる必要はない。
  const isWide = useIsWideLayout(); // 横画面スマホ・タブレット・PCなどの広い画面かどうか
  const scrollRef = useRef(null);

  // 一覧⇄検索の切り替えや地震の選択/選択解除など、表示中身が切り替わって
  // scrollRef自体がkeyごと作り直される直前に呼ぶ。「勢いよくスクロールした
  // 直後に切り替える」と、iOSの慣性スクロール(フリック後の減速アニメーション)が
  // 古い要素に対してまだ動いている場合があり、key変更によるDOM要素の作り直しが
  // 1フレーム遅れるだけでも新しい要素側に慣性が乗り移って見えることがあるため、
  // 切り替えの直前にoverflowをhiddenにして慣性スクロールを即座に断ち切っておく
  // (新しい要素はstyle指定で改めてoverflow: autoになるので支障はない)。
  function killScrollMomentum() {
    // overflowをhidden→autoと切り替えて慣性スクロールを断ち切る方式は、
    // iOS Safariでボタン要素(地震一覧の各行など)がスクロールをまったく
    // 受け付けなくなる不具合の原因になっていたため廃止した。
    // スクロール位置の復元はuseLayoutEffect側でscrollTopを直接設定するだけで
    // 十分実用上問題なく、慣性も自然に収まる。
  }

  const colorSchemeId = useContext(QuakeColorSchemeContext);
  const colorScheme = QUAKE_COLOR_SCHEMES[colorSchemeId] || QUAKE_COLOR_SCHEMES.fill;

  // 設定タブ内の階層メニューの現在地。[] = トップメニュー、["quake"] = 地震カテゴリの
  // メニュー、["quake","colorScheme"] = 震度配色の中身、のようにパスで表現する。
  // 設定タブ以外に移動したら、次に開いた時は必ずトップメニューから始まるようにリセットする。
  const [settingsPath, setSettingsPath] = useState([]);
  useEffect(() => {
    if (active !== "settings") setSettingsPath([]);
  }, [active]);

  // 設定内の画面を切り替えるたびに、スクロール位置(共有の1本のscrollRef)を
  // 先頭へ戻す。そうしないと、例えば「利用規約」を下までスクロールした状態で
  // 「注意事項」に切り替えた時、同じスクロール位置が引き継がれてしまう。
  function handleSettingsNavigate(nextPath) {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setSettingsPath(nextPath);
  }

  // 横画面(isWide)では、戻るボタンをガラスの外に浮かせて表示するため、
  // パネル本体(GlassOrPlainの中身)の画面上の位置を測っておく。
  const wideContentRef = useRef(null);
  const [wideAnchorRect, setWideAnchorRect] = useState(null);
  useLayoutEffect(() => {
    if (!isWide) { setWideAnchorRect(null); return; }
    const update = () => {
      if (wideContentRef.current) setWideAnchorRect(wideContentRef.current.getBoundingClientRect());
    };
    update();
    window.addEventListener("resize", update);
    const ro = typeof ResizeObserver !== "undefined" && wideContentRef.current
      ? new ResizeObserver(update) : null;
    if (ro && wideContentRef.current) ro.observe(wideContentRef.current);
    // 出現アニメーション(transform)中に測ると上端がずれるため、落ち着いた頃にも測り直す。
    const timers = [120, 350, 700].map(ms => setTimeout(update, ms));
    return () => {
      window.removeEventListener("resize", update);
      if (ro) ro.disconnect();
      timers.forEach(clearTimeout);
    };
  }, [isWide, active, selectedQuakeId, settingsPath]);

  // 地震タブの表示モード。"realtime" = リアルタイム(強震モニタ・緊急地震速報・地震リスト)、
  // "search" = 気象庁 震度データベースを検索するUI(リアルタイム上の虫眼鏡ボタンから開く)。
  // 「地震一覧」タブはリアルタイムに統合したため廃止した。
  // タブを離れたら次に開いた時は必ず「リアルタイム」から始まるようにリセットする。
  // ただし、検索結果から地震を選択して詳細カードを表示している間に他のタブへ
  // 移動した場合はリセットしない。ここでリセットしてしまうと、タブを行き来して
  // 地震タブに戻ってきた時点では detail カードがそのまま表示され続けるため
  // 気づきにくいが、その後「戻る」を押した瞬間にquakeViewModeが既に"realtime"に
  // 書き換わっており、本来戻るべき検索結果ではなくリアルタイムに戻ってしまう
  // (=検索経由で選択→他タブ→戻る→「戻る」ボタンでリアルタイムになる不具合)。
  // quakeViewMode は App 側の state。
  const setQuakeViewMode = onQuakeViewModeChange;
  const nowcastColorSchemeId = useContext(NowcastColorSchemeContext);
  useEffect(() => {
    if (active !== "quake" && active !== "realtime" && selectedQuakeId == null && quakeViewMode === "search") {
      setQuakeViewMode("realtime");
    }
  }, [active, selectedQuakeId, quakeViewMode]);

  // 気象タブの表示内容は常に「地点」の中身(WeatherLocationPanel)のみ。
  // 以前あった「地点」⇄「一覧」の上部切り替えバーは廃止した(雨雲レーダーは
  // 下のweatherMenuOpenのフローティングボタンから、気象タブにいる間いつでも
  // 開けるようにしたため、モードを分ける必要が無くなった)。

  // 雨雲レーダー等のメニュー(右下に浮かぶ、展開式のフローティングボタン)の
  // 開閉状態。気象タブにいる間はいつでも出しておき、タブを離れたら閉じておく。
  const [weatherMenuOpen, setWeatherMenuOpen] = useState(true);
  useEffect(() => {
    // 気象タブに入るたびに開いた状態にする(離れたら閉じる)。マウント時点の
    // activeが最初から"weather"とは限らない(既定タブは別にある)ため、
    // 初期値をtrueにしただけでは、このeffectが最初に走った時点で
    // すぐfalseに上書きされてしまっていた。
    setWeatherMenuOpen(active === "weather");
  }, [active]);

  /* ─────────────────────────────────────────────────────
     雨雲レーダー(高解像度降水ナウキャスト)。ONにするたびに実況+予測の時刻
     一覧を取り直し、デフォルトは最新の実況コマを表示する。JMAのナウキャストは
     5分おきに更新されるため、表示中も5分おきに一覧を取り直して追従させる
     (これが無いと、開きっぱなしで放置した時にスライダーの時刻表示が実際の
     時刻からどんどんずれていってしまう)。ONの間だけApp側(地図の雨雲レイヤー
     表示用)に現在のコマを伝える。
     ───────────────────────────────────────────────────── */
  const [nowcastEnabled, setNowcastEnabled] = useState(false);
  const [nowcastFrames, setNowcastFrames] = useState(null); // null=未読込
  const [nowcastFrameIndex, setNowcastFrameIndex] = useState(null);
  const [nowcastLoadError, setNowcastLoadError] = useState(false);
  // 一覧の再取得時、直前に選んでいたコマを引き継ぐために使う(effectの
  // 依存配列にnowcastFrames/nowcastFrameIndexを入れると再取得タイマーが
  // 毎回リセットされてしまうため、refで最新値を追いかける)。
  const nowcastFramesRef = useRef(null);
  const nowcastFrameIndexRef = useRef(null);
  useEffect(() => { nowcastFramesRef.current = nowcastFrames; }, [nowcastFrames]);
  useEffect(() => { nowcastFrameIndexRef.current = nowcastFrameIndex; }, [nowcastFrameIndex]);

  useEffect(() => {
    if (!nowcastEnabled) {
      // OFFにした一覧を使い回さない。次にONにした時に必ず最新を取り直す。
      setNowcastFrames(null);
      setNowcastFrameIndex(null);
      setNowcastLoadError(false);
      return;
    }
    let cancelled = false;
    const fetchAndApply = () => {
      loadNowcastFrames()
        .then((frames) => {
          if (cancelled) return;
          setNowcastLoadError(false);
          let latestObsIndex = -1;
          frames.forEach((f, i) => { if (f.kind === "obs") latestObsIndex = i; });
          let nextIndex = latestObsIndex >= 0 ? latestObsIndex : 0;

          const prevFrames = nowcastFramesRef.current;
          const prevIndex = nowcastFrameIndexRef.current;
          if (prevFrames && prevIndex != null) {
            let prevLatestObsIndex = -1;
            prevFrames.forEach((f, i) => { if (f.kind === "obs") prevLatestObsIndex = i; });
            const wasFollowingLatest = prevIndex === prevLatestObsIndex;
            // 過去のコマを手動で選んで見ていた場合(=最新追従中でなかった場合)は、
            // 更新後の一覧に同じvalidtimeのコマがあればそこへ選択を維持する。
            // 無くなっていれば(実況の一覧から溢れて消えた等)最新の実況へ戻す。
            if (!wasFollowingLatest) {
              const prevFrame = prevFrames[prevIndex];
              const sameIdx = prevFrame
                ? frames.findIndex(f => f.kind === prevFrame.kind && f.validtime === prevFrame.validtime)
                : -1;
              if (sameIdx >= 0) nextIndex = sameIdx;
            }
          }

          setNowcastFrames(frames);
          setNowcastFrameIndex(nextIndex);
        })
        .catch((err) => {
          console.error("雨雲レーダーの時刻一覧の取得に失敗:", err);
          if (!cancelled) setNowcastLoadError(true);
        });
    };
    fetchAndApply();
    const stopPolling = startVisiblePolling(fetchAndApply, 5 * 60 * 1000); // 5分おきに追従
    return () => { cancelled = true; stopPolling(); };
  }, [nowcastEnabled]);

  const currentNowcastFrame =
    nowcastFrames && nowcastFrameIndex != null ? nowcastFrames[nowcastFrameIndex] : null;

  // 先読みを一旦廃止し、今見ているコマだけを読み込むようにする。
  // (元の「前後NOWCAST_PRELOAD_RADIUSコマぶん先読み」ロジックはコメントアウトで
  // 残してあるので、戻す時はここを差し替えるだけでよい。)
  // 先読みは「今のコマの読み込みが落ち着いてから、前後1コマだけ」。通信節約設定・
  // 低速/モバイル回線では行わない(今見ているコマの取得を邪魔しないため)。
  const [nowcastPrefetchReady, setNowcastPrefetchReady] = useState(false);
  useEffect(() => {
    setNowcastPrefetchReady(false);
    if (!nowcastEnabled || nowcastFrameIndex == null) return undefined;
    const conn = typeof navigator !== "undefined" ? navigator.connection : null;
    if (conn && (conn.saveData || conn.type === "cellular" || /^(slow-2g|2g|3g)$/.test(conn.effectiveType || ""))) {
      return undefined;
    }
    let cancelled = false;
    let unsub = () => {};
    const settle = setTimeout(() => {
      if (cancelled) return;
      const check = (st) => { if (!cancelled && st.pending === 0) { setNowcastPrefetchReady(true); unsub(); } };
      unsub = subscribeTileStatus(check);
      check(getTileStatus());
    }, 1000);
    return () => { cancelled = true; clearTimeout(settle); unsub(); };
  }, [nowcastEnabled, nowcastFrameIndex, nowcastFrames]);
  const nowcastPreloadFrames = useMemo(() => {
    if (!nowcastPrefetchReady || !nowcastFrames || nowcastFrameIndex == null) return [];
    const result = [];
    for (const i of [nowcastFrameIndex - 1, nowcastFrameIndex + 1]) {
      if (i >= 0 && i < nowcastFrames.length) result.push(nowcastFrames[i]);
    }
    return result;
  }, [nowcastPrefetchReady, nowcastFrames, nowcastFrameIndex]);
  // const nowcastPreloadFrames = useMemo(() => {
  //   if (!nowcastFrames || nowcastFrameIndex == null) return [];
  //   const start = Math.max(0, nowcastFrameIndex - NOWCAST_PRELOAD_RADIUS);
  //   const end = Math.min(nowcastFrames.length - 1, nowcastFrameIndex + NOWCAST_PRELOAD_RADIUS);
  //   const result = [];
  //   for (let i = start; i <= end; i++) if (i !== nowcastFrameIndex) result.push(nowcastFrames[i]);
  //   return result;
  // }, [nowcastFrames, nowcastFrameIndex]);
  const nowcastPreloadKey = nowcastPreloadFrames.map(f => f.validtime).join(",");

  useEffect(() => {
    onNowcastChange?.(
      nowcastEnabled && currentNowcastFrame
        ? {
            frame: currentNowcastFrame,
            preloadFrames: nowcastPreloadFrames,
            // 実況+予測の全validtime。予測コマは5分おきの一覧更新のたびに
            // (「今から60分先まで」で毎回ほぼ丸ごと)入れ替わるため、地図側の
            // キャッシュにこの一覧を渡して、もう存在しない予測コマのレイヤーを
            // 掃除できるようにする(でないと予測コマのキャッシュが更新のたびに
            // 溜まり続けてしまう)。
            knownValidtimes: nowcastFrames.map(f => f.validtime),
          }
        : null
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowcastEnabled, currentNowcastFrame?.basetime, currentNowcastFrame?.validtime, nowcastPreloadKey, nowcastFrames, onNowcastChange]);

  /* ─────────────────────────────────────────────────────
     1時間・3時間・24時間降水量(今後の雨・降水短時間予報)。
     precipMode("precip1h"|"precip3h"|"precip24h"|null)はラジオボタン的な
     排他選択(3つ同時にはONにならない)。雨雲レーダーとも排他で、どちらかを
     ONにするともう片方は自動でOFFになる(exclusivityはhandleToggleWeatherMenuItem
     側で処理)。ON中は雨雲レーダーと同じく5分おきに一覧を再取得して追従させる。
     ───────────────────────────────────────────────────── */
  const [precipMode, setPrecipMode] = useState(null);
  const [precipFrames, setPrecipFrames] = useState(null); // null=未読込
  const [precipFrameIndex, setPrecipFrameIndex] = useState(null);
  const [precipLoadError, setPrecipLoadError] = useState(false);
  const precipFramesRef = useRef(null);
  const precipFrameIndexRef = useRef(null);
  useEffect(() => { precipFramesRef.current = precipFrames; }, [precipFrames]);
  useEffect(() => { precipFrameIndexRef.current = precipFrameIndex; }, [precipFrameIndex]);

  useEffect(() => {
    if (!precipMode) {
      setPrecipFrames(null);
      setPrecipFrameIndex(null);
      setPrecipLoadError(false);
      return;
    }
    let cancelled = false;
    const fetchAndApply = () => {
      loadPrecipFrames(precipMode)
        .then((frames) => {
          if (cancelled) return;
          setPrecipLoadError(false);
          // 「現在」に相当するコマが分からない(kindの区別が無い)データなので、
          // 現在時刻に一番近いコマを暫定的な基準にする。
          let nextIndex = nowcastNearestIndexToNow(frames);

          const prevFrames = precipFramesRef.current;
          const prevIndex = precipFrameIndexRef.current;
          if (prevFrames && prevIndex != null && frames.length > 0) {
            const prevNearestIndex = nowcastNearestIndexToNow(prevFrames);
            const wasFollowingLatest = prevIndex === prevNearestIndex;
            // 過去のコマを手動で選んで見ていた場合は、更新後の一覧に同じ
            // validtimeのコマがあればそこへ選択を維持する。無くなっていれば
            // 現在時刻に一番近いコマへ戻す。
            if (!wasFollowingLatest) {
              const prevFrame = prevFrames[prevIndex];
              const sameIdx = prevFrame ? frames.findIndex(f => f.validtime === prevFrame.validtime) : -1;
              if (sameIdx >= 0) nextIndex = sameIdx;
            }
          }

          setPrecipFrames(frames);
          setPrecipFrameIndex(nextIndex);
        })
        .catch((err) => {
          console.error(`降水量[${precipMode}]の時刻一覧の取得に失敗:`, err);
          if (!cancelled) setPrecipLoadError(true);
        });
    };
    fetchAndApply();
    const stopPolling = startVisiblePolling(fetchAndApply, 5 * 60 * 1000); // 5分おきに追従
    return () => { cancelled = true; stopPolling(); };
  }, [precipMode]);

  const currentPrecipFrame =
    precipFrames && precipFrameIndex != null ? precipFrames[precipFrameIndex] : null;

  useEffect(() => {
    onPrecipChange?.(
      precipMode && currentPrecipFrame
        ? { mode: precipMode, frame: currentPrecipFrame, knownValidtimes: precipFrames.map(f => f.validtime) }
        : null
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [precipMode, currentPrecipFrame?.basetime, currentPrecipFrame?.validtime, precipFrames, onPrecipChange]);

  /* ─────────────────────────────────────────────────────
     天気分布予報(天気分布・気温分布)。wdistMode("weather"|"temperature"|null)は
     ラジオボタン的な排他選択で、雨雲レーダー・1/3/24時間降水量とも全て排他
     (exclusivityはhandleToggleWeatherMenuItem側で処理)。データの更新自体は
     1日3回(5時・11時・17時)だが、一覧の取得ロジックは降水量と揃えて
     5分おきの再確認にしている(新しい発表を取りこぼさないようにするための
     ポーリングであり、実際に中身が変わるのは1日3回だけ)。
     ───────────────────────────────────────────────────── */
  const [wdistMode, setWdistMode] = useState(null);
  const [wdistFrames, setWdistFrames] = useState(null);
  const [wdistFrameIndex, setWdistFrameIndex] = useState(null);
  const [wdistLoadError, setWdistLoadError] = useState(false);
  const wdistFramesRef = useRef(null);
  const wdistFrameIndexRef = useRef(null);
  useEffect(() => { wdistFramesRef.current = wdistFrames; }, [wdistFrames]);
  useEffect(() => { wdistFrameIndexRef.current = wdistFrameIndex; }, [wdistFrameIndex]);

  useEffect(() => {
    if (!wdistMode) {
      setWdistFrames(null);
      setWdistFrameIndex(null);
      setWdistLoadError(false);
      return;
    }
    let cancelled = false;
    const fetchAndApply = () => {
      loadWdistFrames(wdistMode)
        .then((frames) => {
          if (cancelled) return;
          setWdistLoadError(false);
          let nextIndex = nowcastNearestIndexToNow(frames);

          const prevFrames = wdistFramesRef.current;
          const prevIndex = wdistFrameIndexRef.current;
          if (prevFrames && prevIndex != null && frames.length > 0) {
            const prevNearestIndex = nowcastNearestIndexToNow(prevFrames);
            const wasFollowingLatest = prevIndex === prevNearestIndex;
            if (!wasFollowingLatest) {
              const prevFrame = prevFrames[prevIndex];
              const sameIdx = prevFrame ? frames.findIndex(f => f.validtime === prevFrame.validtime) : -1;
              if (sameIdx >= 0) nextIndex = sameIdx;
            }
          }

          setWdistFrames(frames);
          setWdistFrameIndex(nextIndex);
        })
        .catch((err) => {
          console.error(`天気分布予報[${wdistMode}]の時刻一覧の取得に失敗:`, err);
          if (!cancelled) setWdistLoadError(true);
        });
    };
    fetchAndApply();
    const stopPolling = startVisiblePolling(fetchAndApply, 5 * 60 * 1000);
    return () => { cancelled = true; stopPolling(); };
  }, [wdistMode]);

  const currentWdistFrame =
    wdistFrames && wdistFrameIndex != null ? wdistFrames[wdistFrameIndex] : null;

  useEffect(() => {
    onWdistChange?.(
      wdistMode && currentWdistFrame
        ? { mode: wdistMode, frame: currentWdistFrame, knownValidtimes: wdistFrames.map(f => f.validtime) }
        : null
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wdistMode, currentWdistFrame?.basetime, currentWdistFrame?.validtime, wdistFrames, onWdistChange]);

  /* ─────────────────────────────────────────────────────
     台風情報。ONにするたびに気象庁 台風情報API(bosai/typhoon)を取得し直し、
     ON中は毎時0分10秒(気象庁の発表タイミングに合わせた台風スケジューラーと
     同じ考え方)に自動更新して追従させる。ONの間だけApp側(地図の台風レイヤー
     表示用)に現在のgeojsonを伝える。一覧パネル用のサマリー配列(typhoonList)
     も同時に保持する。
     ───────────────────────────────────────────────────── */
  const [typhoonEnabled, setTyphoonEnabled] = useState(false);
  const [typhoonGeojson, setTyphoonGeojson] = useState(null);
  const [typhoonList, setTyphoonList] = useState([]);
  const [typhoonLoadError, setTyphoonLoadError] = useState(false);
  // 予報円の表示間隔(時間)。設定タブ(気象カテゴリ)から変更でき、localStorageに保存する。
  const [typhoonForecastIntervalHours, setTyphoonForecastIntervalHoursState] = useState(loadStoredTyphoonForecastInterval);
  function handleChangeTyphoonForecastIntervalHours(hours) {
    setTyphoonForecastIntervalHoursState(hours);
    saveTyphoonForecastInterval(hours);
  }

  useEffect(() => {
    if (!typhoonEnabled) {
      setTyphoonGeojson(null);
      setTyphoonList([]);
      setTyphoonLoadError(false);
      return;
    }
    let cancelled = false;
    let timeoutId = null;

    const fetchAndApply = () => {
      fetchTyphoonData(typhoonForecastIntervalHours)
        .then(({ geojson, list }) => {
          if (cancelled) return;
          setTyphoonLoadError(false);
          setTyphoonGeojson(geojson);
          setTyphoonList(list);
        })
        .catch((err) => {
          console.error("台風情報の取得に失敗:", err);
          if (!cancelled) setTyphoonLoadError(true);
        });
    };
    // 毎時0分10秒に次回実行を予約する(気象庁の台風情報の発表タイミングに合わせた遅延)
    const scheduleNext = () => {
      const now = Date.now();
      const HOUR_MS = 60 * 60 * 1000;
      const nextTick = Math.ceil(now / HOUR_MS) * HOUR_MS + 10_000;
      const wait = Math.max(1000, nextTick - now);
      timeoutId = setTimeout(() => {
        fetchAndApply();
        scheduleNext();
      }, wait);
    };
    fetchAndApply();
    scheduleNext();
    return () => { cancelled = true; if (timeoutId) clearTimeout(timeoutId); };
  }, [typhoonEnabled, typhoonForecastIntervalHours]);


  useEffect(() => {
    onTyphoonChange?.(typhoonEnabled && typhoonGeojson ? typhoonGeojson : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typhoonEnabled, typhoonGeojson, onTyphoonChange]);

  // 「台風情報」ボタン自体を、台風が1つも発生していない間は表示しないためのフラグ。
  // typhoonEnabled(トグルON)とは独立に、まずtargetTc.jsonだけの軽い問い合わせで
  // 「そもそも対象の台風があるか」を確認する(ボタンを出すかどうかの判定自体に、
  // トグルをONにしないと分からないのでは意味が無いため)。
  const [hasActiveTyphoons, setHasActiveTyphoons] = useState(null); // null=未確認
  useEffect(() => {
    let cancelled = false;
    let timeoutId = null;
    const check = () => {
      fetchActiveTyphoonExists()
        .then((exists) => { if (!cancelled) setHasActiveTyphoons(exists); })
        .catch(() => { if (!cancelled) setHasActiveTyphoons(false); });
    };
    // 台風データ本体と同じく、毎時0分10秒に次回実行を予約する。
    const scheduleNext = () => {
      const now = Date.now();
      const HOUR_MS = 60 * 60 * 1000;
      const nextTick = Math.ceil(now / HOUR_MS) * HOUR_MS + 10_000;
      const wait = Math.max(1000, nextTick - now);
      timeoutId = setTimeout(() => { check(); scheduleNext(); }, wait);
    };
    check();
    scheduleNext();
    return () => { cancelled = true; if (timeoutId) clearTimeout(timeoutId); };
  }, []);
  // 台風が1つも無くなった時、ONのままだったトグルは自動でOFFに戻す。
  // (ボタンごとメニューから消えるので、そのままだと操作で戻せなくなるため。)
  useEffect(() => {
    if (hasActiveTyphoons === false && typhoonEnabled) setTyphoonEnabled(false);
  }, [hasActiveTyphoons, typhoonEnabled]);

  /* ─────────────────────────────────────────────────────
     気象タブ「地点」モード — 現在地(GPS)または登録地点(1件のみ)の天気予報。
     GPSは「地点」モードを実際に見ている間だけwatchPositionで追跡し、それ以外
     (タブを離れた・一覧モードに切り替えた)は追跡を止めてバッテリー消費を避ける。
     どちらの予報を表示するかは自動フォールバックではなく、パネル上部の
     「現在地/登録地点」ボタン(weatherSourceMode)で利用者が明示的に選ぶ。

     位置情報の利用目的が伝わらないままいきなりブラウザの許可ダイアログが出ると、
     何のために・どう使われるのかが利用者に伝わらず誤解を招きかねない。そのため、
     初めて「地点」モードを開いた時はブラウザに許可を求める前にアプリ内で目的を
     説明する画面(WeatherLocationPanel側の「awaiting-consent」表示)を挟み、
     利用者が明示的に「現在地を使う」を選んでから初めてgeolocationを呼び出す。
     一度許可した後は、次回以降この説明を省略する(localStorageに記憶)。
     ───────────────────────────────────────────────────── */
  const weatherLocationActive = active === "weather";

  const WEATHER_LOCATION_CONSENT_KEY = "meteoquake_weather_location_consented_v1";
  const [weatherLocationConsented, setWeatherLocationConsentedState] = useState(() => {
    try { return localStorage.getItem(WEATHER_LOCATION_CONSENT_KEY) === "1"; } catch { return false; }
  });
  const markWeatherLocationConsented = useCallback(() => {
    setWeatherLocationConsentedState(true);
    try { localStorage.setItem(WEATHER_LOCATION_CONSENT_KEY, "1"); } catch {}
  }, []);
  // 一度ブラウザ側の許可を拒否/無視した後でも、後からもう一度説明画面に
  // 戻れるようにするための取り消し。ブラウザの許可設定自体はここでは変えられない
  // (それは各ブラウザのサイト設定からしか変更できない)が、少なくともアプリ側で
  // 「詰んで二度と設定できない」状態にはしない。
  const resetWeatherLocationConsent = useCallback(() => {
    setWeatherLocationConsentedState(false);
    try { localStorage.removeItem(WEATHER_LOCATION_CONSENT_KEY); } catch {}
  }, []);

  // status: "idle"(見ていない) | "awaiting-consent"(説明を表示中、まだブラウザには
  // 要求していない) | "loading" | "ready" | "error" | "unsupported"
  const [geoState, setGeoState] = useState({ status: "idle", coords: null, error: null });

  // iOS Safari等のブラウザでは、位置情報のブラウザ許可ダイアログは「利用者の
  // クリック操作の中で直接geolocationを呼び出した場合」しか出ない。useEffect側
  // (クリックとは別の非同期タイミング)から初回のリクエストを投げると、許可待ちの
  // "ユーザー操作あり"扱いにならず、ダイアログが出ないまま静かに失敗することがある。
  // そのため、初回の許可要求(=ボタンのonClickから直接呼ぶ)はgetCurrentPositionで
  // 同期的に行い、既に許可済み(weatherLocationConsented)の場合の継続的な追跡だけを
  // 下のuseEffectのwatchPositionに任せる。
  const requestWeatherLocationPermission = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setGeoState({ status: "unsupported", coords: null, error: null });
      return;
    }
    setGeoState(s => ({ status: "loading", coords: s.coords, error: null }));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        markWeatherLocationConsented();
        setGeoState({
          status: "ready",
          coords: { lat: pos.coords.latitude, lon: pos.coords.longitude },
          error: null,
        });
      },
      (err) => {
        setGeoState(s => ({ status: "error", coords: s.coords, error: err }));
      },
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 15000 }
    );
  }, [markWeatherLocationConsented]);

  useEffect(() => {
    if (!weatherLocationActive) {
      setGeoState(s => (s.status === "idle" ? s : { status: "idle", coords: null, error: null }));
      return;
    }
    if (!("geolocation" in navigator)) {
      setGeoState({ status: "unsupported", coords: null, error: null });
      return;
    }
    if (!weatherLocationConsented) {
      // まだ一度も許可されていない場合は、ここでは何もしない(呼び出すと許可
      // ダイアログが出ないブラウザがあるため)。ボタンのonClickから直接
      // requestWeatherLocationPermissionを呼んでもらうまで説明画面のまま待つ。
      setGeoState(s => (s.status === "awaiting-consent" ? s : { status: "awaiting-consent", coords: null, error: null }));
      return;
    }
    // 既に許可済みなら、ここから継続的な追跡(watchPosition)を始めてよい。
    // 許可済みの状態でのgeolocation呼び出しはユーザー操作なしでも動く。
    setGeoState(s => ({ status: "loading", coords: s.coords, error: null }));
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGeoState(s => {
          const next = { lat: pos.coords.latitude, lon: pos.coords.longitude };
          if (s.status === "ready" && s.coords) {
            // GPSは数メートル単位で常に細かく揺らぐため、座標オブジェクトを毎回
            // 作り直すと(下流のactiveWeatherPoint→天気予報の再取得の
            // useEffectが依存しているlat/lonが毎回変わったと誤認識し)数秒おきに
            // 天気予報を取り直してフローティングがちらつく/読み込み直したように
            // 見えてしまう。実質的に同じ場所とみなせる範囲(約300m未満の移動)
            // なら、座標はあえて更新しない。
            const movedKm2 = fastDist2(s.coords.lat, s.coords.lon, next.lat, next.lon);
            if (movedKm2 < 0.3 * 0.3) return s;
          }
          return { status: "ready", coords: next, error: null };
        });
      },
      (err) => {
        setGeoState(s => ({ status: "error", coords: s.coords, error: err }));
      },
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 15000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [weatherLocationActive, weatherLocationConsented]);

  // App側(地図の現在地マーカー=青丸の表示用)に、GPSで取れている間だけ座標を伝える。
  // このタブ・このモードを見ていない間や、GPSが使えない間はnullを伝えて地図から消す。
  useEffect(() => {
    onCurrentLocationChange?.(
      weatherLocationActive && geoState.status === "ready" ? geoState.coords : null
    );
  }, [weatherLocationActive, geoState.status, geoState.coords, onCurrentLocationChange]);

  // GPS座標から、市区町村境界データ(warning_areas.json)を使って現在地の
  // 市区町村名を逆引きする。あくまで表示用(「現在地」の代わりに「港区」のように
  // 出すため)で、天気予報の取得自体は従来通り最寄りアメダス地点ベースで行う。
  const [currentMunicipalityName, setCurrentMunicipalityName] = useState(null);
  useEffect(() => {
    if (!(weatherLocationActive && geoState.status === "ready" && geoState.coords)) {
      setCurrentMunicipalityName(null);
      return;
    }
    let cancelled = false;
    findMunicipalityAtPoint(geoState.coords.lat, geoState.coords.lon)
      .then((props) => { if (!cancelled) setCurrentMunicipalityName(props ? props.regionname : null); })
      .catch((err) => { console.error("現在地の市区町村名の逆引きに失敗:", err); if (!cancelled) setCurrentMunicipalityName(null); });
    return () => { cancelled = true; };
  }, [weatherLocationActive, geoState.status, geoState.coords]);

  // 登録地点(1件のみ)。{ name(=都道府県+市区町村), lat, lon, regioncode } | null。
  // 他の設定と同様localStorageに保存し、次回起動時も覚えておく。
  const REGISTERED_WEATHER_POINT_KEY = "meteoquake_registered_weather_point_v1";
  const [registeredWeatherPoint, setRegisteredWeatherPointState] = useState(() => {
    try {
      const saved = localStorage.getItem(REGISTERED_WEATHER_POINT_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });
  const setRegisteredWeatherPoint = useCallback((next) => {
    setRegisteredWeatherPointState(next);
    try {
      if (next) localStorage.setItem(REGISTERED_WEATHER_POINT_KEY, JSON.stringify(next));
      else localStorage.removeItem(REGISTERED_WEATHER_POINT_KEY);
    } catch {}
  }, []);

  // 「現在地」と「登録地点」のどちらの予報を表示するか。パネル上部のボタンで
  // 明示的に切り替える(以前のような「GPSが使えなければ自動で登録地点に
  // フォールバック」はせず、利用者が選んだ方をそのまま表示する)。
  const [weatherSourceMode, setWeatherSourceMode] = useState("gps"); // "gps" | "registered"

  // 実際に予報を取りに行く対象地点。選択中のモードに対応する地点が無ければnull
  // (=予報を取りに行かない、パネル側で案内を出す)。
  const activeWeatherPoint = useMemo(() => {
    if (weatherSourceMode === "registered") {
      if (!registeredWeatherPoint) return null;
      return { source: "registered", lat: registeredWeatherPoint.lat, lon: registeredWeatherPoint.lon, name: registeredWeatherPoint.name };
    }
    if (geoState.status === "ready" && geoState.coords) {
      return { source: "gps", lat: geoState.coords.lat, lon: geoState.coords.lon };
    }
    return null;
  }, [weatherSourceMode, geoState.status, geoState.coords, registeredWeatherPoint]);

  // { status: "idle"|"loading"|"ready"|"error", data, error } — activeWeatherPointが
  // 変わるたび(GPSで動いた・登録地点を変えた・モードを切り替えた等)取り直す。
  const [weatherForecastState, setWeatherForecastState] = useState({ status: "idle", data: null });
  useEffect(() => {
    if (!weatherLocationActive || !activeWeatherPoint) {
      setWeatherForecastState({ status: "idle", data: null });
      return;
    }
    let cancelled = false;
    setWeatherForecastState(s => ({ status: "loading", data: s.data }));
    fetchCurrentLocationForecast(activeWeatherPoint.lat, activeWeatherPoint.lon)
      .then((data) => { if (!cancelled) setWeatherForecastState({ status: "ready", data }); })
      .catch((err) => {
        console.error("現在地の天気予報の取得に失敗:", err);
        if (!cancelled) setWeatherForecastState({ status: "error", data: null });
      });
    return () => { cancelled = true; };
  }, [weatherLocationActive, activeWeatherPoint?.source, activeWeatherPoint?.lat, activeWeatherPoint?.lon]);

  // 地域時系列予報(3時間ごとの天気・風・気温)。通常の天気予報の取得が終わって
  // class10Codeが分かってから、追加でもう1件取りに行く。
  const [timeSeriesState, setTimeSeriesState] = useState({ status: "idle", data: null });
  useEffect(() => {
    const class10Code = weatherForecastState.status === "ready" ? weatherForecastState.data?.class10Code : null;
    if (!weatherLocationActive || !class10Code) {
      setTimeSeriesState({ status: "idle", data: null });
      return;
    }
    let cancelled = false;
    setTimeSeriesState(s => ({ status: "loading", data: s.data }));
    fetchAreaTimeSeries(class10Code)
      .then((data) => { if (!cancelled) setTimeSeriesState({ status: "ready", data }); })
      .catch((err) => {
        console.error("地域時系列予報の取得に失敗:", err);
        if (!cancelled) setTimeSeriesState({ status: "error", data: null });
      });
    return () => { cancelled = true; };
  }, [weatherLocationActive, weatherForecastState.status, weatherForecastState.data?.class10Code]);

  /* ─────────────────────────────────────────────────────
     地点登録 — まず都道府県を選び、その都道府県内で五十音順の絞り込み選択
     (あかさたなはまやらわ→あいうえお→一覧)を行う。市区町村の一覧・境界は
     warning_areas.json(1,821市区町村)から読み込み、選んだ市区町村の代表点
     (ポリゴン頂点の単純平均)を登録地点の緯度経度として使う。
     ───────────────────────────────────────────────────── */
  const [kanaPickerOpen, setKanaPickerOpen] = useState(false);
  const [kanaPickerStep, setKanaPickerStep] = useState("prefectures"); // "prefectures" | "rows" | "columns" | "list"
  const [kanaPickerPref, setKanaPickerPref] = useState(null);
  const [kanaPickerRow, setKanaPickerRow] = useState(null);
  const [kanaPickerCol, setKanaPickerCol] = useState(null);
  const [municipalityList, setMunicipalityList] = useState(null); // null=未読込
  const [municipalityListError, setMunicipalityListError] = useState(false);
  useEffect(() => {
    if (!kanaPickerOpen || municipalityList || municipalityListError) return;
    let cancelled = false;
    loadWarningAreaMunicipalities()
      .then((list) => { if (!cancelled) setMunicipalityList(list); })
      .catch((err) => {
        console.error("市区町村一覧の取得に失敗:", err);
        if (!cancelled) setMunicipalityListError(true);
      });
    return () => { cancelled = true; };
  }, [kanaPickerOpen, municipalityList, municipalityListError]);

  // 選んだ都道府県の中だけで五十音グルーピングする。都道府県未選択(prefecturesの
  // 段階)の間はnullのままでよい(その段階ではgroupedを使わないため)。
  const kanaGroupedMunicipalities = useMemo(() => {
    if (!municipalityList || !kanaPickerPref) return null;
    const inPref = municipalityList.filter(m => derivePrefFromEewAreaName(m.regionname) === kanaPickerPref);
    return groupMunicipalitiesByKana(inPref);
  }, [municipalityList, kanaPickerPref]);

  const openKanaPicker = useCallback(() => {
    setKanaPickerStep("prefectures");
    setKanaPickerPref(null);
    setKanaPickerRow(null);
    setKanaPickerCol(null);
    setKanaPickerOpen(true);
  }, []);
  const closeKanaPicker = useCallback(() => setKanaPickerOpen(false), []);

  /* ─────────────────────────────────────────────────────
     アメダス観測値。amedasElement("temp"等|null)で表示する要素を選ぶ。
     時刻は最新から3時間前まで10分刻み。amedasViewMs=null の間は最新に追従し、
     スライダーで過去を選ぶと、その時刻に固定する(最新が進んでも勝手に動かない)。
     全観測点の10分値は1ファイルなので、要素を切り替えても再取得しない。
     気象タブにいる間だけ取得・更新する(最新時刻の確認は2分おき、非表示中は停止)。
     ───────────────────────────────────────────────────── */
  const [amedasElement, setAmedasElement] = useState(null);
  const [amedasLatestMs, setAmedasLatestMs] = useState(null);
  const [amedasViewMs, setAmedasViewMs] = useState(null);
  const [amedasTable, setAmedasTable] = useState(null);
  const [amedasLoaded, setAmedasLoaded] = useState(null); // { timeMs, data|null }
  const [amedasLoading, setAmedasLoading] = useState(false);
  const [amedasRetryTick, setAmedasRetryTick] = useState(0);
  const amedasActive = !!amedasElement && active === "weather";

  useEffect(() => {
    if (!amedasActive || amedasTable) return undefined;
    let cancelled = false;
    loadAmedasTable()
      .then(t => { if (!cancelled) setAmedasTable(t); })
      .catch(err => console.warn("[アメダス] 観測点一覧の取得に失敗:", err));
    return () => { cancelled = true; };
  }, [amedasActive, amedasTable]);

  useEffect(() => {
    if (!amedasActive) return undefined;
    let cancelled = false;
    const check = () => {
      loadAmedasLatestMs()
        .then(ms => { if (!cancelled && ms != null) setAmedasLatestMs(prev => (prev === ms ? prev : ms)); })
        .catch(err => console.warn("[アメダス] 最新時刻の取得に失敗:", err));
    };
    check();
    const stop = startVisiblePolling(check, 2 * 60 * 1000);
    return () => { cancelled = true; stop(); };
  }, [amedasActive]);

  // 取得時間の範囲(設定タブで変更、localStorageに保存)
  const [amedasSliderHours, setAmedasSliderHoursState] = useState(loadStoredAmedasSliderRange);
  const [amedasChartHours, setAmedasChartHoursState] = useState(loadStoredAmedasChartRange);
  const handleChangeAmedasSliderHours = useCallback((h) => { setAmedasSliderHoursState(h); saveAmedasSliderRange(h); }, []);
  const handleChangeAmedasChartHours = useCallback((h) => { setAmedasChartHoursState(h); saveAmedasChartRange(h); }, []);
  // 範囲を狭めて、見ていた時刻が範囲外になったら最新に戻す
  useEffect(() => {
    setAmedasViewMs(v => (v != null && amedasLatestMs != null && v < amedasLatestMs - amedasSliderHours * 3600000) ? null : v);
  }, [amedasSliderHours]); // eslint-disable-line react-hooks/exhaustive-deps

  // 積雪など毎正時にしか値が無い要素は、スライダーも正時のコマだけにする。
  const amedasHourly = !!AMEDAS_ELEMENTS[amedasElement]?.hourlyOnly;
  const amedasFrames = useMemo(() => {
    const all = buildAmedasFrames(amedasLatestMs, amedasSliderHours);
    return amedasHourly ? all.filter(f => f.timeMs % 3600000 === 0) : all;
  }, [amedasLatestMs, amedasHourly, amedasSliderHours]);
  const amedasStepMs = amedasHourly ? 3600000 : 600000;
  // 表示する時刻。範囲(3時間)から外れたら端のコマに寄せる。最新に追従中は最後のコマ。
  const amedasViewTimeMs = useMemo(() => {
    if (amedasFrames.length === 0) return null;
    const oldest = amedasFrames[0].timeMs;
    const newest = amedasFrames[amedasFrames.length - 1].timeMs;
    if (amedasViewMs == null) return newest;
    const base = amedasHourly ? floorToHourMs(amedasViewMs) : amedasViewMs;
    return Math.min(newest, Math.max(oldest, base));
  }, [amedasFrames, amedasViewMs, amedasHourly]);
  const amedasFrameIndex = amedasViewTimeMs == null ? 0
    : Math.max(0, amedasFrames.findIndex(f => f.timeMs === amedasViewTimeMs));
  const handleAmedasFrameIndex = useCallback((idx) => {
    if (amedasFrames.length === 0) return;
    setAmedasViewMs(idx >= amedasFrames.length - 1 ? null : amedasFrames[idx].timeMs);
  }, [amedasFrames]);

  const amedasLoadedRef = useRef(null);
  useEffect(() => { amedasLoadedRef.current = amedasLoaded; }, [amedasLoaded]);
  useEffect(() => {
    if (!amedasActive || amedasViewTimeMs == null) return undefined;
    let cancelled = false;
    let retryTimer = null;
    const timeMs = amedasViewTimeMs;
    setAmedasLoading(true);
    // スライダーを動かしている間は連続で取りに行かない(止まってから取得)。初回は即取得。
    const timer = setTimeout(() => {
      loadAmedasFrame(timeMs)
        .then(data => {
          if (cancelled) return;
          setAmedasLoaded({ timeMs, data });
          setAmedasLoading(false);
          if (data == null) {
            // 公開直後などで一時的に無いこともあるので、30秒後に1回取り直す
            retryTimer = setTimeout(() => setAmedasRetryTick(n => n + 1), 30000);
          } else if (prefetchAllowed() && !AMEDAS_ELEMENTS[amedasElement]?.hourlyOnly) {
            // 落ち着いてから前後1コマだけ先読みする
            [timeMs - amedasStepMs, timeMs + amedasStepMs].forEach(ms => {
              if (ms >= amedasFrames[0].timeMs && ms <= amedasFrames[amedasFrames.length - 1].timeMs) loadAmedasFrame(ms).catch(() => {});
            });
          }
        })
        .catch(err => {
          if (cancelled) return;
          console.warn("[アメダス] 観測データの取得に失敗:", err);
          setAmedasLoaded({ timeMs, data: null });
          setAmedasLoading(false);
          retryTimer = setTimeout(() => setAmedasRetryTick(n => n + 1), 30000);
        });
    }, amedasLoadedRef.current ? 250 : 0);
    return () => { cancelled = true; clearTimeout(timer); clearTimeout(retryTimer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amedasActive, amedasViewTimeMs, amedasRetryTick]);

  const amedasGeoJson = useMemo(
    () => (amedasTable && amedasLoaded?.data && amedasElement
      ? buildAmedasGeoJson(amedasTable, amedasLoaded.data, amedasElement) : null),
    [amedasTable, amedasLoaded, amedasElement]
  );
  useEffect(() => {
    onAmedasChange?.(
      amedasActive
        ? {
            elementId: amedasElement,
            geojson: amedasGeoJson,
            timeMs: amedasLoaded?.timeMs ?? null,
            latestMs: amedasLatestMs,
            data: amedasLoaded?.data ?? null,
            table: amedasTable,
          }
        : null
    );
  }, [amedasActive, amedasElement, amedasGeoJson, amedasLoaded, amedasLatestMs, amedasTable, onAmedasChange]);
  // OFFにしたら、過去に固定した時刻・読み込み結果は引き継がない(次は最新から)。
  useEffect(() => {
    if (!amedasElement) { setAmedasViewMs(null); setAmedasLoaded(null); setAmedasLoading(false); }
  }, [amedasElement]);

  const amedasViewing = amedasViewTimeMs != null ? amedasLoaded?.timeMs === amedasViewTimeMs : false;
  const amedasMissing = amedasViewing && !amedasLoaded?.data && !amedasLoading;
  // 雨雲レーダーと併用中は、雨雲側のスライダー1本で両方を動かす(予報コマと再生ボタンは出さない)。
  // アメダスは雨雲の実況コマの時刻(10分に切り捨て)を表示する。最新の実況なら最新に追従。
  // 連動(スライダー1本)するのは「アメダス降水量 × 雨雲レーダー」の組み合わせだけ。
  // それ以外の要素(気温・風など)は、雨雲レーダーと併用しても別々のスライダーのまま。
  const amedasLinked = amedasActive && amedasElement === "precip" && nowcastEnabled;
  const nowcastLinkedFrames = useMemo(
    () => (amedasLinked && nowcastFrames ? nowcastFrames.filter(f => f.kind === "obs") : nowcastFrames),
    [amedasLinked, nowcastFrames]
  );
  // 1/3/24時間降水量のコマは実況/予報の区別が無いので、現在に一番近いコマまでを「過去側」とみなす。
  const precipLinkedFrames = useMemo(() => {
    if (!(amedasLinked && precipFrames)) return precipFrames;
    const nowIdx = nowcastNearestIndexToNow(precipFrames);
    return nowIdx == null ? precipFrames : precipFrames.slice(0, nowIdx + 1);
  }, [amedasLinked, precipFrames]);
  useEffect(() => {
    if (!amedasLinked) return;
    const frames = nowcastEnabled ? nowcastFrames : precipFrames;
    const linked = nowcastEnabled ? nowcastLinkedFrames : precipLinkedFrames;
    const idx = nowcastEnabled ? nowcastFrameIndex : precipFrameIndex;
    const setIdx = nowcastEnabled ? setNowcastFrameIndex : setPrecipFrameIndex;
    if (!frames || !linked || idx == null) return;
    const last = linked.length - 1;
    if (last < 0) return;
    // 予報側のコマを見ていたら、最新(現在)に寄せる
    if (idx > last) { setIdx(last); return; }
    const ms = nowcastValidtimeToMs(frames[idx]?.validtime);
    setAmedasViewMs(idx === last || ms == null ? null : Math.floor(ms / 600000) * 600000);
  }, [amedasLinked, nowcastEnabled, nowcastFrames, nowcastLinkedFrames, nowcastFrameIndex, precipFrames, precipLinkedFrames, precipFrameIndex]);
  const amedasSliderEl = amedasActive && !amedasLinked && !weatherMenuOpen && amedasFrames.length > 0 ? (
    <AmedasTimeSlider
      frames={amedasFrames}
      frameIndex={amedasFrameIndex}
      onChangeFrameIndex={handleAmedasFrameIndex}
      hourly={amedasHourly}
      loading={amedasLoading}
      missing={amedasMissing}
    />
  ) : null;
  // 雨雲レーダーと併用している間は、スライダーが2本になるので、アメダス側を1段上に積む。
  const amedasStacked = !!amedasSliderEl && nowcastEnabled;

  // 気象メニューの項目トグル共通ハンドラ。項目が増えるたびに個別のprops/分岐を
  // 増やさなくて済むよう、idで振り分ける形にしている。
  // 選べるのは基本的に1つだけ。併用できるのは次の2組だけで、それ以外を選ぶと他は外れる。
  //   ・台風情報 × 雨雲レーダー
  //   ・アメダス降水量 × 雨雲レーダー(スライダー1本で連動する)
  const weatherKindsCompatible = (a, b) =>
    (a === "nowcast" && (b === "typhoon" || b === "amedasPrecip")) ||
    (b === "nowcast" && (a === "typhoon" || a === "amedasPrecip"));
  // `kind`を選んだ時、それと併用できない他の項目を外す
  function deselectIncompatible(kind) {
    const out = (k) => k !== kind && !weatherKindsCompatible(kind, k);
    if (out("typhoon")) setTyphoonEnabled(false);
    if (out("nowcast")) setNowcastEnabled(false);
    if (out("precip")) setPrecipMode(null);
    if (out("wdist")) setWdistMode(null);
    const amedasKind = amedasElement === "precip" ? "amedasPrecip" : "amedasOther";
    if (amedasElement && out(amedasKind) && !(kind.startsWith("amedas") && amedasKind === kind)) setAmedasElement(null);
  }
  function handleToggleWeatherMenuItem(id) {
    if (id.startsWith("amedas:")) {
      const el = id.slice("amedas:".length);
      if (!AMEDAS_ELEMENTS[el]) return;
      const turningOn = amedasElement !== el;
      if (turningOn) {
        // アメダス同士は、要素の切り替え(下のsetAmedasElementで置き換わる)なので外さない
        const kind = el === "precip" ? "amedasPrecip" : "amedasOther";
        const out = (k) => k !== kind && !weatherKindsCompatible(kind, k);
        if (out("typhoon")) setTyphoonEnabled(false);
        if (out("nowcast")) setNowcastEnabled(false);
        if (out("precip")) setPrecipMode(null);
        if (out("wdist")) setWdistMode(null);
      }
      setAmedasElement(turningOn ? el : null);
      return;
    }
    if (id === "precip1h" || id === "precip3h" || id === "precip24h") {
      const turningOn = precipMode !== id;
      if (turningOn) deselectIncompatible("precip");
      setPrecipMode(turningOn ? id : null);
    } else if (id === "typhoonInfo") {
      const turningOn = !typhoonEnabled;
      if (turningOn) deselectIncompatible("typhoon");
      setTyphoonEnabled(turningOn);
    } else if (id === "rainRadar") {
      const turningOn = !nowcastEnabled;
      if (turningOn) deselectIncompatible("nowcast");
      setNowcastEnabled(turningOn);
    } else if (id === "weatherDistribution" || id === "temperatureDistribution") {
      const mode = id === "weatherDistribution" ? "weather" : "temperature";
      const turningOn = wdistMode !== mode;
      if (turningOn) deselectIncompatible("wdist");
      setWdistMode(turningOn ? mode : null);
    }
  }
  const weatherMenuItemStates = {
    precip1h: precipMode === "precip1h",
    precip3h: precipMode === "precip3h",
    precip24h: precipMode === "precip24h",
    typhoonInfo: typhoonEnabled,
    rainRadar: nowcastEnabled,
    weatherDistribution: wdistMode === "weather",
    temperatureDistribution: wdistMode === "temperature",
    ...Object.fromEntries(Object.keys(AMEDAS_ELEMENTS).map(k => [`amedas:${k}`, amedasElement === k])),
  };

  // 各地の震度の表で観測点名をタッチした時。縦画面ではシートが地図を隠すので、
  // 見える高さまで下げてから(アニメーションが落ち着いた頃に)地図を観測点へ寄せる。
  function handleSelectStationFromList(point) {
    if (!isWide && snapIndex > 2) {
      setSnapIndex(2);
      setTimeout(() => onFocusStation?.(point), 420);
    } else {
      onFocusStation?.(point);
    }
  }

  // 台風タブ版の「戻る」— 詳細カードから一覧表示に戻す。フローティング自体は
  // 閉じない(閉じた時の選択解除は別のuseEffectで扱う)。
  function handleBackFromTyphoon() {
    onClearSelectedTyphoon?.();
  }
  // 詳細カード内の予報タイムラインをタップした時。縦画面では、タイムライン自体が
  // カードの下(スクロールした先)にあることが多いため、選択を切り替えると同時に
  // パネルを一番上までスクロールし、更新された詳細カードがすぐ見えるようにする。
  // 横画面(isWide)はレイアウトが異なり、この配慮は不要なので対象外にする。
  function handleSelectTyphoonDetail(itemInfo) {
    if (!isWide && scrollRef.current) scrollRef.current.scrollTop = 0;
    onSelectTyphoonDetail?.(itemInfo);
  }

  // 警報タブの「くの字」メニュー(キキクル)版。開閉・選択状態(ラジオボタン的に
  // 1つだけON)に加えて、選択中モードの時刻一覧(riskFrames)・現在のコマ
  // (riskFrameIndex)も持つ。考え方は1/3/24時間降水量(precipMode)と全く同じで、
  // 10分おきに一覧を再取得して追従させる(JMAのキキクルは10分更新)。
  const [alertMenuOpen, setAlertMenuOpen] = useState(false);
  useEffect(() => {
    // 気象タブのweatherMenuOpenと全く同じ考え方。警報タブに入るたびに開いた
    // 状態にする(離れたら閉じる)。
    setAlertMenuOpen(active === "alert");
  }, [active]);
  const [alertLayerMode, setAlertLayerMode] = useState(null); // "doshaKikkuru" | "inundKikkuru" | null
  const [riskFrames, setRiskFrames] = useState(null); // null=未読込
  const [riskFrameIndex, setRiskFrameIndex] = useState(null);
  const [riskLoadError, setRiskLoadError] = useState(false);
  const riskFramesRef = useRef(null);
  const riskFrameIndexRef = useRef(null);
  useEffect(() => { riskFramesRef.current = riskFrames; }, [riskFrames]);
  useEffect(() => { riskFrameIndexRef.current = riskFrameIndex; }, [riskFrameIndex]);

  function handleToggleAlertMenuItem(id) {
    setAlertLayerMode(prev => (prev === id ? null : id));
  }
  const alertMenuItemStates = {
    doshaKikkuru: alertLayerMode === "doshaKikkuru",
    inundKikkuru: alertLayerMode === "inundKikkuru",
    heavyrainKikkuru: alertLayerMode === "heavyrainKikkuru",
    riverLevel: alertLayerMode === "riverLevel",
  };

  // 「今どの項目が選ばれているか」をApp側に常に伝える。alertLayerMode(この
  // BottomDock内のstate)が変わったら即座に、他のeffectの都合(時刻コマの
  // 有無など)に関係なく通知する。
  useEffect(() => {
    onAlertModeChange?.(alertLayerMode);
  }, [alertLayerMode, onAlertModeChange]);

  useEffect(() => {
    // 河川水位はラスタータイル(キキクル)と仕組みが全く違う(GeoJSON点+別effectで
    // 扱う)ので、このeffectでは何もしない(既存のriskFramesはクリアしておく)。
    if (!alertLayerMode || alertLayerMode === "riverLevel") {
      setRiskFrames(null);
      setRiskFrameIndex(null);
      setRiskLoadError(false);
      return;
    }
    let cancelled = false;
    const fetchAndApply = () => {
      loadRiskFrames(alertLayerMode)
        .then((frames) => {
          if (cancelled) return;
          setRiskLoadError(false);
          if (frames.length === 0) { setRiskFrames(frames); setRiskFrameIndex(null); return; }
          // 初期選択・「追従」の基準は常に最新フレーム(旧ツールと同じ)。
          let nextIndex = frames.length - 1;

          const prevFrames = riskFramesRef.current;
          const prevIndex = riskFrameIndexRef.current;
          if (prevFrames && prevIndex != null) {
            const wasFollowingLatest = prevIndex === prevFrames.length - 1;
            // 過去のコマを手動で選んで見ていた場合は、更新後の一覧に同じ
            // validtimeのコマがあればそこへ選択を維持する。無くなっていれば
            // 最新へ戻す。
            if (!wasFollowingLatest) {
              const prevFrame = prevFrames[prevIndex];
              const sameIdx = prevFrame ? frames.findIndex(f => f.validtime === prevFrame.validtime) : -1;
              if (sameIdx >= 0) nextIndex = sameIdx;
            }
          }

          setRiskFrames(frames);
          setRiskFrameIndex(nextIndex);
        })
        .catch((err) => {
          console.error(`キキクル[${alertLayerMode}]の時刻一覧の取得に失敗:`, err);
          if (!cancelled) setRiskLoadError(true);
        });
    };
    fetchAndApply();
    const stopPolling = startVisiblePolling(fetchAndApply, 10 * 60 * 1000); // 10分おきに追従(JMAの更新周期と同じ)
    return () => { cancelled = true; stopPolling(); };
  }, [alertLayerMode]);

  const currentRiskFrame =
    riskFrames && riskFrameIndex != null ? riskFrames[riskFrameIndex] : null;

  useEffect(() => {
    onAlertLayerChange?.(
      alertLayerMode && currentRiskFrame
        ? { mode: alertLayerMode, frame: currentRiskFrame, knownValidtimes: riskFrames.map(f => f.validtime) }
        : null
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alertLayerMode, currentRiskFrame?.basetime, currentRiskFrame?.validtime, riskFrames, onAlertLayerChange]);

  // 河川水位(国管理・主要河川)。キキクルと違いラスタータイルではなく
  // GeoJSONの点データなので、専用のstate・専用のコールバック(onRiverLayerChange)
  // で親(App)に伝える。まずは全国・基準超過(水防団待機水位以上)のみの概観を
  // 10分おきに取得する(市区町村単位の全件表示・観測所詳細は今後の拡張)。
  const [riverStations, setRiverStations] = useState(null); // null=未読込
  const [riverLoadError, setRiverLoadError] = useState(false);
  useEffect(() => {
    if (alertLayerMode !== "riverLevel") {
      setRiverStations(null);
      setRiverLoadError(false);
      return;
    }
    let cancelled = false;
    const fetchAndApply = () => {
      loadRiverOverview()
        .then((geojson) => {
          if (cancelled) return;
          setRiverLoadError(false);
          setRiverStations(geojson);
        })
        .catch((err) => {
          console.error("河川水位(概観)の取得に失敗:", err);
          if (!cancelled) setRiverLoadError(true);
        });
    };
    fetchAndApply();
    const stopPolling = startVisiblePolling(fetchAndApply, 10 * 60 * 1000); // 10分おきに追従
    return () => { cancelled = true; stopPolling(); };
  }, [alertLayerMode]);

  useEffect(() => {
    onRiverLayerChange?.(alertLayerMode === "riverLevel" ? riverStations : null);
  }, [alertLayerMode, riverStations, onRiverLayerChange]);

  // 津波タブ版の表示モード。"recent" = 直近の津波情報一覧、
  // "history" = 過去に発表された津波情報一覧(/history APIをoffsetで遡って取得)。
  // 考え方はquakeViewModeと全く同じ(タブを離れたら「一覧」に戻す/選択中は維持)。
  const [tsunamiViewMode, setTsunamiViewMode] = useState("recent"); // "recent" | "history" | "tidegauge"
  useEffect(() => {
    if (active !== "tsunami" && selectedTsunamiId == null) setTsunamiViewMode("recent");
  }, [active, selectedTsunamiId]);

  // App側(地図の潮位計ピン表示用)に、現在のtsunamiViewModeを都度伝える。
  useEffect(() => {
    onTsunamiViewModeChange?.(tsunamiViewMode);
  }, [tsunamiViewMode, onTsunamiViewModeChange]);

  // 「過去」モードを初めて開いた時、まだ何も取得していなければ最初の1ページを取得する。
  useEffect(() => {
    if (
      active === "tsunami" && tsunamiViewMode === "history" &&
      tsunamiHistory && tsunamiHistory.items.length === 0 && tsunamiHistory.status === "idle"
    ) {
      onLoadMoreTsunamiHistory?.();
    }
  }, [active, tsunamiViewMode, tsunamiHistory, onLoadMoreTsunamiHistory]);

  /* ─────────────────────────────────────────────────────
     「↪︎ 津波を引き起こした地震」— 津波カードの右下ボタン。

     判定方法(ユーザー指定の方式):
     1. 選択中の津波情報が属する「一連の津波現象」(最初の警報・注意報・予報〜
        解除まで)を特定する。厳密な系列IDは無いので、直近一覧+過去一覧を
        時刻順に並べ、選択中の情報から過去へ辿って、隣り合う発表の間隔が
        24時間以内で続く限りひとつながりの現象とみなす(24時間以上の空きが
        あればそこで別の現象として区切る)、という簡易ヒューリスティックを使う。
     2. その現象の「最初の発表時刻」の30分前〜その時刻までを検索窓とし、
        気象庁 震度データベース(eqdb)でこの窓に発生した地震を検索する。
     3. 該当した地震のうち、規模(M)が最大のものを「津波を引き起こした地震」
        と特定する。
     4. eqdbで見つからず、かつ第1報の発表から3日以内の現象であれば、eqdbへの
        反映が間に合っていないだけの可能性があるため、代わりにP2P地震情報
        (直近の地震情報フィード)側から同じ時間窓で探し直す
        (findCausingQuakeFromP2p参照)。
     ───────────────────────────────────────────────────── */
  // 形: { [tsunamiId]: { status: "loading"|"done"|"notfound"|"error", quake: card|null } }
  const [causingQuakeState, setCausingQuakeState] = useState({});
  // 現在「引き起こした地震」のカードを表示中の津波ID(nullなら通常の津波カード表示)
  const [showingCausingQuakeFor, setShowingCausingQuakeFor] = useState(null);
  // 引き起こした地震の観測点一覧が「階層表示」設定の時に使う、開いている震度キー
  // (StationPointsListの通常の観測点一覧(stationDetailOpenKey)とは別に持つ)。
  const [causingQuakeStationOpenKey, setCausingQuakeStationOpenKey] = useState(null);
  // 選択中の津波情報が変わったら(別の情報を選び直した/選択解除した)、
  // 「引き起こした地震」の表示は必ず一旦引っ込める(別の津波情報のまま古い結果が
  // 表示され続けるのを防ぐ)。
  useEffect(() => {
    setShowingCausingQuakeFor(null);
    setCausingQuakeStationOpenKey(null);
  }, [selectedTsunamiId]);

  // 表示中の「引き起こした地震」が変わるたび、App側(地図表示用)に通知する。
  // 見つかっていない・読み込み中・選択解除されている間はnullを通知して地図から消す。
  useEffect(() => {
    if (showingCausingQuakeFor == null) {
      onCausingQuakeChange?.(null);
      return;
    }
    const st = causingQuakeState[showingCausingQuakeFor];
    onCausingQuakeChange?.(st && st.status === "done" ? st.quake : null);
  }, [showingCausingQuakeFor, causingQuakeState, onCausingQuakeChange, active]);

  // 「戻る」を押した時に呼ぶ。表示を引っ込めるだけでなく、キャッシュ済みの
  // 結果も消して表示をクリアする(再度ボタンを押すとまた最初から検索し直す)。
  function handleBackFromCausingQuake() {
    setShowingCausingQuakeFor(null);
    setCausingQuakeStationOpenKey(null);
    if (selectedTsunamiId != null) {
      setCausingQuakeState(prev => {
        const next = { ...prev };
        delete next[selectedTsunamiId];
        return next;
      });
    }
  }

  // 津波タブ版の「戻る」ボタン。地震タブのhandleBackFromQuakeと同じ考え方で、
  // 「引き起こした地震」を表示中ならまずそれを閉じて予報区一覧に戻し、
  // 何も開いていなければ津波情報の選択自体を解除して一覧に戻る。
  function handleBackFromTsunami() {
    if (showingCausingQuakeFor != null) {
      handleBackFromCausingQuake();
      return;
    }
    if (selectedTideStationCode != null) {
      onSelectTideStation?.(null);
      return;
    }
    onSelectTsunami(null);
  }
  const backFromTsunamiLabel = showingCausingQuakeFor != null
    ? "予報区一覧に戻る"
    : (tsunamiViewMode === "tidegauge" && selectedTideStationCode != null)
    ? "観測点一覧に戻る"
    : "津波情報一覧に戻る";
  // 観測点表示切替ボタンは、「引き起こした地震」が実際に見つかった時だけ出す
  // (読み込み中・見つからなかった時・エラー時は観測点自体が無いので出さない)。
  const causingQuakeFound = showingCausingQuakeFor != null && causingQuakeState[showingCausingQuakeFor]?.status === "done";

  // 現在進行形で有効な(解除されていない)津波情報。App側の同名の計算(地図の
  // 予報区塗り分け用)と同じ考え方で、ここでは「潮位観測点オンオフボタン」を
  // 出すかどうかの判定にだけ使う。
  // tsunamisは新しい順にソート済みなので、一番新しい1件だけを見る。以前は
  // find(t => !t.cancelled)としており、一番新しい報が「解除」だった場合に
  // それを読み飛ばして1つ前の(すでに解除済みの)警報を「現在進行形」として
  // 扱ってしまっていた(解除後も古い警報の表示が残り続けるバグ)。
  const newestTsunami = tsunamis[0] || null;
  const activeTsunami = newestTsunami && !newestTsunami.cancelled ? newestTsunami : null;
  // 潮位観測点の自動表示は、有効な津波情報がある間・かつ「引き起こした地震」を
  // 見ていない間だけ提供する(引き起こした地震を見ている間は、その地震の震度観測点
  // 用に同じボタン枠を使っているため)。

  async function handleFindCausingQuake(tsunamiCard) {
    const id = tsunamiCard.id;
    setShowingCausingQuakeFor(id);
    if (causingQuakeState[id]?.status === "loading" || causingQuakeState[id]?.status === "done") return;
    setCausingQuakeState(prev => ({ ...prev, [id]: { status: "loading", quake: null } }));
    try {
      const allCards = dedupeTsunamiList([...(tsunamis || []), ...(tsunamiHistory?.items || [])]);
      const sorted = [...allCards].sort((a, b) => new Date(a.time) - new Date(b.time));
      const idx = sorted.findIndex(c => c.id === id);
      let episodeStart = idx >= 0 ? new Date(sorted[idx].time) : new Date(tsunamiCard.time);
      const GAP_LIMIT_MS = 24 * 60 * 60 * 1000; // 24時間以上の空きで別の現象とみなす
      for (let i = idx; i > 0; i--) {
        const cur = new Date(sorted[i].time);
        const prevTime = new Date(sorted[i - 1].time);
        if (cur.getTime() - prevTime.getTime() > GAP_LIMIT_MS) break;
        episodeStart = prevTime;
      }

      let winEnd = episodeStart;
      let winStart = new Date(episodeStart.getTime() - 30 * 60 * 1000);
      // Wolfxの津波情報はeventIds(地震のイベントID。先頭12桁がJSTの発生日時"YYYYMMDDHHmm")を
      // 持つ。ある場合は時刻の推測より確実なので、その前後の狭い時間窓で探す。
      const evMatch = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(tsunamiCard.eventIds?.[0] || "");
      if (evMatch) {
        const [, y, mo, d, h, mi] = evMatch;
        const evTime = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi));
        if (Number.isFinite(evTime.getTime())) {
          winStart = new Date(evTime.getTime() - 10 * 60 * 1000);
          winEnd = new Date(evTime.getTime() + 10 * 60 * 1000);
        }
      }
      const pad2 = n => String(n).padStart(2, "0");
      const dateStr = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      const timeStr = d => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

      const { list, errMsg } = await fetchEqdbSearch({
        startDate: dateStr(winStart), startTime: timeStr(winStart),
        endDate: dateStr(winEnd), endTime: timeStr(winEnd),
        minMag: 0, maxInt: "1", sort: "S3", epi: "99", // S3: 地震の規模(M)の大きい順
      });
      if (!errMsg && list && list.length > 0) {
        const top = list[0]; // 規模が最大の1件
        const [detail, geo] = await Promise.all([fetchEqdbEventCached(top.id), loadGeoData()]);
        if (detail) {
          const card = buildEqdbQuakeCard(detail, top, stations, geo?.areas);
          setCausingQuakeState(prev => ({ ...prev, [id]: { status: "done", quake: card } }));
          return;
        }
      }

      // 気象庁 震度データベース(eqdb)で見つからなかった場合、この現象の発表(第1報)
      // から3日以内であれば、まだデータベースに反映されていないだけの可能性がある。
      // その場合は代わりにP2P地震情報(直近の地震情報フィード)側から同じ時間窓で
      // 探し、見つかればそちらを採用する。
      const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
      const isRecentEpisode = (Date.now() - winEnd.getTime()) <= THREE_DAYS_MS;
      if (isRecentEpisode) {
        const p2pMatch = await findCausingQuakeFromP2p(winStart, winEnd);
        if (p2pMatch) {
          const geo2 = await loadGeoData(); // キャッシュ済みのため実質即座に解決する
          const resolvedPoints = resolveStationPoints(p2pMatch.points, stations, geo2?.areas);
          setCausingQuakeState(prev => ({ ...prev, [id]: { status: "done", quake: { ...p2pMatch, resolvedPoints } } }));
          return;
        }
      }

      setCausingQuakeState(prev => ({ ...prev, [id]: { status: "notfound", quake: null } }));
    } catch (err) {
      console.error("津波を引き起こした地震の検索に失敗:", err);
      setCausingQuakeState(prev => ({ ...prev, [id]: { status: "error", quake: null } }));
    }
  }

  // 「この震源の近傍で発生した地震」パネルを開いている場合の、震源地名。
  // nullなら通常の地震詳細カードを表示し、震源地名(文字列)が入っている間は
  // 代わりにNearbyQuakesPanelを表示する。選択解除(戻るボタンで一覧に戻る等)
  // されたら一緒に閉じる。
  const [nearbyQuakeFor, setNearbyQuakeFor] = useState(null);
  // 「近傍で発生した地震」ボタンを押した、元の地震のID。
  // 近傍一覧から別の地震を選んで詳細を見た後、一覧に「戻る」時にはこのIDの地震を
  // 選択し直す(=一覧を開いていた時点の地震に選択・観測点・凡例を揃える)ために使う。
  // 一覧自体から「戻る」を押して元の地震の詳細に戻ったらクリアする。
  const [nearbyOriginId, setNearbyOriginId] = useState(null);
  // 「各地の震度」の詳細画面(震度キーごとの地域一覧)を開いている場合の、その震度キー。
  // StationPointsList内の✕ボタンだけでなく、フローティングの外にある丸い
  // 「戻る」ボタンでも閉じられるようにするため、stateをここ(親)に持ち上げている。
  const [stationDetailOpenKey, setStationDetailOpenKey] = useState(null);
  // 計測震度/最大加速度一覧の表示方法("list"=一覧 / "hierarchy"=階層)。
  // 詳細パネルは地震の選択・モード切替で作り直されるため、ここ(親)に保持して
  // 計測震度⇄加速度の切替や地震の変更でも選択が維持されるようにする。
  const [stationMetricListView, setStationMetricListView] = useState("list");
  // 「この地震の詳細」(発震機構解)画面を開いているかどうか。
  // stationDetailOpenKeyと同様、外の「戻る」ボタンで閉じられるよう親に持ち上げている。
  const [mechDetailOpen, setMechDetailOpen] = useState(false);
  useEffect(() => {
    if (selectedQuakeId == null) {
      setNearbyQuakeFor(null);
      setNearbyOriginId(null);
      setStationDetailOpenKey(null);
      setMechDetailOpen(false);
    }
  }, [selectedQuakeId]);

  /* ─────────────────────────────────────────────────────
     震央分布(地図上に丸で重ねて表示し、タップで選択できるようにする機能)。
     P2P地震一覧(quakes)・近傍地震検索(NearbyQuakesPanel)・データベース検索
     (QuakeSearchPanel)のうち、「今どれを表示中か」に応じて1つだけをMapCanvasに
     渡す。個別の地震を選択して詳細を見ている間は、震源のバツ印だけで十分なため
     分布は消す。
     近傍・検索の2つは、生の一覧に座標が無く、子コンポーネント側で
     バックグラウンド解決した点をonPointsChangeで受け取って保持している。
     ───────────────────────────────────────────────────── */
  const [nearbyEpicenterPoints, setNearbyEpicenterPoints] = useState([]);
  const [searchEpicenterPoints, setSearchEpicenterPoints] = useState([]);
  // 震央分布の丸を、まだ全件分バックグラウンド解決しきっていない間のフラグ。
  // 地図側でローディング表示を出すために使う。
  const [nearbyEpicenterLoading, setNearbyEpicenterLoading] = useState(false);
  const [searchEpicenterLoading, setSearchEpicenterLoading] = useState(false);

  const selectedForMap = quakes.find(q => q.id === selectedQuakeId)
    || (searchQuake && searchQuake.id === selectedQuakeId ? searchQuake : null);

  const activeEpicenterPoints = useMemo(() => {
    if (!epicenterCirclesEnabled) return []; // 設定でOFFなら常に非表示
    if (active !== "quake") return [];
    if (nearbyQuakeFor) return nearbyEpicenterPoints;
    if (selectedForMap) return []; // 個別の地震の詳細表示中は分布を出さない
    if (quakeViewMode === "search") return searchEpicenterPoints;
    return quakes
      .filter(q => Number.isFinite(q.latitude) && Number.isFinite(q.longitude))
      .map(q => ({
        id: q.id,
        latitude: q.latitude,
        longitude: q.longitude,
        magnitude: q.magnitude,
        maxIntensityKey: q.maxIntensity,
        time: q.time,
        depth: q.depth,
        place: q.place,
      }));
  }, [epicenterCirclesEnabled, active, nearbyQuakeFor, nearbyEpicenterPoints, selectedForMap, quakeViewMode, searchEpicenterPoints, quakes]);

  useEffect(() => {
    onEpicenterPointsChange?.(activeEpicenterPoints);
  }, [activeEpicenterPoints]);

  // 震央分布の丸がまだ読み込み中かどうかも、表示中の分布(近傍/検索)に応じて同様に選ぶ。
  const activeEpicenterLoading = useMemo(() => {
    if (!epicenterCirclesEnabled) return false;
    if (active !== "quake") return false;
    if (nearbyQuakeFor) return nearbyEpicenterLoading;
    if (selectedForMap) return false;
    if (quakeViewMode === "search") return searchEpicenterLoading;
    return false;
  }, [epicenterCirclesEnabled, active, nearbyQuakeFor, nearbyEpicenterLoading, selectedForMap, quakeViewMode, searchEpicenterLoading]);

  useEffect(() => {
    onEpicenterLoadingChange?.(activeEpicenterLoading);
  }, [activeEpicenterLoading]);

  // 地震タブの「戻る」ボタン(フローティングの外にある丸ボタン)の挙動。
  // 手前で開いている画面から順に閉じていくスタック式:
  //   1. 「この地震の詳細」(発震機構解)画面を開いていれば、まずそれを閉じる
  //   2. 「各地の震度」の詳細画面(震度キーごとの地域一覧)を開いていれば、それを閉じる
  //   3. 「近傍の地震」一覧を開いていれば、それを閉じる
  //   4. 近傍一覧から選んだ地震の詳細を見ていれば、元の地震の近傍一覧に戻す
  //   5. どれでもなければ、選択解除して一覧に戻る
  // ✕ボタン(StationPointsList内)はこれとは別に残したままにしている。
  function handleBackFromQuake() {
    killScrollMomentum();
    if (mechDetailOpen) {
      setMechDetailOpen(false);
      return;
    }
    if (stationDetailOpenKey != null) {
      setStationDetailOpenKey(null);
      return;
    }
    if (nearbyQuakeFor) {
      setNearbyQuakeFor(null);
      setNearbyOriginId(null);
      setSnapIndex(1);
      return;
    }
    if (nearbyOriginId) {
      // 近傍一覧から選んだ地震の詳細から、一覧に戻る。
      // 選択自体も元の地震に戻すことで、観測点・凡例・地図上のバツ印を
      // 一覧を開いていた時点の地震に揃える(戻さないと、一覧の裏で
      // 選んだ地震のデータがそのまま残ってしまう)。
      const originQuake = quakes.find(q => q.id === nearbyOriginId)
        || (searchQuake && searchQuake.id === nearbyOriginId ? searchQuake : null);
      if (originQuake) {
        pendingNearbyScrollRestoreRef.current = true;
        onSelectQuake(nearbyOriginId);
        setNearbyQuakeFor(originQuake.place);
      } else {
        setNearbyOriginId(null);
      }
      setSnapIndex(3);
      return;
    }
    onSelectQuake(null);
    // リアルタイムタブの「直近の地震」一覧に戻る時だけ、フローティングの高さを
    // タブを開いた時と同じ「中中」に揃える(地震タブ側は、詳細を見ていた高さを
    // そのまま維持する従来の挙動を変えない)。
    if (active === "realtime") setSnapIndex(2);
  }
  const backFromQuakeLabel =
    mechDetailOpen ? "地震の詳細に戻る" :
    stationDetailOpenKey != null ? "地震の詳細に戻る" :
    nearbyQuakeFor ? "地震の詳細に戻る" :
    nearbyOriginId ? "近傍地震一覧に戻る" :
    active === "quake" ? "検索結果に戻る" :
    "地震一覧に戻る";

  // 気象庁 震度データベース検索フォーム・結果一覧の状態。
  // QuakeSearchPanel自身の内部state(useState)ではなくここに持たせているのは、
  // 地震を選択すると一覧側(QuakeSearchPanel)がいったんアンマウントされるため
  // (選択中は代わりにQuakeDetailCard等を表示する排他表示になっている)。
  // 「戻る」ボタンで選択解除して一覧に戻った時に、検索結果や入力条件が
  // 消えてしまわないよう、アンマウントされないBottomDock側で保持する。
  const [eqdbSearch, setEqdbSearch] = useState(() => {
    const { start, end } = defaultEqdbDateRange();
    return {
      startDate: start, endDate: end,
      // 過去地震検索のデータソース("eqdb"=気象庁 震度データベース / "geppo"=地震月報ナビ)。
      // 初期値は従来通りeqdb。
      source: "eqdb",
      minMag: "0.0", maxInt: "1", sort: "S0", epicenterName: "",
      status: "", isSearching: false, hasSearched: false,
      results: [], loadingId: null,
    };
  });

  // 一覧(未選択状態)のスクロール位置を覚えておくためのref。
  // 地震を選択するとカード表示に排他的に切り替わり(keyが変わり)一覧側のDOM要素
  // ごと作り直されるため、選択した瞬間のスクロール位置を保存しておかないと、
  // 「戻る」で一覧に戻った時に必ず先頭に戻ってしまう。選択操作の直前
  // (handleSelectQuakeForScroll)で保存し、選択解除(戻る)で復元する。
  const listScrollTopRef = useRef(0);
  function handleSelectQuakeForScroll(id) {
    if (scrollRef.current) listScrollTopRef.current = scrollRef.current.scrollTop;
    killScrollMomentum();
    // 今見ているタブ(地震タブ/リアルタイムタブ)を選択のoriginとして渡す。
    // これにより、地震タブで選んだ地震がリアルタイムタブに、リアルタイムタブで
    // 選んだ地震が地震タブに、それぞれ反映されないようにする(App側で判定)。
    onSelectQuake(id, active);
    setSnapIndex(1);
  }

  // 津波タブ版のhandleSelectQuakeForScroll。地震タブと同じく、選択した瞬間に
  // パネルの高さを「中」に揃える。
  function handleSelectTsunamiForScroll(id) {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    killScrollMomentum();
    onSelectTsunami(id);
    setSnapIndex(1);
  }

  // 近傍地震一覧のスクロール位置。一覧→他の地震の詳細→一覧、と行き来する際、
  // NearbyQuakesPanel自体はDOMごと作り直される(=スクロール位置は自然には
  // 残らない)ため、一覧から離れる直前に保存しておき、一覧に戻ってきた時だけ
  // 復元する。pendingNearbyScrollRestoreRefは「次にスクロール位置を調整する
  // タイミングでは、0にリセットするのではなくこちらを復元してほしい」という
  // 1回限りの合図。
  const nearbyListScrollTopRef = useRef(0);
  const pendingNearbyScrollRestoreRef = useRef(false);

  // タブ切り替え、一覧⇄検索モードの切り替え、地震の選択/選択解除で表示中身が
  // 変わるたびに、ブラウザのスクロールアンカリングによりscrollTopが勝手に動き、
  // カードやヘッダーが隠れて見えることがあるため、そのたびに明示的にスクロール
  // 位置を調整する。
  // ただし「戻る」ボタンで選択解除して一覧に戻っただけ(タブ・モードは変わって
  // いない)場合は、先頭に戻すのではなく選択前のスクロール位置を復元する
  // (=一覧を下の方までスクロールして地震を選んだ後、戻ったら同じ場所に
  //  留まってほしい、という自然な挙動にするため)。
  const prevScrollDepsRef = useRef({ active, quakeViewMode, tsunamiViewMode, selectedQuakeId });
  useLayoutEffect(() => {
    if (!scrollRef.current) return;
    const prev = prevScrollDepsRef.current;
    const onlyDeselected =
      prev.active === active && prev.quakeViewMode === quakeViewMode && prev.tsunamiViewMode === tsunamiViewMode &&
      prev.selectedQuakeId != null && selectedQuakeId == null;

    // scrollTopを直接設定するだけで、一覧⇄詳細切り替え時の位置調整は十分。
    // 以前はここでoverflowをhidden→autoと切り替えていたが、iOS Safariで
    // ボタン要素(地震一覧の各行)がスクロールを受け付けなくなる不具合の
    // 原因になっていたため廃止した(killScrollMomentum側も参照)。
    const el = scrollRef.current;
    if (pendingNearbyScrollRestoreRef.current) {
      el.scrollTop = nearbyListScrollTopRef.current;
      pendingNearbyScrollRestoreRef.current = false;
    } else {
      // 緊急地震速報が発表中の時は、戻った一覧の先頭に速報カードが並ぶ(選択中は隠れていた)
      // ため、保存した位置ではなく先頭へ戻して、速報が見える状態にする。
      // eewIssuedは「発表中の速報があるか」で、選択中に速報の表示を隠している間もtrueのまま。
      el.scrollTop = (onlyDeselected && !eewIssued) ? listScrollTopRef.current : 0;
    }
    prevScrollDepsRef.current = { active, quakeViewMode, tsunamiViewMode, selectedQuakeId };
    // settingsPath(設定の階層メニュー内の画面遷移。例: ライセンス一覧→個別ライセンス詳細)や
    // stationDetailOpenKey(「各地の震度」の詳細画面)は、同じscrollRefを共有したまま
    // 中身の高さだけ変わる。これらの変化時にscrollTopをリセットしないと、深くスクロール
    // した状態で戻った時、新しい(短い)中身に対して古い(大きい)scrollTopが残ったままになり、
    // 中身が全部スクロールアウトして「フローティング内が何も表示されない」ように見える不具合が起きる。
  }, [active, selectedQuakeId, quakeViewMode, tsunamiViewMode, nearbyQuakeFor, settingsPath, stationDetailOpenKey, mechDetailOpen]);


  // 画面の高さ — 「全画面」スナップの基準になる
  // (表示領域を狭めている間は、その領域の高さ)
  const viewportH = useLogicalViewport().height;

  // タブボタンを「フローティングの右上」に独立して置く設定の時は、ナビ行(下部バー/左端レール)を出さない。
  const cornerTabs = tabPlacement === "corner";
  // ハンバーガー式(縦画面のみ)。フローティングは今までどおりで、カード右上のボタンで全画面にする。
  // 全画面の間だけ、左上のハンバーガーボタン(タブ一覧のドロワー)と、右上の「戻す」ボタンを出し、タブドックは出さない。
  const hamburger = tabPlacement === "hamburger" && !isWide;
  const [hamFullscreen, setHamFullscreen] = useState(false);
  const [hamMenuOpen, setHamMenuOpen] = useState(false);
  const [hamNotice, setHamNotice] = useState(null);
  const hamFs = hamburger && hamFullscreen;
  const NAV_ROW_HEIGHT  = cornerTabs || hamFs ? 0 : 66; // ナビ行の固定高さ(58pxボタン + 上下4pxパディング)。cornerTabsの時はナビ行なし
  const BOTTOM_OFFSET   = 32; // 親側の bottom:16px+safeArea の概算
  const TOP_GAP         = hamFs ? HAM_TOP_GAP : 56; // 全画面時に画面最上部へ残す余白

  // ハンドル行の高さ(HANDLE_HEIGHT)を変更した場合の差分。
  // 各スナップの固定高さは元々HANDLE_HEIGHT=18px前提で調整済みなので、
  // ここで差分を加算しておくことで、将来ハンドルの高さを変えても
  // 中身の表示領域(ここが本質)は変えずに済むようにしている。
  // 現在はHANDLE_HEIGHT=18のためこの差分は0。
  const HANDLE_HEIGHT_DELTA = HANDLE_HEIGHT - 18;

  // 0:低(閉) 1:中 2:中中 3:中高 4:高 5:全画面
  // 「高」「全画面」は、以前は表示中のタブの中身の実測高さ(naturalHeight)を
  // 元に計算していたが、これだと地震タブ(地震の件数や「各地の震度」展開で
  // 中身の長さが大きく変動する)だけ、気象/津波/警報/設定タブ(常に同じ
  // 「地図レイヤー」一覧を表示)と「高」「全画面」の高さがズレてしまっていた。
  // → タブごとの中身の長さには一切依存させず、常に同じ固定値/画面基準の
  //    値にすることで、どのタブでも「高」「全画面」が同じ高さになるようにする。
  //    中身がその高さより長い場合は、パネル内部のスクロール(scrollRef)に任せる。
  const highHeight = 390 + HANDLE_HEIGHT_DELTA; // 「高」の固定高さ(px)。地図レイヤー一覧(6項目)相当の目安(旧: 350)
  const fullscreenContentHeight = viewportH - TOP_GAP - BOTTOM_OFFSET - NAV_ROW_HEIGHT;

  // 「中」「中高」はタブによらず常に同じ高さになるよう固定pxで持つ
  // (地図レイヤー一覧で調整済みだった見た目の高さをそのまま定数化している)。
  const MID_FIXED     = 115 + HANDLE_HEIGHT_DELTA; // 「中」の固定高さ(px)
  // 「中中」の固定高さ(px)。「中」と「中高」の間に設ける中間スナップ。
  const MIDMID_FIXED = 200 + HANDLE_HEIGHT_DELTA;
  // 「中高」の固定高さ(px)。設定タブのトップメニュー(ヘッダー+5項目のカード)や、
  // 地震タブの検索フォーム(検索ボタンまで)がスクロールなしで丸ごと収まる高さを
  // 基準に調整している(旧: 222px)。検索フォーム側を見た目のバランスを保ちつつ
  // コンパクトに詰めることで、この高さのまま検索ボタンまで収まるようにしている。
  const MIDHIGH_FIXED = 290 + HANDLE_HEIGHT_DELTA;
  const GAP           = 20;  // 各スナップ間に必ず確保する最低差(px)
  const midHeight     = Math.min(MID_FIXED, highHeight - GAP * 2);
  const midHighHeight = Math.max(
    Math.min(MIDHIGH_FIXED, highHeight - GAP),
    midHeight + GAP
  );
  const midMidHeight = Math.max(
    Math.min(MIDMID_FIXED, midHighHeight - GAP),
    midHeight + GAP
  );

  // 地震を選択した直後にスナップする「低(カードのみ)」の高さ。
  // 完全に閉じる(0)ではなく、QuakeDetailCard 1枚(+ハンドル)がちょうど収まる
  // 高さにして、地図の震源付近が広く見えつつカードも確認できるようにする。
  const CARD_ONLY_HEIGHT = 96 + HANDLE_HEIGHT_DELTA; // QuakeDetailCard 1枚の実測目安(margin込み)
  const quakeLowHeight = Math.min(CARD_ONLY_HEIGHT, midHeight - GAP);

  const SNAP_HEIGHTS = [
    0,
    midHeight,
    midMidHeight,
    midHighHeight,
    highHeight,
    Math.max(fullscreenContentHeight, highHeight),
  ];
  // フローティングは、アプリを開いた最初から開いた状態にする(閉じた状態の
  // 0からは始めない)。開く高さは、タブ切り替え時と同じ基準
  // (リアルタイムタブは「中中」、それ以外は「中高」)に揃える。
  const [snapIndex, setSnapIndex] = useState(() => active === "realtime" ? 2 : 3);

  // 「今、自分(タブタップの開閉トグル)が開いた状態にしているか」を表すref。
  // タブ切り替えで開いた場合もここを立てておくことで、直後の同じタブの再タップで
  // 正しく閉じられるようにする(現在のsnapIndexの読み取りには依存しない)。
  // フローティングは最初から開いた状態で始まるため、初期値もtrueにしておく
  // (falseのままだと、起動直後の最初のタップが「閉じる」ではなく「開く」
  // (無変化)になってしまう)。
  const openedByTapRef = useRef(true);

  // 別のタブに切り替えた時は、フローティングを「中高」まで開く。
  // (同じタブを再タップした時の開閉トグルとは別物なので、prevActiveRefで
  // 「本当にタブが変わった時だけ」を判定している)
  // ただし、緊急地震速報の詳細を表示していて(eewDetailOpen)、かつフローティングが
  // 既に開いている(snapIndex !== 0)間は、タブを切り替えてもこの自動オープンを
  // 起こさない。EEW表示中に他のタブのボタンを押しても、開いているパネルの高さが
  // 勝手に変わらないようにするため。フローティングが閉じている時は、EEW表示中でも
  // このガードの対象外とする(閉じた状態を維持するだけなので、タブ切り替えの
  // 邪魔にはならない)。
  const prevActiveRef = useRef(active);
  useEffect(() => {
    if (prevActiveRef.current !== active) {
      if (!(eewDetailOpen && snapIndex !== 0)) {
        killScrollMomentum();
        // リアルタイムタブだけは、他のタブより一段低い「中中」で開く。
        setSnapIndex(active === "realtime" ? 2 : 3);
        openedByTapRef.current = true;
      }
    }
    prevActiveRef.current = active;
  }, [active, eewDetailOpen, snapIndex]);

  // 台風の時刻チップ(地図上)/台風一覧の項目をタップして詳細を選択した瞬間、
  // フローティングの高さを自動で「中中」にする(EEWの詳細を開いた時と同じ考え方)。
  // ただし、詳細カード内の予報タイムラインで時刻を切り替える操作(後述)は
  // 「選択が変わる」という点では同じだが、その都度パネルの高さを戻されると
  // 閲覧の邪魔になるため、「未選択→選択」に変わった瞬間だけを対象にする。
  const typhoonDetailKey = selectedTyphoonInfo
    ? `${selectedTyphoonInfo.id || ""}|${selectedTyphoonInfo.forecastTime || ""}`
    : null;
  const prevTyphoonDetailKeyRef = useRef(typhoonDetailKey);
  useEffect(() => {
    if (typhoonDetailKey && !prevTyphoonDetailKeyRef.current) {
      killScrollMomentum();
      setSnapIndex(2);
      openedByTapRef.current = true;
    }
    prevTyphoonDetailKeyRef.current = typhoonDetailKey;
  }, [typhoonDetailKey]);

  // アメダス観測点をタップした瞬間、フローティングが閉じていたら(または小さければ)
  // 「高」(中高のひとつ上)まで開いて詳細を見せる。すでに十分高い時は高さを変えない。
  // 選択が別の観測点に変わっただけの時も高さは変えない(「未選択→選択」の時だけ)。
  const amedasSelectedCode = selectedAmedasStation?.station?.code ?? null;
  const prevAmedasCodeRef = useRef(amedasSelectedCode);
  useEffect(() => {
    if (amedasSelectedCode && !prevAmedasCodeRef.current && snapIndex < 4) {
      killScrollMomentum();
      setSnapIndex(4);
      openedByTapRef.current = true;
    }
    prevAmedasCodeRef.current = amedasSelectedCode;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amedasSelectedCode]);
  // フローティングを完全に閉じたら、観測点の選択も解除する(台風と同じ)。
  // 「閉じた状態」ではなく「閉じる操作(0以外→0)」の時だけ解除する。
  // 閉じたまま観測点をタップした時は、選択と同時に開く処理が走るため、
  // 選択直後の snapIndex===0 で解除してしまうと選択が消えてしまう。
  const prevSnapForAmedasRef = useRef(snapIndex);
  useEffect(() => {
    const prev = prevSnapForAmedasRef.current;
    prevSnapForAmedasRef.current = snapIndex;
    if (snapIndex === 0 && prev > 0 && amedasSelectedCode) onClearAmedasStation?.();
  }, [snapIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  // フローティングが完全に閉じられたら(snapIndex===0)、台風の詳細選択も解除する。
  useEffect(() => {
    if (snapIndex === 0 && selectedTyphoonInfo != null) {
      onClearSelectedTyphoon?.();
    }
  }, [snapIndex, selectedTyphoonInfo, onClearSelectedTyphoon]);

  // 気象タブは、タブをタッチして開いた瞬間に必ず「中高」のひとつ下の「中中」にする。
  // (他のタブ全般に対する上のタブ切り替え効果は「中高」だが、気象タブだけは
  // 専用処理としてひとつ下の高さにしている)。ダブルタップで「高」まで開く挙動は
  // navDoubleTapSignal側の共通処理のままで、他タブと変わらない。
  // 緊急地震速報の詳細を表示中(eewDetailOpen)は、他のタブ切り替えガードと
  // 同じくこの高さ強制を行わない。
  const lastActiveForWeather = useRef(active);
  useEffect(() => {
    if (eewDetailOpen) {
      lastActiveForWeather.current = active;
      return;
    }
    if (lastActiveForWeather.current !== "weather" && active === "weather") {
      setSnapIndex(2);
    }
    lastActiveForWeather.current = active;
  }, [active, eewDetailOpen]);

  // 警報タブ版。地図タップ/一覧タップのどちらでエリアを選んでも(=なし→ありに
  // 変わったら)、詳細カードがしっかり見えるよう「中高」に揃える。地震・津波と
  // 違って「戻る」で選択解除した時に別の高さへ戻す処理は無く、一覧表示も
  // 同じ「中高」を使っているため、選択解除時は現在の高さのままでよい。
  const lastSelectedWarningArea = useRef(selectedWarningArea);
  useEffect(() => {
    if (lastSelectedWarningArea.current == null && selectedWarningArea != null) {
      setSnapIndex(3);
    }
    lastSelectedWarningArea.current = selectedWarningArea;
  }, [selectedWarningArea]);

  // 河川水位観測所のピンをタップした時も同様に「中高」に揃える。
  const lastSelectedRiverStation = useRef(selectedRiverStation);
  useEffect(() => {
    if (lastSelectedRiverStation.current == null && selectedRiverStation != null) {
      setSnapIndex(3);
    }
    lastSelectedRiverStation.current = selectedRiverStation;
  }, [selectedRiverStation]);

  // 緊急地震速報の詳細が開かれた瞬間、フローティングの高さを自動で「中中」にする。
  // EEWの内容(震源・予測震度など)が見える程度に開きつつ、地図もある程度隠れずに
  // 見える高さとしてちょうどいいため。閉じた時の高さの復元は行わない
  // (EEWは緊急性が高く、閉じた後にどの高さへ戻すべきかが自明ではないため)。
  const prevEewDetailOpenRef = useRef(eewDetailOpen);
  useEffect(() => {
    if (!prevEewDetailOpenRef.current && eewDetailOpen) {
      killScrollMomentum();
      setSnapIndex(2);
      openedByTapRef.current = true;
    }
    prevEewDetailOpenRef.current = eewDetailOpen;
  }, [eewDetailOpen]);

  // FAB(!ボタン)を押すたびに増える信号。eewDetailOpenが既にtrueのまま(例: 手元で
  // フローティングだけ閉じていた状態で、もう一度!ボタンを押して確認し直したい時)
  // だと上のuseEffectの「falseからtrueへの変化」という条件に引っかからず、
  // パネルが開き直されない(上部が見切れたまま/閉じたままになる)ことがあったため、
  // 値が変わるたびに必ず開き直す専用の信号として分けている。
  const isFirstEewOpenSignalRender = useRef(true);
  useEffect(() => {
    if (isFirstEewOpenSignalRender.current) {
      isFirstEewOpenSignalRender.current = false;
      return;
    }
    killScrollMomentum();
    setSnapIndex(2);
    openedByTapRef.current = true;
  }, [eewOpenSignal]);

  // タブバーで、既にアクティブなタブがもう一度タップされた時(navCollapseSignalの変化で検知)、
  // フローティングを開閉トグルする。前回タップ(またはタブ切り替え)で自分が開いたかどうかを
  // refで直接管理し、現在のsnapIndexの読み取り(ドラッグ操作等の影響を受けうる)には依存しないようにする。
  const isFirstNavCollapseRender = useRef(true);
  useEffect(() => {
    if (isFirstNavCollapseRender.current) {
      isFirstNavCollapseRender.current = false;
      return;
    }
    killScrollMomentum();
    // 緊急地震速報の詳細を表示中は、同じタブの再タップによる開閉トグルで
    // フローティングを閉じてしまわないようにする(EEWの内容を見せ続けるため)。
    // 閉じている(snapIndex===0)状態からの場合だけ、詳細が見える高さまで開く。
    if (eewDetailOpen) {
      openedByTapRef.current = true;
      if (snapIndex === 0) setSnapIndex(2);
      return;
    }
    if (openedByTapRef.current) {
      openedByTapRef.current = false;
      setSnapIndex(0);
    } else {
      openedByTapRef.current = true;
      // リアルタイムタブだけは、他のタブより一段低い「中中」で開く。
      setSnapIndex(active === "realtime" ? 2 : 3);
    }
  }, [navCollapseSignal]);

  // タブバーで、既にアクティブなタブをダブルタップした時、フローティングを一気に
  // 「高」(中高のひとつ上)まで開く。
  const isFirstNavDoubleTapRender = useRef(true);
  useEffect(() => {
    if (isFirstNavDoubleTapRender.current) {
      isFirstNavDoubleTapRender.current = false;
      return;
    }
    killScrollMomentum();
    openedByTapRef.current = true;
    setSnapIndex(4);
  }, [navDoubleTapSignal]);

  // 親から渡される layerOpen(真偽値)を 低(0)⇄高(4) として反映する。
  // ドラッグで内部的に決めたスナップを、ここで二重に上書きしないようrefで判定する。
  const lastLayerOpen = useRef(layerOpen);
  useEffect(() => {
    if (layerOpen !== lastLayerOpen.current) {
      lastLayerOpen.current = layerOpen;
      setSnapIndex(layerOpen ? (active === "quake" ? 3 : 4) : 0);
    }
  }, [layerOpen, active]);

  // 震央分布(地図上の丸)をタップして地震を選択した時も、一覧内から選んだ時
  // (handleSelectQuakeForScroll)と同じく、フローティングの高さを「中」に揃える。
  // mapSelectSignalは「丸がタップされるたびに1増える」だけの値なので、
  // 初回マウント時(値が変わっていない)には反応しないようにしておく。
  const lastMapSelectSignal = useRef(mapSelectSignal);
  useEffect(() => {
    if (mapSelectSignal !== lastMapSelectSignal.current) {
      lastMapSelectSignal.current = mapSelectSignal;
      setSnapIndex(1);
      // 近傍の地震一覧を開いたまま丸をタップした場合、一覧側の表示を優先してしまい
      // (a)フローティングに選んだ地震の詳細が出ない (b)他の丸が消えない、という
      // 2つの不具合につながるため、丸タップでの選択は一覧表示(nearbyQuakeFor)を
      // 閉じる。ただしnearbyOriginIdは残す — これは一覧内の行をタップして選んだ時
      // (NearbyQuakesPanelのonSelectQuake)と同じ挙動で、これを消してしまうと
      // 「戻る」を押した時に近傍一覧へ戻れず、最初の画面まで戻ってしまう。
      setNearbyQuakeFor(null);
    }
  }, [mapSelectSignal]);

  // 潮位観測点ピン(発令中の予報区分。潮位計モードでない間に自動表示しているもの)を
  // 地図上でタップした時、わざわざ「潮位計」モードへ切り替えてしまうと、見終わった後
  // また元のモード(直近の津波情報一覧など)へ手動で戻す一手間が発生してしまう。
  // そのため、tsunamiViewModeは変えずに(=見ていたモードのまま)、その場で観測点の
  // 詳細を表示する(TsunamiSection側でselectedTideStationCodeの有無を
  // viewModeより優先して判定するように変更している)。震央分布の丸タップ
  // (mapSelectSignal)と同じく「タップのたびに1増えるだけの値」パターンで、
  // 初回マウント時には反応しない。ここではフローティングの高さの調整だけ行う。
  const lastTideStationSelectSignal = useRef(tideStationSelectSignal);
  useEffect(() => {
    if (tideStationSelectSignal !== lastTideStationSelectSignal.current) {
      lastTideStationSelectSignal.current = tideStationSelectSignal;
      setSnapIndex(4); // 潮位の詳細がしっかり見えるよう「高」の高さに揃える
    }
  }, [tideStationSelectSignal]);

  // 地震の選択が「あり→なし」に変わった(=戻るボタンで選択解除された)ら、
  // 詳細カード表示の「中」から一覧表示の「中高」へ戻す。
  const lastSelectedQuakeId = useRef(selectedQuakeId);
  useEffect(() => {
    if (lastSelectedQuakeId.current != null && selectedQuakeId == null) {
      setSnapIndex(3);
    }
    lastSelectedQuakeId.current = selectedQuakeId;
  }, [selectedQuakeId]);

  // 津波タブ版。考え方は地震タブとまったく同じ。
  const lastSelectedTsunamiId = useRef(selectedTsunamiId);
  useEffect(() => {
    if (lastSelectedTsunamiId.current != null && selectedTsunamiId == null) {
      setSnapIndex(3);
    }
    lastSelectedTsunamiId.current = selectedTsunamiId;
  }, [selectedTsunamiId]);

  // 設定タブを開いた瞬間は、常にパネルの高さを「中高」にする
  // (トップメニューがスクロールなしで丸ごと見える高さのため)。
  // 設定タブから抜ける時も、行き先のタブに関わらず同じく「中高」にする
  // (他のタブ切り替え全般と同じ、通常の開閉挙動に揃えている)。
  // ただし、緊急地震速報の詳細を表示中(eewDetailOpen)は、この高さ強制を
  // 行わない。EEW表示中に設定タブへ切り替えても、フローティングの高さが
  // 勝手に変わらないようにするため(タブ切り替え全般でのeewDetailOpen中の
  // 挙動を、他のタブ切り替えガードと揃えている)。
  const lastActiveForSettings = useRef(active);
  useEffect(() => {
    if (eewDetailOpen) {
      lastActiveForSettings.current = active;
      return;
    }
    if (
      (lastActiveForSettings.current !== "settings" && active === "settings") ||
      (lastActiveForSettings.current === "settings" && active !== "settings")
    ) {
      setSnapIndex(3);
    }
    lastActiveForSettings.current = active;
  }, [active, eewDetailOpen]);

  // 津波警報テスト配信の「地図タップで選択」モード。ONになった瞬間、その時点の
  // 高さを覚えたうえでフローティングを完全にたたみ(低=0)、地図全体をタップできる
  // ようにする。OFFに戻った瞬間(予報区を選び終えた時・キャンセルした時のどちらも
  // App側ではtsunamiAreaPickActive=falseにするだけなので、ここでは真偽値の変化だけを
  // 見て判定する)、覚えておいた高さへ自動的に戻す。
  const preTsunamiPickSnapIndexRef = useRef(snapIndex);
  const lastTsunamiAreaPickActive = useRef(tsunamiAreaPickActive);
  useEffect(() => {
    if (!lastTsunamiAreaPickActive.current && tsunamiAreaPickActive) {
      preTsunamiPickSnapIndexRef.current = snapIndex; // ピック開始直前の高さを覚えておく
      setSnapIndex(0);
    } else if (lastTsunamiAreaPickActive.current && !tsunamiAreaPickActive) {
      setSnapIndex(preTsunamiPickSnapIndexRef.current); // 覚えておいた高さに戻す
    }
    lastTsunamiAreaPickActive.current = tsunamiAreaPickActive;
  }, [tsunamiAreaPickActive]);

  // 長周期階級の地図タップ選択中も、津波ピックと同様にパネルをたたんで地図を全面タップ可能にする。
  const preLpPickSnapIndexRef = useRef(snapIndex);
  const lastLpPickActive = useRef(!!quakeLpPickActive);
  useEffect(() => {
    const now = !!quakeLpPickActive;
    if (!lastLpPickActive.current && now) {
      preLpPickSnapIndexRef.current = snapIndex;
      setSnapIndex(0);
    } else if (lastLpPickActive.current && !now) {
      setSnapIndex(preLpPickSnapIndexRef.current);
    }
    lastLpPickActive.current = now;
  }, [quakeLpPickActive]);

  function handleSnap(newIndex) {
    setSnapIndex(newIndex);
    const shouldOpen = newIndex > 0;
    if (shouldOpen !== layerOpen) {
      lastLayerOpen.current = shouldOpen;
      onLayerOpenChange(shouldOpen);
    }
  }

  // ハンバーガー式の全画面の間は、高さを最大(全画面)に固定し、ドラッグでは動かさない。
  const { height: currentHeight, isDragging, handlePointerDown: handlePointerDownRaw } =
    useSnapDrag({ heights: SNAP_HEIGHTS, index: hamFs ? SNAP_HEIGHTS.length - 1 : snapIndex, onSnap: hamFs ? () => {} : handleSnap });
  const handlePointerDown = hamFs ? () => {} : handlePointerDownRaw;
  const tabRowMovedRef = useRef(false);
  const tabRowStartYRef = useRef(0);

  // 開閉トランジション・ドラッグ中だけ軽量モードにする:
  // border-radius / height のような「レイアウトに影響するプロパティ」を
  // 大きく・複雑な屈折フィルタ付きの要素でアニメーションさせると、
  // ブラウザがフレームごとにbackdrop-filter+SVGフィルタを再計算するため重くなる。
  // 動いている間だけ屈折SVGフィルタを外し、blurも軽くして、
  // 静止したら元のリッチな質感に戻す。
  const [settled, setSettled] = useState(true);
  const settleTimer = useRef(null);
  function scheduleSettle(delay = 460) {
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => setSettled(true), delay);
  }
  useEffect(() => {
    setSettled(false);
    scheduleSettle(460);
    return () => clearTimeout(settleTimer.current);
  }, [snapIndex]);
  useEffect(() => {
    if (isDragging) { setSettled(false); clearTimeout(settleTimer.current); }
  }, [isDragging]);

  // タブ切り替え(active変化)でも中身の自然な高さが変わり、パネルの高さが
  // アニメーションで追従する。この高さ変化中も、スナップ切り替え時と同様に
  // 重い屈折フィルタを一時的に外して軽量モードにする。
  useEffect(() => {
    setSettled(false);
    scheduleSettle(460);
  }, [active]);

  // 角丸は「現在のガラス全体の実際の高さ」と「開き具合」から直接算出する。
  // 999pxのような巨大な値をそのままトランジションさせると、中間状態で
  // border-radiusが箱の寸法を超えてクランプされ、丸が膨らんで歪な円形に
  // なってしまうため、999は一切使わない。
  // 下の角丸はナビ行(高さ66固定)に合わせて常に33pxで一定。
  // 上の角丸は、閉じている時は下と揃えて完全な丸ピルにし(33px)、
  // 開くにつれて少しだけ締まった26pxへ滑らかに変化させる
  // — 26〜33はどちらも箱の最小高さ(66, 半分33)を超えない安全な値なので、
  // 補間の途中でも歪みは発生しない(「高」を超えて全画面へ伸びる間もtopRadiusは26で頭打ち)。
  const BOTTOM_RADIUS = cornerTabs ? 26 : NAV_ROW_HEIGHT / 2; // 33px(ナビ行なしの時は上の角丸と同じ26px)
  // openProgressは「高」の固定高さ(highHeight)を基準にする。
  // 以前はnaturalHeight(タブごとに変わる中身の実測高さ)を分母にしていたため、
  // 同じスナップ高さでもタブによってopenProgressが変わり、地震タブだけ
  // 上の角丸が他タブと微妙に異なって見える原因になっていた。
  const openProgress = Math.min(1, Math.max(0, currentHeight / highHeight));
  const topRadius    = BOTTOM_RADIUS + (26 - BOTTOM_RADIUS) * openProgress;
  const bottomRadius = BOTTOM_RADIUS;

  /* ── ナビ行スワイプ選択（%ベース連続追従方式）────────────────
     タブは flex:1 で等幅。ハイライトの left/width は、ナビ行の
     「左右パディングを除いた内側領域」を基準にした % で一貫管理する。
     NAV_PAD_X は JSX 側の padding と必ず一致させること(ズレ防止)。
     端のタブでハイライトが外枠ぎりぎりに接しないよう、左右に
     十分な余白(NAV_PAD_X)を確保している。 */
  const NAV_PAD_X = 8; // ナビ行の左右パディング[px]。JSXのpaddingと一致させる
  const navRowRef    = useRef(null);
  const navPointerId = useRef(null);
  const navMoved     = useRef(false);
  const navStartX    = useRef(0);
  const navStartY    = useRef(0);
  const N = NAV.length;                       // タブ数
  const tabW = 100 / N;                       // 1タブの幅 [%]（内側領域基準）

  const activeIndex = NAV.findIndex(n => n.id === navActive);
  const [highlightLeft, setHighlightLeft] = useState(activeIndex * tabW);
  const [navDragging,   setNavDragging]   = useState(false);
  const [navPressed,    setNavPressed]    = useState(false);  // 指が触れている間ずっとtrue(タップ/ドラッグ問わず)
  const [previewIdx,    setPreviewIdx]    = useState(null);  // ドラッグ中の最近傍index

  // active が外部から変わった時（タップ以外の切替）にハイライトを追従させる
  useEffect(() => {
    if (!navDragging) {
      setHighlightLeft(activeIndex * tabW);
    }
  }, [activeIndex, navDragging, tabW]);

  // clientX → 内側領域(左右NAV_PAD_X除外)を基準にした正規化 left [%]
  function clientXToLeft(clientX) {
    const row = navRowRef.current;
    if (!row) return activeIndex * tabW;
    const { left, width } = row.getBoundingClientRect();
    const innerLeft  = left + NAV_PAD_X;
    const innerWidth = width - NAV_PAD_X * 2;
    const ratio = Math.max(0, Math.min(1, (clientX - innerLeft) / innerWidth));
    return ratio * 100;              // % 値（内側領域基準）
  }

  // clientX に最も近いタブの index を返す
  function clientXToIndex(clientX) {
    const pct = clientXToLeft(clientX);          // 0–100（内側領域基準）
    return Math.max(0, Math.min(N - 1, Math.round(pct / tabW - 0.5)));
  }

  function handleNavPointerDown(e) {
    navPointerId.current = e.pointerId;
    navMoved.current     = false;
    navStartX.current    = e.clientX;
    navStartY.current    = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
    const idx = clientXToIndex(e.clientX);
    setPreviewIdx(idx);
    setNavPressed(true);
    // ここでは navDragging を立てない。
    // navDragging=true は transition を切るためのフラグなので、
    // まだ指が動いていない(タップの可能性がある)段階では
    // transition を有効なままにしておき、目的のタブへ
    // スライドして移動するアニメーションを見せる。
    setHighlightLeft(idx * tabW);
  }

  function handleNavPointerMove(e) {
    if (navPointerId.current !== e.pointerId) return;
    // フローティングが閉じている時に、ナビ行を上にスワイプしたら、タブ選択ではなく
    // フローティングの高さを動かす操作として引き継ぐ(以降はuseSnapDragが指に追従する)。
    if (!isWide && !cornerTabs && snapIndex === 0 && !navMoved.current) {
      const dy = navStartY.current - e.clientY;
      if (dy > 6 && dy > Math.abs(e.clientX - navStartX.current)) {
        navPointerId.current = null;
        navMoved.current = true; // この後のclickでタブが選ばれないようにする
        setNavDragging(false);
        setNavPressed(false);
        setPreviewIdx(null);
        setHighlightLeft(activeIndex * tabW);
        handlePointerDown({ clientY: navStartY.current, preventDefault() {} });
        return;
      }
    }
    if (Math.abs(e.clientX - navStartX.current) > 3 && !navMoved.current) {
      // ここで初めて「実際のドラッグ」と確定する。
      // この瞬間から transition を切って指に即座追従させる。
      navMoved.current = true;
      setNavDragging(true);
    }
    const idx = clientXToIndex(e.clientX);
    setPreviewIdx(idx);
    if (navMoved.current) {
      // ドラッグ確定後は、指の連続位置にハイライトを追従させる
      const raw = clientXToLeft(e.clientX) - tabW / 2;
      setHighlightLeft(Math.max(0, Math.min(100 - tabW, raw)));
    } else {
      // まだタップ相当の間はタブ中心に置いたまま(スライドで追いつく)
      setHighlightLeft(idx * tabW);
    }
  }

  function handleNavPointerUp(e) {
    if (navPointerId.current !== e.pointerId) return;
    navPointerId.current = null;
    const idx = clientXToIndex(e.clientX);
    setNavDragging(false);
    setNavPressed(false);
    setPreviewIdx(null);
    setHighlightLeft(idx * tabW);
    onNav(NAV[idx].id);
  }

  // タップ(pointermove なし)は click でも拾えるようフォールバック。
  // タップ回数(シングル/ダブル)の判定は、ここでは一切行わない。
  // 1回の物理タップに対して pointerup(handleNavPointerUp)とclick(この関数)の
  // 両方から onNav が呼ばれる点も含め、判定はすべてApp側のhandleNavTapに一本化する
  // (SideNavRailのhandleClickと同じ考え方)。以前はここにも独自のダブルタップ判定
  // (lastTapTime/DOUBLE_TAP_MS)を持っていたが、App側の判定(navCollapseSignal/
  // navDoubleTapSignal、80ms/400msの窓)と別々のタイマーが同時に動くことになり、
  // 判定窓のズレ(320ms vs 400ms)や layerOpen と snapIndex の不整合により
  // ダブルタップが効かない・動作が不安定になる原因になっていたため撤去した。
  function handleNavClick(id) {
    if (navMoved.current) return;   // ドラッグ完了後の二重発火を防ぐ

    const idx = NAV.findIndex(n => n.id === id);
    setHighlightLeft(idx * tabW);
    onNav(id);
  }

  // ドラッグ中はプレビューindex、そうでなければactiveをハイライト表示に使う
  const displayIdx = navDragging && previewIdx != null ? previewIdx : activeIndex;

  // 戻るボタンの下端オフセット。パネル本体(currentHeight)+ナビ行(NAV_ROW_HEIGHT)+
  // 少し余白、を常に足し上げているため、ドラッグ中も含めてパネルの高さに追従する。
  // cornerTabs(縦画面)の時は、パネルの上の右端にタブ群(横並び1行)が載るため、その分だけ上にずらす。
  // ハンバーガー式のフローティング中は、カード右上の「全画面」ボタンの分も、戻るボタン類を上にずらす。
  const cornerTabsOffset = (cornerTabs || (hamburger && !hamFs && currentHeight > 0)) && !isWide ? CORNER_TAB_ROW_HEIGHT : 0;
  const backButtonBottom = currentHeight + NAV_ROW_HEIGHT + 12 + cornerTabsOffset;
  // 横画面でフローティングの右隣に出すボタン類の上端。cornerTabsの時は、右上に載るタブ群の下に置く。
  // 縦画面で、パネルが開いていて、タブ群がパネルの上辺につながっている状態か。
  const tabsAttached = cornerTabs && !isWide && currentHeight > 0;
  // cornerTabs(横画面)の時は、パネルの右にタブ群(縦並び)が付くので、ボタン類はその右に出す(縦位置は変えない。下に置くと、背の高いメニューが画面下で見切れる)。
  const wideBtnLeftExtra = cornerTabs ? CORNER_TAB_SIZE + CORNER_TAB_PAD * 2 : 0;
  // 戻るボタン・観測点のオン/オフボタンは、従来どおりタブ群の下に置く(小さいので収まる)。
  const wideSmallBtnTop = wideAnchorRect ? wideAnchorRect.top + 16 + (cornerTabs ? CORNER_TAB_STACK_HEIGHT + CORNER_TAB_FILLET + 12 : 0) : 0;
  const wideBtnTop = wideAnchorRect ? wideAnchorRect.top + 16 : 0;

  // 緊急地震速報のFAB/戻るボタンを出すかどうか(取消済みでないEEWが1件でもあるか)。
  const hasActiveEew = eews.some(e => !e.cancelled);

  // ハンバーガー式: 緊急地震速報が新しく届いたら、メニューを閉じ、フローティングに戻して、地震タブ(リアルタイム=地図)に切り替える。
  // 取消・終了では動かさない。過去の速報の再生では切り替えない(detectNewActiveEew)。
  const prevEewIdsRef = useRef(null);
  useEffect(() => {
    const { ids, arrived } = detectNewActiveEew(prevEewIdsRef.current, eews);
    prevEewIdsRef.current = ids;
    if (!arrived || !hamburger) return;
    setHamMenuOpen(false);
    setHamFullscreen(false);
    if (navActive !== "quake") onNav("quake");
    if (quakeViewMode !== "realtime") onQuakeViewModeChange?.("realtime");
    setHamNotice("緊急地震速報を受信。地震タブに切り替えました");
  }, [eews, hamburger]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!hamNotice) return undefined;
    const t = setTimeout(() => setHamNotice(null), HAM_NOTICE_MS);
    return () => clearTimeout(t);
  }, [hamNotice]);
  // 配置をハンバーガー式から変えた時は、全画面・メニューの状態を残さない。
  useEffect(() => {
    if (!hamburger) { setHamFullscreen(false); setHamMenuOpen(false); }
  }, [hamburger]);

  // 「戻るボタンの位置」(right:16, bottom:backButtonBottom)を、他のタブ固有の
  // 戻るボタン/切替ボタン群がすでに使っているかどうか。使っている場合だけ、
  // びっくりボタンをその左側にずらす(同時に2つ出ても重ならないようにする)。
  // eewDetailOpen中は他タブの戻るボタン自体を出さない(下の各ブロックで
  // !eewDetailOpen && を付けている)ため、ここでは判定用に元の条件だけを見る。
  const otherBackSlotOccupied =
    (active === "quake" && selectedQuakeId != null) ||
    (active === "tsunami" && (
      selectedTsunamiId != null ||
      selectedTideStationCode != null ||
      (activeTsunami != null && !causingQuakeFound)
    )) ||
    (active === "settings" && settingsPath.length > 0);

  return (
    <>
      {/* デバッグの項目と数値だけを常時出す。縦画面は地図左端、
          横画面はフローティングの右横。 */}
      {experimentalFeaturesEnabled && debugInspectorEnabled && debugDisplayMode !== "card" && selectedQuakeId == null && (!isWide || wideAnchorRect) && (
        <Suspense fallback={null}>
          <DebugEdgeList
            events={shakeEvents}
            estimates={epicenterEstimates}
            selectedId={debugSelectedId}
            onSelect={onDebugSelect}
            tokens={tokens}
            replayPlayer={replayPlayer}
            left={isWide ? wideAnchorRect.right + wideBtnLeftExtra + 14 : 14}
            top={isWide ? wideSmallBtnTop + 56 : null}
            compact={isWide}
          />
        </Suspense>
      )}
      {/* 広い画面では、SideNavRail(タブ部分)はApp側で共有のGlassの中に
          BottomDockと並べて描画するため、ここでは出さない。 */}

      {/* 緊急地震速報のFAB／戻るボタン — 通常は地震タブの戻るボタンと全く同じ位置
          (right:16, backButtonBottom)に出す。詳細表示中(eewDetailOpen)は他タブの
          戻るボタンを隠すため、この位置を独占できる。詳細表示前(FABの状態)に
          他タブの戻るボタン等がすでにその位置を使っている場合だけ、びっくりボタンを
          左にずらして重ならないようにする。
          リアルタイムタブでは、下のコンテンツ側(eewDetailOpen判定のternary)で
          アクティブな緊急地震速報を常にそのままフローティングへ表示するため、
          タップして開く/閉じるという操作自体が不要になる。そのためこのFAB/
          戻るボタン自体をリアルタイムタブでは出さない。 */}
      {hasActiveEew && active !== "realtime" && (eewDetailOpen || (active !== "weather" && active !== "alert")) && (
        isWide && wideAnchorRect ? createPortal(
          <div style={{
            position: "fixed",
            left: (!eewDetailOpen && otherBackSlotOccupied) ? wideAnchorRect.right + 12 + 56 : wideAnchorRect.right + 12,
            top: wideSmallBtnTop,
            zIndex: 50,
          }}>
            {eewDetailOpen ? (
              <BackToListButton onClick={onCloseEewDetail} label="閉じる"/>
            ) : (
              <EewFabButton onClick={onOpenEewDetail}/>
            )}
          </div>,
          document.body
        ) : (
        <div style={{
          position: "absolute",
          right: (!eewDetailOpen && otherBackSlotOccupied) ? 16 + 56 : 16,
          bottom: backButtonBottom,
          transition: isDragging ? "none" : "bottom 0.4s cubic-bezier(.22,1,.36,1), right 0.25s cubic-bezier(.22,1,.36,1)",
          zIndex: 10,
        }}>
          {eewDetailOpen ? (
            <BackToListButton onClick={onCloseEewDetail} label="閉じる"/>
          ) : (
            <EewFabButton onClick={onOpenEewDetail}/>
          )}
        </div>
        )
      )}

      {/* 地震検索FAB — リアルタイム(地震タブ)で地震を選択しておらず、緊急地震速報の詳細も
          開いていない間、パネルのすぐ上(戻るボタンと同じ位置)に浮かぶ虫眼鏡の丸ボタン
          (緊急地震速報の発表中も出す)。
          押すと地震検索画面(quakeViewMode: "search")に切り替わる。地震を選択している間は、
          同じ位置を戻るボタンが使うため出さない。 */}
      {!eewDetailOpen && active === "realtime" && selectedQuakeId == null && (
        isWide && wideAnchorRect ? createPortal(
          <div style={{
            position: "fixed",
            left: wideAnchorRect.right + 12,
            top: wideSmallBtnTop,
            zIndex: 50,
          }}>
            <SearchFabButton onClick={() => { killScrollMomentum(); setQuakeViewMode("search"); }}/>
          </div>,
          document.body
        ) : (
        <div style={{
          position: "absolute",
          right: 16,
          bottom: backButtonBottom,
          transition: isDragging ? "none" : "bottom 0.4s cubic-bezier(.22,1,.36,1)",
          zIndex: 10,
        }}>
          <SearchFabButton onClick={() => { killScrollMomentum(); setQuakeViewMode("search"); }}/>
        </div>
        )
      )}

      {/* 地震検索画面の「戻る」ボタン — 検索画面(地震を選択していない状態)から
          リアルタイムへ戻る。地震を選択している間は、下の地震用の戻るボタン
          (選択解除→検索結果に戻る)が同じ位置を使う。 */}
      {!eewDetailOpen && active === "quake" && selectedQuakeId == null && (
        isWide && wideAnchorRect ? createPortal(
          <div style={{
            position: "fixed",
            left: wideAnchorRect.right + 12,
            top: wideSmallBtnTop,
            zIndex: 50,
          }}>
            <BackToListButton onClick={() => { killScrollMomentum(); setQuakeViewMode("realtime"); }} label="リアルタイムに戻る"/>
          </div>,
          document.body
        ) : (
        <div style={{
          position: "absolute",
          right: 16,
          bottom: backButtonBottom,
          transition: isDragging ? "none" : "bottom 0.4s cubic-bezier(.22,1,.36,1)",
          zIndex: 10,
        }}>
          <BackToListButton onClick={() => { killScrollMomentum(); setQuakeViewMode("realtime"); }} label="リアルタイムに戻る"/>
        </div>
        )
      )}

      {/* 戻るボタン — 地震を選択している間だけ、パネルのすぐ上に浮かぶ。
          Glass(パネル本体)の兄弟として置くことで、currentHeightの変化
          (ドラッグ含む)にそのまま追従できるようにしている。
          リアルタイムタブの「直近の地震一覧」から選んだ場合も、地震タブと
          全く同じ詳細表示になるため、この戻るボタンも同様に出す。
          緊急地震速報の詳細を表示している間は、その位置をびっくりボタン側の
          「戻る」ボタンが使うため、ここでは出さない。 */}
      {!eewDetailOpen && (active === "quake" || active === "realtime") && selectedQuakeId != null && (
        isWide && wideAnchorRect ? createPortal(
          <div style={{
            position: "fixed",
            left: wideAnchorRect.right + 12,
            top: wideSmallBtnTop,
            zIndex: 50,
          }}>
            <BackToListButton
              onClick={handleBackFromQuake}
              label={backFromQuakeLabel}
            />
            <div style={{ marginTop: 12 }}>
              {areaFillEnabled && (
                <StationMarkerToggleButton visible={stationMarkersVisible} onClick={onToggleStationMarkersVisible}/>
              )}
            </div>
          </div>,
          document.body
        ) : (
        <div style={{
          position: "absolute",
          right: 16,
          bottom: backButtonBottom,
          transition: isDragging ? "none" : "bottom 0.4s cubic-bezier(.22,1,.36,1)",
          zIndex: 10,
        }}>
          <div style={{ marginBottom: 12 }}>
            {areaFillEnabled && (
              <StationMarkerToggleButton visible={stationMarkersVisible} onClick={onToggleStationMarkersVisible}/>
            )}
          </div>
          <BackToListButton
            onClick={handleBackFromQuake}
            label={backFromQuakeLabel}
          />
        </div>
        )
      )}

      {/* 津波タブ版。地震タブの戻るボタンと全く同じ考え方。
          ボタン群を出す条件は3通りある(いずれか1つで表示):
            1. 個別の津波情報を選択中(戻るボタン)
            2. 潮位観測点を選択中(戻るボタン。潮位計モードに限らない — 直近一覧などを
               見ながら地図の観測点ピンをタップした場合も、モードは切り替えずその場で
               詳細を出すため)
            3. 現在進行形の津波情報がある(一覧に戻るものが無くても、潮位観測点
               オンオフボタンだけは出す。「引き起こした地震」を見ている間は
               その地震の震度観測点用に同じ枠を使うため出さない)
          観測点表示切替ボタンは、「引き起こした地震」を表示している間は震度観測点用
          (stationMarkersVisible)、それ以外で有効な津波情報がある間は潮位観測点用
          (tideStationMarkersVisible)を出す。両方同時に出ることはない。 */}
      {!eewDetailOpen && active === "tsunami" && (
        selectedTsunamiId != null ||
        selectedTideStationCode != null ||
        (activeTsunami != null && !causingQuakeFound)
      ) && (
        isWide && wideAnchorRect ? createPortal(
          <div style={{
            position: "fixed",
            left: wideAnchorRect.right + 12,
            top: wideSmallBtnTop,
            zIndex: 50,
          }}>
            {(selectedTsunamiId != null || selectedTideStationCode != null) && (
              <BackToListButton
                onClick={handleBackFromTsunami}
                label={backFromTsunamiLabel}
              />
            )}
            {causingQuakeFound ? (
              <div style={{ marginTop: 12 }}>
                <StationMarkerToggleButton visible={stationMarkersVisible} onClick={onToggleStationMarkersVisible}/>
              </div>
            ) : activeTsunami != null && !isViewingPastTsunami && tsunamiViewMode !== "tidegauge" && (
              <div style={{ marginTop: 12 }}>
                <StationMarkerToggleButton visible={tideStationMarkersVisible} onClick={onToggleTideStationMarkersVisible}/>
              </div>
            )}
          </div>,
          document.body
        ) : (
        <div style={{
          position: "absolute",
          right: 16,
          bottom: backButtonBottom,
          transition: isDragging ? "none" : "bottom 0.4s cubic-bezier(.22,1,.36,1)",
          zIndex: 10,
        }}>
          {causingQuakeFound ? (
            <div style={{ marginBottom: 12 }}>
              <StationMarkerToggleButton visible={stationMarkersVisible} onClick={onToggleStationMarkersVisible}/>
            </div>
          ) : activeTsunami != null && !isViewingPastTsunami && tsunamiViewMode !== "tidegauge" && (
            <div style={{ marginBottom: 12 }}>
              <StationMarkerToggleButton visible={tideStationMarkersVisible} onClick={onToggleTideStationMarkersVisible}/>
            </div>
          )}
          {(selectedTsunamiId != null || selectedTideStationCode != null) && (
            <BackToListButton
              onClick={handleBackFromTsunami}
              label={backFromTsunamiLabel}
            />
          )}
        </div>
        )
      )}

      {/* 警報タブ用 — エリアを選択(タップ/一覧選択)している間は、地震・津波・
          設定タブと全く同じ「戻るボタンの枠」(フローティング外部、right:16・
          bottom:backButtonBottom。横画面ではパネル右上の外側)に戻るボタンを浮かべる。
          選択していない(一覧表示中の)間は、気象タブと全く同じ考え方で、
          同じ枠にキキクル(土砂/浸水)を切り替えるくの字メニューを浮かべる。 */}
      {!eewDetailOpen && active === "alert" && (
        isWide && wideAnchorRect ? createPortal(
          <>
          <div style={{
            position: "fixed",
            left: wideAnchorRect.right + ((selectedWarningArea != null || selectedRiverStation != null) ? 0 : wideBtnLeftExtra) + 12,
            top: (selectedWarningArea != null || selectedRiverStation != null) ? wideSmallBtnTop : wideBtnTop,
            zIndex: 50,
            // 緊急地震速報の!ボタンは、気象・警報タブではこの枠の中に並べる
            // (メニューが開いて広がっても重ならないように)。
            display: "flex", alignItems: "flex-start", gap: 12,
          }}>
            {selectedWarningArea != null || selectedRiverStation != null ? (
              <BackToListButton
                onClick={selectedRiverStation != null ? () => onSelectRiverStation?.(null) : onBackFromWarningArea}
                label={selectedRiverStation != null ? "一覧に戻る" : "警報一覧に戻る"}
              />
            ) : (
              <AlertMenuFloating
                open={alertMenuOpen}
                onToggle={() => setAlertMenuOpen(v => !v)}
                growUp={false}
                itemStates={alertMenuItemStates}
                onToggleItem={handleToggleAlertMenuItem}
              />
            )}
            {hasActiveEew && <EewFabButton onClick={onOpenEewDetail}/>}
          </div>
          {/* キキクルの時刻スライダー(横画面) — 気象タブの各時刻スライダーと同じく、
              展開メニューが閉じている間だけ、パネルの右側・画面下端に沿って
              横いっぱいに浮かべる。1/3/24時間降水量と全く同じPrecipTimeSliderを
              流用し、ラベルの出し方(formatLabel)だけキキクル用に差し替える。 */}
          {alertLayerMode && riskFrames && riskFrameIndex != null && !alertMenuOpen && (
            <div style={{
              position: "fixed",
              left: wideAnchorRect.right + wideBtnLeftExtra + 12,
              right: 16,
              bottom: 16,
              zIndex: 50,
            }}>
              <PrecipTimeSlider
                frames={riskFrames}
                frameIndex={riskFrameIndex}
                onChangeFrameIndex={setRiskFrameIndex}
                formatLabel={formatRiskFrameLabel}
              />
            </div>
          )}
          </>,
          document.body
        ) : (
        <div style={{
          position: "absolute",
          left: 16,
          right: 16,
          bottom: backButtonBottom,
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "flex-end",
          gap: 8,
          transition: isDragging ? "none" : "bottom 0.4s cubic-bezier(.22,1,.36,1)",
          zIndex: 10,
        }}>
          {/* キキクルの時刻スライダー — 展開メニューが閉じている間だけ、
              ボタンの左側いっぱいに表示する(気象タブの各時刻スライダーと同じ考え方)。 */}
          {alertLayerMode && riskFrames && riskFrameIndex != null && !alertMenuOpen && (
            <PrecipTimeSlider
              frames={riskFrames}
              frameIndex={riskFrameIndex}
              onChangeFrameIndex={setRiskFrameIndex}
              formatLabel={formatRiskFrameLabel}
            />
          )}
          {/* 緊急地震速報の!ボタン — メニュー・スライダーと同じ行に並べて、重ならないようにする。 */}
          {hasActiveEew && <EewFabButton onClick={onOpenEewDetail}/>}
          {selectedWarningArea != null || selectedRiverStation != null ? (
            <BackToListButton
              onClick={selectedRiverStation != null ? () => onSelectRiverStation?.(null) : onBackFromWarningArea}
              label={selectedRiverStation != null ? "一覧に戻る" : "警報一覧に戻る"}
            />
          ) : (
            <AlertMenuFloating
              open={alertMenuOpen}
              onToggle={() => setAlertMenuOpen(v => !v)}
              growUp={true}
              itemStates={alertMenuItemStates}
              onToggleItem={handleToggleAlertMenuItem}
            />
          )}
        </div>
        )
      )}

      {/* 気象タブ用 — 地震・津波・設定タブと全く同じ「戻るボタンの枠」
          (right:16, bottom:backButtonBottom)を使って、雨雲レーダー等のメニューを
          開閉するボタンを浮かべる。気象タブにいる間はいつでも出す。開くとボタンの
          すぐ上に簡易メニューが現れ、くの字アイコンが下向きに反転する。もう一度
          押すと閉じて元の上向きに戻る。 */}
      {!eewDetailOpen && active === "weather" && (
        isWide && wideAnchorRect ? createPortal(
          <>
          <div style={{
            position: "fixed",
            left: wideAnchorRect.right + ((selectedTyphoonInfo || amedasSelectedCode) ? 0 : wideBtnLeftExtra) + 12,
            top: (selectedTyphoonInfo || amedasSelectedCode) ? wideSmallBtnTop : wideBtnTop,
            zIndex: 50,
            // 緊急地震速報の!ボタンは、気象・警報タブではこの枠の中に並べる
            // (メニューが開いて広がっても重ならないように)。
            display: "flex", alignItems: "flex-start", gap: 12,
          }}>
            {amedasSelectedCode ? (
              <BackToListButton onClick={onClearAmedasStation} label="アメダスの表示に戻る"/>
            ) : selectedTyphoonInfo ? (
              <BackToListButton onClick={handleBackFromTyphoon} label="台風一覧に戻る"/>
            ) : (
              <WeatherMenuFloating open={weatherMenuOpen} onToggle={() => setWeatherMenuOpen(v => !v)} growUp={false} itemStates={weatherMenuItemStates} onToggleItem={handleToggleWeatherMenuItem} hasActiveTyphoons={hasActiveTyphoons}/>
            )}
            {hasActiveEew && <EewFabButton onClick={onOpenEewDetail}/>}
          </div>
          {/* アメダスの時刻スライダー(横画面)。雨雲レーダーと併用中は1段上に積む。 */}
          {amedasSliderEl && (
            <div style={{
              position: "fixed",
              left: wideAnchorRect.right + wideBtnLeftExtra + 12,
              right: 16,
              bottom: amedasStacked ? 16 + 56 : 16,
              zIndex: 50,
              display: "flex",
            }}>{amedasSliderEl}</div>
          )}
          {/* 雨雲レーダーの時刻スライダー(横画面) — 縦画面の時と同じく、展開メニューが
              閉じている間だけ表示する。縦画面ではボタンのすぐ上に置いているが、
              横画面ではパネルの右側・画面下端に沿って横いっぱいに浮かべる。 */}
          {nowcastEnabled && !weatherMenuOpen && (
            <div style={{
              position: "fixed",
              left: wideAnchorRect.right + wideBtnLeftExtra + 12,
              right: 16,
              bottom: 16, // サイドバー(SideNavRail)側のフローティングと同じ bottom:16 に揃える
              zIndex: 50,
            }}>
              <NowcastTimeSlider
                frames={nowcastLinkedFrames}
                frameIndex={nowcastFrameIndex ?? 0}
                onChangeFrameIndex={setNowcastFrameIndex}
                hidePlay={amedasLinked}
              />
            </div>
          )}
          {/* 1/3/24時間降水量の時刻スライダー(横画面)。雨雲レーダーとは排他なので
              同時に両方出ることは無いが、念のため同じ条件(展開メニューが閉じている
              間だけ)で出す。 */}
          {precipMode && !weatherMenuOpen && (
            <div style={{
              position: "fixed",
              left: wideAnchorRect.right + wideBtnLeftExtra + 12,
              right: 16,
              bottom: 16,
              zIndex: 50,
            }}>
              <PrecipTimeSlider
                frames={precipLinkedFrames}
                frameIndex={precipFrameIndex ?? 0}
                onChangeFrameIndex={setPrecipFrameIndex}
                hidePlay={amedasLinked}
              />
            </div>
          )}
          {/* 天気分布予報の時刻スライダー(横画面)。他とは全て排他。 */}
          {wdistMode && !weatherMenuOpen && (
            <div style={{
              position: "fixed",
              left: wideAnchorRect.right + wideBtnLeftExtra + 12,
              right: 16,
              bottom: 16,
              zIndex: 50,
            }}>
              <PrecipTimeSlider
                frames={wdistFrames}
                frameIndex={wdistFrameIndex ?? 0}
                onChangeFrameIndex={setWdistFrameIndex}
                formatLabel={formatWdistFrameLabel}
              />
            </div>
          )}
          </>,
          document.body
        ) : (
        <div style={{
          position: "absolute",
          left: 16,
          right: 16,
          bottom: backButtonBottom,
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "flex-end",
          gap: 8,
          transition: isDragging ? "none" : "bottom 0.4s cubic-bezier(.22,1,.36,1)",
          zIndex: 10,
        }}>
          {/* 雨雲レーダーの時刻スライダー — 展開メニューが閉じている間だけ、
              ボタンの左側いっぱいに表示する。開いている間は簡易メニューと
              重なってしまうため隠す。 */}
          {amedasSliderEl && !amedasStacked && amedasSliderEl}
          {amedasStacked && (
            <div style={{ position: "absolute", left: 0, right: 0, bottom: 56, display: "flex" }}>{amedasSliderEl}</div>
          )}
          {nowcastEnabled && !weatherMenuOpen && (
            <NowcastTimeSlider
              frames={nowcastLinkedFrames}
              frameIndex={nowcastFrameIndex ?? 0}
              onChangeFrameIndex={setNowcastFrameIndex}
              hidePlay={amedasLinked}
            />
          )}
          {/* 1/3/24時間降水量の時刻スライダー。雨雲レーダーとは排他。 */}
          {precipMode && !weatherMenuOpen && (
            <PrecipTimeSlider
              frames={precipLinkedFrames}
              frameIndex={precipFrameIndex ?? 0}
              onChangeFrameIndex={setPrecipFrameIndex}
              hidePlay={amedasLinked}
            />
          )}
          {/* 天気分布予報の時刻スライダー。他とは全て排他。 */}
          {wdistMode && !weatherMenuOpen && (
            <PrecipTimeSlider
              frames={wdistFrames}
              frameIndex={wdistFrameIndex ?? 0}
              onChangeFrameIndex={setWdistFrameIndex}
              formatLabel={formatWdistFrameLabel}
            />
          )}
          {/* 緊急地震速報の!ボタン — メニュー・スライダーと同じ行に並べて、重ならないようにする。 */}
          {hasActiveEew && <EewFabButton onClick={onOpenEewDetail}/>}
          {amedasSelectedCode ? (
            <BackToListButton onClick={onClearAmedasStation} label="アメダスの表示に戻る"/>
          ) : selectedTyphoonInfo ? (
            <BackToListButton onClick={handleBackFromTyphoon} label="台風一覧に戻る"/>
          ) : (
            <WeatherMenuFloating open={weatherMenuOpen} onToggle={() => setWeatherMenuOpen(v => !v)} growUp={true} itemStates={weatherMenuItemStates} onToggleItem={handleToggleWeatherMenuItem} hasActiveTyphoons={hasActiveTyphoons}/>
          )}
        </div>
        )
      )}

      {/* 設定タブのサブ画面(カテゴリ/項目の中身)を見ている間だけ、同じ戻るボタンを浮かべる。 */}
      {!eewDetailOpen && active === "settings" && settingsPath.length > 0 && (
        isWide && wideAnchorRect ? createPortal(
          <div style={{
            position: "fixed",
            left: wideAnchorRect.right + 12,
            top: wideSmallBtnTop,
            zIndex: 50,
          }}>
            <BackToListButton
              onClick={() => setSettingsPath(p => p.slice(0, -1))}
              label="前の画面に戻る"
            />
          </div>,
          document.body
        ) : (
        <div style={{
          position: "absolute",
          right: 16,
          bottom: backButtonBottom,
          transition: isDragging ? "none" : "bottom 0.4s cubic-bezier(.22,1,.36,1)",
          zIndex: 10,
        }}>
          <BackToListButton
            onClick={() => setSettingsPath(p => p.slice(0, -1))}
            label="前の画面に戻る"
          />
        </div>
        )
      )}

      {/* リアルタイム震度データの観測時刻。以前はリアルタイムタブでのみ表示して
          いたが、全タブ共通(設定タブ含む)で常時表示するように変更した。
          地震・津波・潮位観測点のいずれかを選択して詳細を見ている間は、
          地図上の推計震度分布自体を隠す(showRealtimeMapLayers)ため、
          時刻表示も合わせて隠す。緊急地震速報の詳細表示中は
          showRealtimeMapLayers側で隠さなくなったため、ここでも
          eewDetailOpenでは隠さない。
          フローティングパネルの兄弟要素として外に出し、他の戻るボタン等と
          同じ考え方でフローティングの動きに追従させる。
          広い画面(isWide)では、パネルの高さ変化(レイヤーパネルの開閉など)には
          追従させず、画面下端に固定する。左位置は、サイドナブレール+パネルの
          共有ガラス(App側でtop:16〜bottom:16の全高固定)の外(右側=地図側)に
          出すため、wideAnchorRect.right基準にする(wideAnchorRect.leftだと
          水平方向はガラスの内側に収まってしまい、フローティングの中に
          埋もれて見えるため)。狭い画面(縦持ち)では、他の戻るボタンと
          同様にcurrentHeight基準でパネル上端付近に追従させる。
          地震検知テスト(実験的機能)実行中は、ShakeTestRunningBadgeを
          RealtimeDataTimeBadgeの直上に小さく重ねて表示する(flex column
          で積み上げ、bottomのみ指定することでコンテナが上方向に伸びる
          形にしている)。 */}
      {selectedQuakeId == null && selectedTsunamiId == null
        && selectedTideStationCode == null && realtimeDataTime
        && active !== "weather" && active !== "alert" && (
        isWide && wideAnchorRect ? createPortal(
          <div data-realtime-time-badge style={{
            position: "fixed",
            left: wideAnchorRect.right + wideBtnLeftExtra + 12,
            // 更新バナー表示中は、バナー（左下）の上に積まれるよう上へずれる
            bottom: "calc(16px + var(--mq-update-banner-lift, 0px))",
            transition: "bottom 0.4s cubic-bezier(.22,1,.36,1)",
            zIndex: 50,
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-start",
            gap: 6,
          }}>
            {shakeTests && shakeTests.length > 0 && (
              <ShakeTestRunningBadge
                count={shakeTests.length}
                onStop={() => onShakeTestAction?.("stop")}
              />
            )}
            <RealtimeDataTimeBadge dataTime={realtimeDataTime}/>
          </div>,
          document.body
        ) : (
        <div data-realtime-time-badge style={{
          position: "absolute",
          left: 14,
          // 更新バナー表示中は、シート直上のバナーの上に積まれるよう上へずれる
          bottom: `calc(${currentHeight + NAV_ROW_HEIGHT + 8}px + var(--mq-update-banner-lift, 0px))`,
          transition: isDragging ? "none" : "bottom 0.4s cubic-bezier(.22,1,.36,1)",
          zIndex: 10,
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: 6,
        }}>
          {shakeTests && shakeTests.length > 0 && (
            <ShakeTestRunningBadge
              count={shakeTests.length}
              onStop={() => onShakeTestAction?.("stop")}
            />
          )}
          <RealtimeDataTimeBadge dataTime={realtimeDataTime}/>
        </div>
        )
      )}

      {/* ハンバーガー式: フローティング中はカードの右上に「全画面」ボタン。全画面中は背景・上部のボタン行・ドロワー。 */}
      {hamburger && !hamFs && currentHeight > 0 && <HamburgerExpandButton onClick={() => setHamFullscreen(true)}/>}
      {hamburger && (
        <HamburgerLayer
          fullscreen={hamFs}
          menuOpen={hamFs && hamMenuOpen}
          activeId={navActive}
          navItems={NAV}
          notice={hamNotice}
          onOpenMenu={() => setHamMenuOpen(true)}
          onCloseMenu={() => setHamMenuOpen(false)}
          onShrink={() => { setHamMenuOpen(false); setHamFullscreen(false); }}
          onSelect={(id) => {
            setHamMenuOpen(false);
            // 表示中のタブを選んだ時は何もしない(同じタブのタップは、開閉のトグルとして扱われてしまうため)。
            if (id !== navActive) onNav(id);
          }}
        />
      )}

      {/* タブボタンを「フローティングの右上」に出す設定(縦画面): パネルの上辺の右端につなげて横並びで置く。
          この箱の下端(bottom:100%)がパネルの上端なので、パネルの高さに追従する。パネルと同じ
          幅の枠(maxWidth 480、中央寄せ)の右端に揃える。パネルが閉じている間は、独立した丸ピルになる。 */}
      {cornerTabs && !isWide && (
        <div style={{ position: "absolute", left: 16, right: 16, bottom: "100%", display: "flex", justifyContent: "center", pointerEvents: "none", zIndex: 10, animation: "appearFade 0.4s ease-out 0.1s backwards" }}>
          <div style={{ width: "100%", maxWidth: 480, minWidth: 240, display: "flex", justifyContent: "flex-end" }}>
            <div
              onPointerDown={(e) => { tabRowMovedRef.current = false; tabRowStartYRef.current = e.clientY; handlePointerDown(e); }}
              onPointerMoveCapture={(e) => { if (Math.abs(e.clientY - tabRowStartYRef.current) > 6) tabRowMovedRef.current = true; }}
              // ドラッグ(フローティングを上下に動かした)後の指離しで、下にあるタブボタンが押されたことにならないようにする。
              onClickCapture={(e) => { if (tabRowMovedRef.current) { e.stopPropagation(); e.preventDefault(); tabRowMovedRef.current = false; } }}
              style={{ position: "relative", pointerEvents: "auto", marginBottom: tabsAttached ? 0 : 8, touchAction: "none", userSelect: "none", WebkitUserSelect: "none", cursor: "grab" }}>
              <CornerTabButtons
                active={navActive}
                onNav={onNav}
                horizontal
                radius={tabsAttached ? CORNER_TAB_ATTACHED_RADIUS_PORTRAIT : undefined}
                rimClip={tabsAttached ? CORNER_TAB_RIM_CLIP_PORTRAIT : undefined}
                // パネルと同じぼかし・屈折にそろえる(パネルは、動かしている間だけ軽くしているため、タブ群もそれに合わせる)。
                blur={settled ? 14 : 8}
                filterSize={settled ? "normal" : "none"}
              />
              {tabsAttached && <CornerTabFillet hole="0 0" blur={settled ? 14 : 8} style={{ position: "absolute", right: "100%", bottom: 0 }}/>}
            </div>
          </div>
        </div>
      )}

      {(() => {
        const GlassOrPlain = isWide ? "div" : Glass;
        const glassProps = isWide
          ? { ref: wideContentRef, "data-floating-panel": "dock", style: {
            width: "clamp(240px, 30vw, 380px)", height: "100%", overflow: "hidden", position: "relative",
            // 外側のガラス(App.jsxのGlass radius=28)の角丸に合わせて中身も切り抜く。
            // これが無いと、スクロールする中身(行の背景など)が角で外枠からはみ出して見える。
            // 左端にレールが並ぶ時は右側だけ。タブをフローティングの右上につなぐ設定の時は、レールが無く、右上だけ角丸なし(タブ群とつながる)。
            borderRadius: cornerTabs ? WIDE_PANEL_RADIUS_ATTACHED : "0 28px 28px 0",
          } }
          : {
              "data-floating-panel": "dock", // 視点移動(mapFocus.js)が、フローティングに隠れる範囲を実測するための目印
              filterSize: settled ? "normal" : "none",
              blur: settled ? 14 : 8,
              rimClip: tabsAttached ? portraitPanelRimClip(CORNER_TAB_STACK_HEIGHT) : undefined,
              style: {
                width: "100%",
                maxWidth: 480,
                minWidth: 240,
                // タブをフローティングの右上につなぐ設定で、パネルが開いている間は、右上の角だけ角丸なし(タブ群と一体になる)。
                borderRadius: `${topRadius}px ${tabsAttached ? 0 : topRadius}px ${bottomRadius}px ${bottomRadius}px`,
                transition: isDragging ? "none" : "border-radius 0.4s cubic-bezier(.22,1,.36,1)",
                overflow: "hidden",
                // タブをフローティングの右上に出す設定では、パネルを閉じている間は箱ごと見えなくする。
                visibility: cornerTabs && currentHeight <= 0 && !isDragging ? "hidden" : "visible",
                animation: cornerTabs ? "appearFade 0.4s ease-out 0.1s backwards" : "appear 0.4s cubic-bezier(.25,1,.5,1) 0.1s backwards",
              },
            };
        return (
      <GlassOrPlain {...glassProps}>
      {/* uiScaleが1未満の時(横画面で画面が低い場合)、中身を実際より広い
          仮想サイズでレイアウトさせてから縮小することで、外枠(Glassの箱)の
          サイズは変えずに文字・要素だけを縮めて収める。
          uiScale===1(縦画面、または横画面でも画面が十分高い場合)では、
          たとえscale(1)であってもtransformを祖先要素に付けると、
          スクロール関連の挙動(iOS Safariでのタッチスクロール、
          scrollIntoViewによる自動スクロール位置など)がおかしくなる
          ことがあるため、実際に縮小が必要な時だけこのラッパーを使う
          (それ以外はFragmentで素通しする)。 */}
      {(() => {
        const needsScale = uiScale < 1;
        const ScaleWrap = needsScale ? "div" : Fragment;
        const scaleWrapProps = needsScale ? {
          style: {
            width: `${100 / uiScale}%`,
            height: `${100 / uiScale}%`,
            transform: `scale(${uiScale})`,
            transformOrigin: "top left",
          },
        } : {};
        return (
      <ScaleWrap {...scaleWrapProps}>
      {/* レイヤーパネル部分 — 高さを直接アニメーションし、
          ナビバーのガラスの中から「せり出してくる」ように展開する。
          広い画面(isWide)では、ドラッグで高さを変える仕組み自体を使わず、
          常に親いっぱいの固定高さで表示する。 */}
      <div
        aria-hidden={!isWide && snapIndex === 0 && !isDragging}
        style={{
          position: "relative",
          height: isWide ? "100%" : currentHeight,
          paddingTop: isWide ? 14 : (cornerTabs ? 4 : 0), // ハンドルが無い分(縦画面でタブを右上に置く時もハンドルは出さない。タブ行を掴んで動かす)、上に少し余白を持たせる
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          transition: isWide || isDragging ? "none" : "height 0.4s cubic-bezier(.22,1,.36,1)",
          pointerEvents: isWide || snapIndex > 0 || isDragging ? "auto" : "none",
        }}
      >
        {/* ドラッグハンドル — 広い画面(isWide)では高さを変える操作自体が無いため
            表示しない。狭い画面(縦持ち)でのみ、常に上部に固定表示する。
            以前は当たり判定を absolute で上下に張り出す構成にしていたが、
            重ね合わせが原因と思われる表示崩れが発生したため、
            ハンドル行自体の高さを広げてタップ範囲とするシンプルな
            構成に戻した(見た目のバー位置は中央のまま変わらない)。 */}
        {!isWide && !cornerTabs && !hamFs && (
        <div
          onPointerDown={handlePointerDown}
          style={{
            flexShrink: 0,
            display: "flex", justifyContent: "center", alignItems: "center",
            width: "100%", height: HANDLE_HEIGHT,
            background: "transparent",
            cursor: "grab",
            touchAction: "none", userSelect: "none",
          }}
        >
          <div style={{
            width: 36, height: 4, borderRadius: 999,
            background: `rgba(${tokens.ink},0.45)`,
          }}/>
        </div>
        )}

        {/* 津波タブの「一覧⇄過去」切り替えバー — 地震タブと全く同じ考え方。
            津波情報を選択してカード表示になっている間、または(モードを切り替えずに
            その場で表示している)潮位観測点の詳細を表示している間、および緊急地震速報の
            詳細を表示している間は不要なので隠す。 */}
        {!eewDetailOpen && active === "tsunami" && selectedTsunamiId == null && selectedTideStationCode == null && (
          <QuakeListToolbar
            items={TSUNAMI_TOOLBAR_ITEMS}
            mode={tsunamiViewMode}
            onModeChange={(mode) => { killScrollMomentum(); setTsunamiViewMode(mode); }}
            onHandoffToPanelDrag={handlePointerDown}
          />
        )}

        {/* スクロール可能な本体 — ヘッダー・レイヤー一覧だけがここでスクロールする。
            overflowAnchor: "none" は、タブ切り替えで中身の高さが変わった際に
            ブラウザのスクロールアンカリングがスクロール位置を勝手にずらし、
            ヘッダーや先頭行が隠れて見える不具合を防ぐため。
            key で active/quakeViewMode ごとに別のDOM要素にしているのは、
            scrollTop=0を後から代入するだけだと、iOSの慣性スクロール(勢いよく
            フリックした後の減速アニメーション)が同じ要素に対して裏側で動き続け、
            切り替え直後にリセットしてもすぐ上書きされて別タブ側まで動いてしまう
            ため。要素ごと作り直すことで、古い要素に紐づく慣性スクロールを
            物理的に断ち切る。
            eewDetailOpenもkeyに含めているのは、これが無いと「今見ているタブ」の
            スクロールコンテナをそのまま緊急地震速報の表示にも使い回してしまい、
            EEWを開く前/後でスクロール位置が引き継がれてしまう(EEWを見ている間に
            スクロールすると、閉じた時にタブ本来の内容側もそのスクロール位置に
            なってしまう)ため。リアルタイムタブの「タップ不要でそのままEEWを表示」
            (active === "realtime" && hasActiveEew)も同じ理由でkeyに含める。 */}
        <div
          key={`${eewDetailOpen || (active === "realtime" && hasActiveEew)}:${active}:${quakeViewMode}:${tsunamiViewMode}:${selectedQuakeId != null}:${selectedTsunamiId != null}:${selectedTideStationCode != null}`}
          ref={scrollRef}
          style={{
            flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", overflowAnchor: "none",
            // 文字(数字含む)の上を指でなぞった時、iOS Safariは既定だと
            // テキスト選択ジェスチャーとして扱ってしまい、スクロールが
            // 効かなくなることがある。中身のテキストを選択不可にして、
            // どこを触ってもスクロールとして扱われるようにする。
            userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none",
          }}
        >
          <div>
            {eewDetailOpen && active !== "realtime" ? (
              <>
                {/* 緊急地震速報の詳細 — 地震タブでQuakeDetailCard/QuakeMessageCardが
                    並ぶのと全く同じように、囲みなしでカードを直接並べる。タブの中身を
                    一時的に置き換えるだけで、閉じれば元のタブ表示にそのまま戻る。
                    地震カード・津波カードと違い、カード全体ではなく「緊急地震速報
                    (警報/予報)」ブロックと「第◯報」ブロック(見出し部分)だけを
                    PanelDragHandoffCardで包む(EewDetailFloatingCard内部で対応)。
                    最大予測震度カードなど、それ以外の部分をドラッグしてもパネルの
                    高さは変わらないようにするため。
                    リアルタイムタブは、ここではなく最後のelse分岐(active===realtime)
                    側で、緊急地震速報カードと通常のタブ内容(直近の地震一覧/詳細)を
                    上下に並べて両方表示するようにしているため、ここでは対象外にする。 */}
                {eews.map(eew => (
                  <EewDetailFloatingCard key={eew.eventId} eew={eew} onHandoffToPanelDrag={handlePointerDown}/>
                ))}
              </>
            ) : active === "quake" ? (
              <>
                {(() => {
                  // 選択中の地震は、直近一覧(quakes)だけでなく、気象庁 震度データベース検索
                  // から開いた地震(searchQuake)も対象に探す(検索結果はquakesには入れていないため)。
                  const selected = quakes.find(q => q.id === selectedQuakeId)
                    || (searchQuake && searchQuake.id === selectedQuakeId ? searchQuake : null);

                  // 選択中は「カード(+各地の震度)のみ」、未選択は「一覧のみ」の排他表示。
                  if (selected) {
                    if (nearbyQuakeFor) {
                      return (
                        <div key={`${selected.id}:nearby`}>
                          <NearbyQuakesPanel
                            place={nearbyQuakeFor}
                            stations={stations}
                            colorScheme={colorScheme}
                            onFoundQuake={onFoundSearchQuake}
                            onPointsChange={setNearbyEpicenterPoints}
                            onLoadingChange={setNearbyEpicenterLoading}
                            epicenterCirclesEnabled={epicenterCirclesEnabled}
                            onSelectQuake={(id) => {
                              if (scrollRef.current) nearbyListScrollTopRef.current = scrollRef.current.scrollTop;
                              setNearbyQuakeFor(null);
                              handleSelectQuakeForScroll(id);
                            }}
                          />
                        </div>
                      );
                    }
                    if (mechDetailOpen) {
                      return (
                        <div key={`${selected.id}:mech`}>
                          <QuakeMechDetailPanel quake={selected} cmtSources={cmtFetchSources}/>
                        </div>
                      );
                    }
                    return (
                      <div key={selected.id}>
                        <PanelDragHandoffCard onHandoffToPanelDrag={handlePointerDown}>
                          <QuakeDetailCard quake={selected}/>
                        </PanelDragHandoffCard>
                        {selected.longPeriodInfo && <LongPeriodCard quake={selected}/>}
                        {!selected.isEqdb && <QuakeMessageCard quake={selected} part="top"/>}
                        {(() => {
                          const hasLp = !!selected.longPeriodInfo && (selected.longPeriodInfo.areas || []).length > 0;
                          const hasIns = hasStationMetric(stationPoints, "instrumental");
                          const hasPga = hasStationMetric(stationPoints, "pga");
                          const showToggle = !!onSetQuakeMapViewMode && (hasLp || hasIns || hasPga);
                          const metricMode = (quakeMapViewMode === "instrumental" && hasIns) || (quakeMapViewMode === "pga" && hasPga) ? quakeMapViewMode : null;
                          return (
                            <>
                              {showToggle && <QuakeMapViewToggle mode={quakeMapViewMode} onChange={onSetQuakeMapViewMode} hasInstrumental={hasIns} hasPga={hasPga} hasLongPeriod={hasLp}/>}
                              {stationPoints.length > 0 && (metricMode ? (
                                <StationMetricList points={stationPoints} mode={metricMode} onSelectStation={handleSelectStationFromList} view={stationMetricListView} onViewChange={setStationMetricListView}/>
                              ) : (
                                <StationPointsList points={stationPoints} displayMode={stationListDisplayMode}
                                  showHeader={!showToggle}
                                  openKey={stationDetailOpenKey} onOpenKeyChange={setStationDetailOpenKey} onSelectStation={handleSelectStationFromList}/>
                              ))}
                            </>
                          );
                        })()}
                        {!selected.isEqdb && <QuakeMessageCard quake={selected} part="bottom"/>}
                        {shouldShowNearbyQuakeButton(selected) && (
                          <div style={{ margin: "8px 14px 4px" }}>
                            <PressableButton
                              type="button"
                              onClick={() => {
                                if (scrollRef.current) scrollRef.current.scrollTop = 0;
                                setNearbyOriginId(selected.id);
                                setNearbyQuakeFor(selected.place);
                                setSnapIndex(3);
                              }}
                              style={{
                                width: "100%", padding: "10px 12px", borderRadius: 12,
                                border: "none", cursor: "pointer",
                                background: `rgba(${tokens.ink},0.08)`,
                                boxShadow: `inset 0 0 0 0.5px rgba(${tokens.ink},0.14)`,
                                color: tokens.text, fontSize: 13, fontWeight: 600,
                                display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                              }}
                            >
                              この震源の近傍で発生した地震
                            </PressableButton>
                          </div>
                        )}
                        {/* 震央地名が陸域なら初動解の対象なのでMに関わらず出し、海域・その他は
                            CMT解/USGSの対象になるM4.5以上のときだけ出す(cmt.jsのshouldShowMechanismButton)。 */}
                        {shouldShowMechanismButton(selected, cmtFetchSources) && (
                          <div style={{ margin: "8px 14px 4px" }}>
                            <PressableButton
                              type="button"
                              onClick={() => {
                                if (scrollRef.current) scrollRef.current.scrollTop = 0;
                                setMechDetailOpen(true);
                                setSnapIndex(3);
                              }}
                              style={{
                                width: "100%", padding: "10px 12px", borderRadius: 12,
                                border: "none", cursor: "pointer",
                                background: `rgba(${tokens.ink},0.08)`,
                                boxShadow: `inset 0 0 0 0.5px rgba(${tokens.ink},0.14)`,
                                color: tokens.text, fontSize: 13, fontWeight: 600,
                                display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                              }}
                            >
                              この地震の詳細
                            </PressableButton>
                          </div>
                        )}
                      </div>
                    );
                  }

                  // 「検索」モード: 気象庁 震度データベース(eqdb)を期間・M・最大震度で検索するUI。
                  if (quakeViewMode === "search") {
                    return (
                      <QuakeSearchPanel
                        stations={stations}
                        colorScheme={colorScheme}
                        onFoundQuake={onFoundSearchQuake}
                        onSelectQuake={handleSelectQuakeForScroll}
                        search={eqdbSearch}
                        onChangeSearch={setEqdbSearch}
                        onSearchExecuted={() => setSnapIndex(3)}
                        scrollContainerRef={scrollRef}
                        onPointsChange={setSearchEpicenterPoints}
                        onLoadingChange={setSearchEpicenterLoading}
                        epicenterCirclesEnabled={epicenterCirclesEnabled}
                      />
                    );
                  }

                  // 「地震一覧」タブはリアルタイムに統合したため、地震タブ(active === "quake")は
                  // 地震検索(search)または選択した地震の詳細だけを表示する。
                  return null;
                })()}

                {/* フローティング部分(地震検索/詳細)とボタン類(ナビ行)の境界線 */}
                {!cornerTabs && <div style={{ height: 0.5, background: `rgba(${tokens.ink},0.22)`, margin: "2px 0 0" }}/>}
              </>
            ) : active === "tsunami" ? (
              <>
                <TsunamiTabBody
                  tsunamis={tsunamis}
                  status={tsunamiStatus}
                  notice={tsunamiNotice}
                  selectedId={selectedTsunamiId}
                  onSelect={handleSelectTsunamiForScroll}
                  onHandoffToPanelDrag={handlePointerDown}
                  viewMode={tsunamiViewMode}
                  historyItems={tsunamiHistory?.items ?? EMPTY_EQDB_LIST}
                  historyStatus={tsunamiHistory?.status ?? "idle"}
                  historyHasMore={tsunamiHistory?.hasMore ?? true}
                  historyDebug={tsunamiHistory?.debug ?? ""}
                  onLoadMoreHistory={onLoadMoreTsunamiHistory}
                  onFindCausingQuake={handleFindCausingQuake}
                  causingQuakeState={causingQuakeState}
                  showingCausingQuakeFor={showingCausingQuakeFor}
                  onBackFromCausingQuake={handleBackFromCausingQuake}
                  stationListDisplayMode={stationListDisplayMode}
                  causingQuakeStationOpenKey={causingQuakeStationOpenKey}
                  onChangeCausingQuakeStationOpenKey={setCausingQuakeStationOpenKey}
                  tideStations={tideStations}
                  tideStationsStatus={tideStationsStatus}
                  selectedTideStationCode={selectedTideStationCode}
                  onSelectTideStation={onSelectTideStation}
                  tideObsByStation={tideObsByStation}
                  onLoadTideObs={onLoadTideObs}
                  tsunamiHeightByStation={tsunamiHeightByStation}
                  tsunamiHeightTimeByStation={tsunamiHeightTimeByStation}
                />

                {/* フローティング部分(津波情報一覧)とボタン類(ナビ行)の境界線 */}
                {!cornerTabs && <div style={{ height: 0.5, background: `rgba(${tokens.ink},0.22)`, margin: "2px 0 0" }}/>}
              </>
            ) : active === "settings" ? (
              <>
                <SettingsBody
                  path={settingsPath}
                  onNavigate={handleSettingsNavigate}
                  colorSchemeId={colorSchemeId}
                  onChangeColorScheme={onChangeQuakeColorScheme}
                  nowcastColorSchemeId={nowcastColorSchemeId}
                  onChangeNowcastColorScheme={onChangeNowcastColorScheme}
                  typhoonForecastIntervalHours={typhoonForecastIntervalHours}
                  onChangeTyphoonForecastIntervalHours={handleChangeTyphoonForecastIntervalHours}
                  maxZoom={maxZoom}
                  onChangeMaxZoom={onChangeMaxZoom}
                  amedasSliderHours={amedasSliderHours}
                  onChangeAmedasSliderHours={handleChangeAmedasSliderHours}
                  amedasChartHours={amedasChartHours}
                  onChangeAmedasChartHours={handleChangeAmedasChartHours}
                  estIntensityEnabled={estIntensityEnabled}
                  onChangeEstIntensityEnabled={onChangeEstIntensityEnabled}
                  areaFillEnabled={areaFillEnabled}
                  onChangeAreaFillEnabled={onChangeAreaFillEnabled}
                  cityFillZoom={cityFillZoom}
                  onChangeCityFillZoom={onChangeCityFillZoom}
                  faultsEnabled={faultsEnabled}
                  onChangeFaultsEnabled={onChangeFaultsEnabled}
                  plateBoundariesEnabled={plateBoundariesEnabled}
                  onChangePlateBoundariesEnabled={onChangePlateBoundariesEnabled}
                  epicenterCirclesEnabled={epicenterCirclesEnabled}
                  onChangeEpicenterCirclesEnabled={onChangeEpicenterCirclesEnabled}
                  boundaryLineColorId={boundaryLineColorId}
                  mapColorOverrides={mapColorOverrides}
                  onChangeMapColor={onChangeMapColor}
                  onResetMapColor={onResetMapColor}
                  onResetAllMapColors={onResetAllMapColors}
                  onChangeBoundaryLineColorId={onChangeBoundaryLineColorId}
                  quakeFetchLimit={quakeFetchLimit}
                  onChangeQuakeFetchLimit={onChangeQuakeFetchLimit}
                  stationListDisplayMode={stationListDisplayMode}
                  onChangeStationListDisplayMode={onChangeStationListDisplayMode}
                  experimentalFeaturesEnabled={experimentalFeaturesEnabled}
                  onChangeExperimentalFeaturesEnabled={onChangeExperimentalFeaturesEnabled}
                  debugInspectorEnabled={debugInspectorEnabled}
                  onChangeDebugInspectorEnabled={onChangeDebugInspectorEnabled}
                  debugDisplayMode={debugDisplayMode}
                  onChangeDebugDisplayMode={onChangeDebugDisplayMode}
                  /* realtimeApiToken={realtimeApiToken} */
                  replayPlayer={replayPlayer}
                  /* onChangeRealtimeApiToken={onChangeRealtimeApiToken} */
                  realtimeRisingEnabled={realtimeRisingEnabled}
                  onChangeRealtimeRisingEnabled={onChangeRealtimeRisingEnabled}
                  replayJmaColorEnabled={replayJmaColorEnabled}
                  onChangeReplayJmaColorEnabled={onChangeReplayJmaColorEnabled}
                  replayPastQuakesEnabled={replayPastQuakesEnabled}
                  onChangeReplayPastQuakesEnabled={onChangeReplayPastQuakesEnabled}
                  shakeDetectionEnabled={shakeDetectionEnabled}
                  onChangeShakeDetectionEnabled={onChangeShakeDetectionEnabled}
                  weakArrayDetectionEnabled={weakArrayDetectionEnabled}
                  onChangeWeakArrayDetectionEnabled={onChangeWeakArrayDetectionEnabled}
                  displayInsets={displayInsets}
                  onOpenDisplayAreaEditor={onOpenDisplayAreaEditor}
                  tabPlacement={tabPlacement}
                  onChangeTabPlacement={onChangeTabPlacement}
                  shakeEventCardsEnabled={shakeEventCardsEnabled}
                  onChangeShakeEventCardsEnabled={onChangeShakeEventCardsEnabled}
                  longPeriodEnabled={longPeriodEnabled}
                  quakeSource={quakeSource}
                  onChangeQuakeSource={onChangeQuakeSource}
                  onChangeLongPeriodEnabled={onChangeLongPeriodEnabled}
                  cameraSettings={cameraSettings}
                  onChangeCameraSettings={onChangeCameraSettings}
                  epicenterEstimationEnabled={epicenterEstimationEnabled}
                  onChangeEpicenterEstimationEnabled={onChangeEpicenterEstimationEnabled}
                  gridDetectionEnabled={gridDetectionEnabled}
                  onChangeGridDetectionEnabled={onChangeGridDetectionEnabled}
                  gridCellsVisible={gridCellsVisible}
                  onChangeGridCellsVisible={onChangeGridCellsVisible}
                  detectedOutlineEnabled={detectedOutlineEnabled}
                  onChangeDetectedOutlineEnabled={onChangeDetectedOutlineEnabled}
                  cmtFetchSources={cmtFetchSources}
                  onChangeCmtFetchSources={onChangeCmtFetchSources}
                  showLowConfidenceEstimates={showLowConfidenceEstimates}
                  onChangeShowLowConfidenceEstimates={onChangeShowLowConfidenceEstimates}
                  testTsunami={testTsunami}
                  onBroadcastTestTsunami={onBroadcastTestTsunami}
                  onCancelTestTsunami={onCancelTestTsunami}
                  onClearTestTsunami={onClearTestTsunami}
                  wolfxTsunamiSampleKey={wolfxTsunamiSampleKey}
                  onSelectWolfxTsunamiSample={onSelectWolfxTsunamiSample}
                  testEews={testEews}
                  onTestEewAction={onTestEewAction}
                  eewTestForm={eewTestForm}
                  eewEpicenterPickActive={eewEpicenterPickActive}
                  testQuakes={testQuakes}
                  onTestQuakeAction={onTestQuakeAction}
                  quakeTestForm={quakeTestForm}
                  quakeEpicenterPickActive={quakeEpicenterPickActive}
                  quakeLpPickActive={quakeLpPickActive}
                  quakeTestAutoPlaying={quakeTestAutoPlaying}
                  shakeTests={shakeTests}
                  onShakeTestAction={onShakeTestAction}
                  shakeTestForm={shakeTestForm}
                  shakeTestEpicenterPickActive={shakeTestEpicenterPickActive}
                  shakeTestEewLink={shakeTestEewLink}
                  epicenterEstimates={epicenterEstimates}
                  tsunamiAreaPickActive={tsunamiAreaPickActive}
                  onStartTsunamiAreaPick={onStartTsunamiAreaPick}
                  pickedTsunamiAreas={pickedTsunamiAreas}
                  onRemoveTsunamiAreaPick={onRemoveTsunamiAreaPick}
                  onCycleTsunamiAreaGrade={onCycleTsunamiAreaGrade}
                  pickedTsunamiHeights={pickedTsunamiHeights}
                  onChangeTsunamiHeightPick={onChangeTsunamiHeightPick}
                  onRemoveTsunamiHeightPick={onRemoveTsunamiHeightPick}
                  candidateHeightStations={candidateHeightStations}
                  onAddTsunamiHeightPick={onAddTsunamiHeightPick}
                />

                {/* フローティング部分(設定メニュー)とボタン類(ナビ行)の境界線 */}
                {!cornerTabs && <div style={{ height: 0.5, background: `rgba(${tokens.ink},0.22)`, margin: "2px 0 0" }}/>}
              </>
            ) : active === "alert" ? (
              <>
                {selectedRiverStation ? (
                  <RiverStationDetailCard properties={selectedRiverStation} />
                ) : selectedWarningArea ? (
                  <WarningAreaDetailCard
                    regioncode={selectedWarningArea}
                    warningLevelMap={warningLevelMap}
                    warningAreaByRegioncode={warningAreaByRegioncode}
                  />
                ) : (
                  <WarningAreaListPanel
                    warningLevelMap={warningLevelMap}
                    warningAreaByRegioncode={warningAreaByRegioncode}
                    onSelectWarningArea={onSelectWarningAreaFromList}
                  />
                )}

                {/* フローティング部分(警報)とボタン類(ナビ行)の境界線 */}
                {!cornerTabs && <div style={{ height: 0.5, background: `rgba(${tokens.ink},0.22)`, margin: "2px 0 0" }}/>}
              </>
            ) : active === "weather" ? (
              <>
                {selectedAmedasStation?.station ? (
                  <AmedasDetailPanel
                    station={selectedAmedasStation.station}
                    entry={selectedAmedasStation.entry}
                    timeMs={selectedAmedasStation.timeMs}
                    latestMs={selectedAmedasStation.latestMs}
                    defaultRangeHours={amedasChartHours}
                  />
                ) : typhoonEnabled ? (
                  selectedTyphoonInfo ? (
                    <TyphoonDetailCard
                      info={selectedTyphoonInfo}
                      typhoons={typhoonList}
                      onSelectTyphoonDetail={handleSelectTyphoonDetail}
                    />
                  ) : (
                    <TyphoonListPanel
                      typhoons={typhoonList}
                      loadError={typhoonLoadError}
                      onSelectTyphoon={onSelectTyphoon}
                    />
                  )
                ) : (
                  <WeatherLocationPanel
                    geoState={geoState}
                    onConsentLocation={requestWeatherLocationPermission}
                    onResetLocationConsent={resetWeatherLocationConsent}
                    activeWeatherPoint={activeWeatherPoint}
                    forecastState={weatherForecastState}
                    timeSeriesState={timeSeriesState}
                    registeredWeatherPoint={registeredWeatherPoint}
                    currentMunicipalityName={currentMunicipalityName}
                    weatherSourceMode={weatherSourceMode}
                    onChangeWeatherSourceMode={setWeatherSourceMode}
                    kanaPickerOpen={kanaPickerOpen}
                    onOpenKanaPicker={openKanaPicker}
                    onCloseKanaPicker={closeKanaPicker}
                    kanaPickerStep={kanaPickerStep}
                    onChangeKanaPickerStep={setKanaPickerStep}
                    kanaPickerPref={kanaPickerPref}
                    onChangeKanaPickerPref={setKanaPickerPref}
                    kanaPickerRow={kanaPickerRow}
                    onChangeKanaPickerRow={setKanaPickerRow}
                    kanaPickerCol={kanaPickerCol}
                    onChangeKanaPickerCol={setKanaPickerCol}
                    kanaGroupedMunicipalities={kanaGroupedMunicipalities}
                    municipalityListReady={!!municipalityList}
                    municipalityListError={municipalityListError}
                    onSelectMunicipality={(m) => {
                      setRegisteredWeatherPoint({ name: m.regionname, lat: m.lat, lon: m.lon, regioncode: m.regioncode });
                      setWeatherSourceMode("registered");
                      closeKanaPicker();
                    }}
                  />
                )}

                {/* フローティング部分(気象)とボタン類(ナビ行)の境界線 */}
                {!cornerTabs && <div style={{ height: 0.5, background: `rgba(${tokens.ink},0.22)`, margin: "2px 0 0" }}/>}
              </>
            ) : (
              <>
                {/* 緊急地震速報が発生している間は、リアルタイムタブのフローティング
                    の1番上に緊急地震速報カードを表示する(地図側の予想震度凡例と
                    同じ考え方)。ただし他タブと違い、平常時の内容(直近の地震一覧/
                    詳細)を隠して置き換えるのではなく、その下に続けて表示する。 */}
                {/* 速報が出ていない時だけ、地震リスト表示の最上部に小さく案内を出す。
                    スクロール内の先頭に置くので、速報のカードが出れば入れ替わるだけで
                    上部に隙間は残らない。地震を選択して詳細を見ている間は出さない。 */}
                {!hasActiveEew && selectedQuakeId == null && (
                  <div onPointerDown={isWide ? undefined : handlePointerDown} style={{ textAlign: "center", padding: isWide ? "0 0 6px" : "8px 0 10px", margin: isWide ? 0 : "-8px 0 -4px", touchAction: isWide ? undefined : "none", cursor: isWide ? undefined : "grab", fontSize: 10.5, fontWeight: 600, color: `rgba(${tokens.ink},0.5)`, letterSpacing: 0.2 }}>
                    現在緊急地震速報は発表されていません
                  </div>
                )}
                {/* 地震を選択して詳細を見ている間は、地震カードと同じフローティングに
                    緊急地震速報・揺れ検知(地震検知情報)のカードは出さない。 */}
                {hasActiveEew && selectedQuakeId == null && eews.map(eew => (
                  <EewDetailFloatingCard key={eew.eventId} eew={eew} onHandoffToPanelDrag={handlePointerDown}/>
                ))}
                {/* 揺れ検知エンジンが検出したイベント(確定分のみ)。緊急地震速報の
                    下・平常時の内容の上に並べる。未確定のものは地図上のみで示し、
                    このリストにはノイズを避けるため出さない。 */}
                {experimentalFeaturesEnabled && debugInspectorEnabled && debugDisplayMode !== "edge" && selectedQuakeId == null && (
                  <Suspense fallback={null}>
                    <DebugPanel
                      events={shakeEvents}
                      estimates={epicenterEstimates}
                      modeLabel={replayPlayer?.loaded ? "リプレイ" : "リアルタイム"}
                      eewActive={hasActiveEew}
                      selectedId={debugSelectedId}
                      onSelect={onDebugSelect}
                      tokens={tokens}
                      replayPlayer={replayPlayer}
                      quakes={quakes}
                    />
                  </Suspense>
                )}
                {selectedQuakeId == null && shakeEventCardsEnabled && shakeEvents.filter(e => e.confirmed).map(e => (
                  <ShakeEventCard key={e.id} event={e}/>
                ))}
                {selectedQuakeId != null ? (() => {
                  // リアルタイムタブの「直近の地震一覧」から選んだ場合も、地震タブと
                  // 全く同じ詳細表示(近傍地震一覧・発震機構解パネルを含む)にする。
                  const selected = quakes.find(q => q.id === selectedQuakeId)
                    || (searchQuake && searchQuake.id === selectedQuakeId ? searchQuake : null);

                  if (!selected) return null;

                  if (nearbyQuakeFor) {
                    return (
                      <div key={`${selected.id}:nearby`}>
                        <NearbyQuakesPanel
                          place={nearbyQuakeFor}
                          stations={stations}
                          colorScheme={colorScheme}
                          onFoundQuake={onFoundSearchQuake}
                          onPointsChange={setNearbyEpicenterPoints}
                          onLoadingChange={setNearbyEpicenterLoading}
                          epicenterCirclesEnabled={epicenterCirclesEnabled}
                          onSelectQuake={(id) => {
                            if (scrollRef.current) nearbyListScrollTopRef.current = scrollRef.current.scrollTop;
                            setNearbyQuakeFor(null);
                            handleSelectQuakeForScroll(id);
                          }}
                        />
                      </div>
                    );
                  }
                  if (mechDetailOpen) {
                    return (
                      <div key={`${selected.id}:mech`}>
                        <QuakeMechDetailPanel quake={selected} cmtSources={cmtFetchSources}/>
                      </div>
                    );
                  }
                  return (
                    <div key={selected.id}>
                      <PanelDragHandoffCard onHandoffToPanelDrag={handlePointerDown}>
                        <QuakeDetailCard quake={selected}/>
                      </PanelDragHandoffCard>
                      {selected.longPeriodInfo && <LongPeriodCard quake={selected}/>}
                        {!selected.isEqdb && <QuakeMessageCard quake={selected} part="top"/>}
                      {(() => {
                        const hasLp = !!selected.longPeriodInfo && (selected.longPeriodInfo.areas || []).length > 0;
                        const hasIns = hasStationMetric(stationPoints, "instrumental");
                        const hasPga = hasStationMetric(stationPoints, "pga");
                        const showToggle = !!onSetQuakeMapViewMode && (hasLp || hasIns || hasPga);
                        const metricMode = (quakeMapViewMode === "instrumental" && hasIns) || (quakeMapViewMode === "pga" && hasPga) ? quakeMapViewMode : null;
                        return (
                          <>
                            {showToggle && <QuakeMapViewToggle mode={quakeMapViewMode} onChange={onSetQuakeMapViewMode} hasInstrumental={hasIns} hasPga={hasPga} hasLongPeriod={hasLp}/>}
                            {stationPoints.length > 0 && (metricMode ? (
                              <StationMetricList points={stationPoints} mode={metricMode} onSelectStation={handleSelectStationFromList} view={stationMetricListView} onViewChange={setStationMetricListView}/>
                            ) : (
                              <StationPointsList points={stationPoints} displayMode={stationListDisplayMode}
                                showHeader={!showToggle}
                                openKey={stationDetailOpenKey} onOpenKeyChange={setStationDetailOpenKey} onSelectStation={handleSelectStationFromList}/>
                            ))}
                          </>
                        );
                      })()}
                      {!selected.isEqdb && <QuakeMessageCard quake={selected} part="bottom"/>}
                      {shouldShowNearbyQuakeButton(selected) && (
                        <div style={{ margin: "8px 14px 4px" }}>
                          <PressableButton
                            type="button"
                            onClick={() => {
                              if (scrollRef.current) scrollRef.current.scrollTop = 0;
                              setNearbyOriginId(selected.id);
                              setNearbyQuakeFor(selected.place);
                              setSnapIndex(3);
                            }}
                            style={{
                              width: "100%", padding: "10px 12px", borderRadius: 12,
                              border: "none", cursor: "pointer",
                              background: `rgba(${tokens.ink},0.08)`,
                              boxShadow: `inset 0 0 0 0.5px rgba(${tokens.ink},0.14)`,
                              color: tokens.text, fontSize: 13, fontWeight: 600,
                              display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                            }}
                          >
                            この震源の近傍で発生した地震
                          </PressableButton>
                        </div>
                      )}
                      {/* 震央地名が陸域なら初動解の対象なのでMに関わらず出し、海域・その他は
                          CMT解/USGSの対象になるM4.5以上のときだけ出す(cmt.jsのshouldShowMechanismButton)。 */}
                      {shouldShowMechanismButton(selected, cmtFetchSources) && (
                        <div style={{ margin: "8px 14px 4px" }}>
                          <PressableButton
                            type="button"
                            onClick={() => {
                              if (scrollRef.current) scrollRef.current.scrollTop = 0;
                              setMechDetailOpen(true);
                              setSnapIndex(3);
                            }}
                            style={{
                              width: "100%", padding: "10px 12px", borderRadius: 12,
                              border: "none", cursor: "pointer",
                              background: `rgba(${tokens.ink},0.08)`,
                              boxShadow: `inset 0 0 0 0.5px rgba(${tokens.ink},0.14)`,
                              color: tokens.text, fontSize: 13, fontWeight: 600,
                              display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                            }}
                          >
                            この地震の詳細
                          </PressableButton>
                        </div>
                      )}
                    </div>
                  );
                })() : (
                  <>
                    {/* 地震リスト — 旧「地震一覧」タブの中身をそのまま移植したもの
                        (「直近で発生した地震」の枠・見出し・5件制限は廃止し、全件を表示する)。 */}
                {quakeViewMode !== "search" && quakeStatus === "loading" && quakes.length === 0 && (
                  <div style={{
                    display: "flex", alignItems: "center", justifyContent: "center",
                    gap: 8, padding: "18px 0", color: `rgba(${tokens.ink},0.45)`,
                  }}>
                    <div style={{
                      width: 16, height: 16, borderRadius: "50%",
                      border: `2px solid rgba(${tokens.ink},0.15)`,
                      borderTopColor: `rgba(${tokens.ink},0.6)`,
                      animation: "spin 0.8s linear infinite",
                    }}/>
                    <span style={{ fontSize: 12 }}>地震情報を取得中…</span>
                  </div>
                )}

                {quakeViewMode !== "search" && quakeStatus === "error" && quakes.length === 0 && (
                  <div style={{ padding: "18px 16px", textAlign: "center" }}>
                    <span style={{ fontSize: 12, color: "rgba(255,140,140,0.9)" }}>
                      地震情報の取得に失敗しました
                    </span>
                  </div>
                )}

                    {quakes.map((q, i) => (
                      <QuakeListRow
                        key={q.id}
                        quake={q}
                        showDivider={i > 0}
                        colorScheme={colorScheme}
                        onSelect={() => handleSelectQuakeForScroll(q.id)}
                      />
                    ))}
                  </>
                )}

                {/* フローティング部分(地震リスト/詳細)とボタン類(ナビ行)の境界線 */}
                {!cornerTabs && <div style={{ height: 0.5, background: `rgba(${tokens.ink},0.22)`, margin: "2px 0 0" }}/>}
              </>
            )}
          </div>
        </div>
      </div>

      {/* ナビ行 — 常に表示される、ガラスの“足元”。
          Liquid Glassのハイライトが指の位置に連続追従し、なぞるだけで
          タブを選べる。タップのみの操作もそのまま機能する。
          広い画面(isWide)では、代わりに左端のSideNavRailを使うのでここでは出さない。
          タブボタンを「フローティングの右上」に出す設定(cornerTabs)の時も、ここでは出さない。 */}
      {!isWide && !cornerTabs && !hamFs && (
      <div
        ref={navRowRef}
        onPointerDown={handleNavPointerDown}
        onPointerMove={handleNavPointerMove}
        onPointerUp={handleNavPointerUp}
        onPointerCancel={handleNavPointerUp}
        style={{
          position: "relative",
          display: "flex", flexDirection: "row",
          padding: `4px ${NAV_PAD_X}px`, gap: 0,
          touchAction: "none",
          userSelect: "none",
          WebkitUserSelect: "none",
          WebkitTouchCallout: "none",     // iOS: 長押しでのコピー/調べる/翻訳メニューを無効化
          WebkitTapHighlightColor: "transparent",
        }}
      >
        {/* ガラスのハイライトピル — %ベースで位置・幅を管理。
            ドラッグ中: transition:none で指に即座追従。
            pointerup 後: spring transition でスナップ位置へ吸い付く。 */}
        <div
          aria-hidden
          style={{
            position: "absolute",
            top: 4, bottom: 4,
            // 親(ナビ行)基準の % だけだと外側パディングが二重に効かず
            // ハイライトが外枠の縁に接してしまうため、calc() で
            // 内側領域オフセット(NAV_PAD_X)を明示的に加算する。
            left: `calc(${NAV_PAD_X}px + (100% - ${NAV_PAD_X * 2}px) * ${highlightLeft / 100})`,
            width: `calc((100% - ${NAV_PAD_X * 2}px) * ${tabW / 100})`,
            borderRadius: 999,
            background: (navPressed || navDragging) && !glassOpaque ? tokens.glassTint : tokens.navPillBg,
            boxShadow: (navPressed || navDragging) && !glassOpaque
              ? `inset 0 0 0 0.5px ${tokens.rimLight}, inset 0 1px 0 ${tokens.rimHighlight}`
              : tokens.navPillShadow,
            // タッチ/ドラッグ中だけ本物のガラス(backdrop-filter blur)にする。
            backdropFilter: (navPressed || navDragging) && !glassOpaque ? touchGlassBackdropFilter(mode) : "none",
            WebkitBackdropFilter: (navPressed || navDragging) && !glassOpaque ? touchGlassBackdropFilter(mode) : "none",
            // 押している間はわずかに拡大し、Apple Liquid Glass特有の
            // "押し込むとガラスが少し膨らむ" 触覚的な質感を再現する。
            transform: navPressed ? "scale(1.16)" : "scale(1)",
            transformOrigin: "center",
            transition: navDragging
              ? "transform 0.18s cubic-bezier(.22,1,.36,1)"
              : "left 0.38s cubic-bezier(.22,1,.36,1), transform 0.18s cubic-bezier(.22,1,.36,1)",
            pointerEvents: "none",
            zIndex: 0,
          }}
        />

        {NAV.map(({ id, label }, idx) => {
          const isActive = idx === displayIdx;
          return (
            <button
              key={id}
              onClick={() => handleNavClick(id)}
              style={{
                position: "relative", zIndex: 1,
                display: "flex", flexDirection: "column",
                alignItems: "center", justifyContent: "center",
                gap: 4, flex: 1, minWidth: 0, height: 58,
                borderRadius: 999, border: "none",
                background: "transparent",
                cursor: "pointer",
                color: isActive ? `rgba(${tokens.ink},1)` : `rgba(${tokens.ink},0.6)`,
                transition: "color 0.15s",
                padding: "0 4px",
                touchAction: "none",
                userSelect: "none",
                WebkitUserSelect: "none",
                WebkitTouchCallout: "none",   // iOS: 長押しでのコピー/調べる/翻訳メニューを無効化
                WebkitTapHighlightColor: "transparent",
              }}
            >
              {NAV_ICONS[id]}
              <span style={{
                fontSize: 11,
                fontWeight: isActive ? 700 : 500,
                lineHeight: 1,
                letterSpacing: -0.1,
                whiteSpace: "nowrap",
                userSelect: "none",
                WebkitUserSelect: "none",
                WebkitTouchCallout: "none",
              }}>
                {label}
              </span>
            </button>
          );
        })}
      </div>
      )}
      </ScaleWrap>
        );
      })()}
      </GlassOrPlain>
        );
      })()}
    </>
  );
}
