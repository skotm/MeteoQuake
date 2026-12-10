/**
 * useRealtimeStream.ts
 * ------------------------------------------------------------
 * リアルタイムタブ用のデータ取得フック。
 *  1. マウント時に GET {baseUrl}/v1/bootstrap で観測点メタデータ+初期値を取得
 *  2. WS {baseUrl}/v1/stream に接続し、以降は差分バイナリを受信
 *  3. 受信値は毎回の再レンダーを避けるため ref に蓄積し、一定間隔
 *     (UPDATE_THROTTLE_MS)でまとめてReact stateへ反映する
 *  4. タブが非アクティブ(enabled=false)になっても即座には切断しない。
 *     DISCONNECT_GRACE_MSの猶予期間中にタブへ戻れば、再接続・再bootstrapを
 *     せずそのまま同じ接続を使い続ける(タブの行き来のたびに毎回
 *     bootstrap+WS再接続が走っていた問題への対応)。猶予期間を過ぎても
 *     非アクティブなままなら、そこで初めて実際に切断する。
 *
 * Tauri(Windowsアプリ)環境では Collector を経由しない:
 *  - bootstrap の代わりに invoke('realtime_start') で Rust 側の収集を開始し、
 *    初期スナップショット(bootstrap と同形のJSON)を受け取る
 *  - 差分は listen('realtime-frame') で受け取る。ペイロードは WS と同一形式の
 *    バイナリフレームのバイト列(number[])で、同じ decodeIntensityDelta で処理する
 *  - 切断時は unlisten + invoke('realtime_stop')
 *  状態(status)や猶予期間・再試行の意味は Web 経路と揃えてある。
 *  token は Tauri 経路では使わない。
 */
import { useEffect, useRef, useState, useCallback } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { decodeIntensityDelta, type IntensityEntry } from "./realtimeProtocolClient";

export interface RealtimeStation {
  id: number;
  source: "kmoni" | "snet";
  station_code: string;
  name: string;
  lat: number;
  lon: number;
}

export interface RealtimeStreamState {
  status: "idle" | "connecting" | "open" | "closed" | "error" | "unauthorized";
  stations: RealtimeStation[];
  // id -> 計測震度相当値(データが無い/無効化された観測点はキーごと存在しない)
  values: Map<number, number>;
  serverTime: string | null;
  // 直近に受信したWSメッセージが指すデータ時刻(サーバー側の観測時刻)。
  // bootstrap直後・まだ差分を1件も受け取っていない間はnull。
  dataTime: Date | null;
  lastError: string | null;
  // 表示チャンネル(Tauriのみ): id -> 生RGBのCSS色("#rrggbb")。
  // 表示種別が jma_s の間は空のまま(数値表示を使う)。
  displayColors: Map<number, string>;
  displayDataTime: Date | null;
}

export interface RealtimeStreamHandle extends RealtimeStreamState {
  // 表示種別を切り替える(Tauriのみ有効。Webでは何もしない)。
  setDisplayType: (displayType: string) => void;
}

// 表示チャンネルのフレーム(mq-core display.rs と対):
// [type u8=0x02][dataTime u32 unix秒][count u16][id u16][r][g][b] × count
function decodeDisplayFrame(bytes: Uint8Array): { dataTime: Date; colors: Map<number, string> } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dataTime = new Date(view.getUint32(1, true) * 1000);
  const count = view.getUint16(5, true);
  const colors = new Map<number, string>();
  let offset = 7;
  for (let i = 0; i < count && offset + 5 <= bytes.byteLength; i++) {
    const id = view.getUint16(offset, true);
    const r = bytes[offset + 2];
    const g = bytes[offset + 3];
    const b = bytes[offset + 4];
    colors.set(id, `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`);
    offset += 5;
  }
  return { dataTime, colors };
}

// bootstrap(HTTP)と realtime_start(Tauriコマンド)が返す共通の形。
// Tauri 側の戻り値は Collector の GET /v1/bootstrap と同形という契約。
interface RealtimeBootstrapData {
  stations?: RealtimeStation[];
  values: Array<{ id: number; intensity: number }>;
  serverTime?: string | null;
  credits?: unknown;
}

const UPDATE_THROTTLE_MS = 500;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;
// タブを離れてから実際に切断するまでの猶予。短いタブの行き来なら
// この間に収まり、接続を維持したままにできる。
const DISCONNECT_GRACE_MS = 60_000;

export function useRealtimeStream(baseUrl: string, enabled: boolean, token?: string): RealtimeStreamHandle {
  const [state, setState] = useState<RealtimeStreamState>({
    status: "idle",
    stations: [],
    values: new Map(),
    serverTime: null,
    dataTime: null,
    lastError: null,
    displayColors: new Map(),
    displayDataTime: null,
  });
  // 現在要求している表示種別。display-frame の種別照合と、
  // 再接続時の再適用に使う。
  const displayTypeRef = useRef("jma_s");

  const setDisplayType = useCallback((displayType: string) => {
    displayTypeRef.current = displayType;
    // 前の種別の色が残らないよう、切り替え時点でクリアする
    setState((prev) => ({ ...prev, displayColors: new Map(), displayDataTime: null }));
    if (isTauri()) {
      void invoke("realtime_set_display_type", { displayType }).catch(() => {});
    }
  }, []);

  // 受信値の実体はrefで持ち、setStateは間引いて呼ぶ
  const valuesRef = useRef<Map<number, number>>(new Map());
  const latestDataTimeRef = useRef<Date | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const disconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  // true = baseUrl/tokenの変更またはアンマウントによる完全終了。
  // (enabled=falseの一時停止とは区別する)
  const stoppedRef = useRef(false);
  const connectingOrConnectedRef = useRef(false);

  // enabled切り替え用のeffectから呼び出せるよう、接続開始/切断の実体をrefに保持する
  const connectFnRef = useRef<() => void>(() => {});
  const teardownFnRef = useRef<() => void>(() => {});

  const flush = useCallback(() => {
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    // Mapを複製してstateに渡す(参照を変えないとReactが変化を検知できないため)
    setState((prev) => ({
      ...prev,
      values: new Map(valuesRef.current),
      dataTime: latestDataTimeRef.current,
    }));
  }, []);

  const applyEntries = useCallback((entries: IntensityEntry[]) => {
    for (const e of entries) {
      if (e.intensity === null) {
        valuesRef.current.delete(e.id);
      } else {
        valuesRef.current.set(e.id, e.intensity);
      }
    }
    dirtyRef.current = true;
  }, []);

  // 接続の確立・維持ロジック本体。baseUrl/tokenが変わらない限り、
  // enabledのON/OFF(タブの出入り)では再実行されない。
  useEffect(() => {
    stoppedRef.current = false;
    connectingOrConnectedRef.current = false;

    const httpBase = baseUrl.replace(/\/$/, "");
    const wsBase = httpBase.replace(/^http/, "ws");
    // Tauri 環境では Collector を使わず Rust 側コマンド/イベントで代替する。
    // Web 環境では isTauri() が false になり、従来経路のみが動く。
    const tauri = isTauri();

    // Tauri 経路の購読状態(この effect のクロージャ内でのみ使う)
    let unlistenFrame: UnlistenFn | null = null;
    let unlistenDisplayFrame: UnlistenFn | null = null;
    let tauriSubscriptionWanted = false;

    function teardownConnection() {
      if (tauri) {
        teardownTauri();
        return;
      }
      wsRef.current?.close();
      wsRef.current = null;
      connectingOrConnectedRef.current = false;
    }

    async function bootstrap() {
      if (stoppedRef.current) return;
      connectingOrConnectedRef.current = true;
      setState((prev) => ({ ...prev, status: "connecting", lastError: null }));
      try {
        const res = await fetch(`${httpBase}/v1/bootstrap`, {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });

        if (res.status === 401) {
          // トークンが間違っている(または未設定)場合は、何度リトライしても
          // 成功しない。無限リトライで無駄な負荷をかけないよう、ここで
          // 打ち切る。ユーザーがトークンを変更すれば(=token依存のeffectが
          // 再実行されるので)自動的に再挑戦される。
          if (!stoppedRef.current) {
            connectingOrConnectedRef.current = false;
            setState((prev) => ({
              ...prev,
              status: "unauthorized",
              lastError: "認証に失敗しました。アクセストークンを確認してください。",
            }));
          }
          return;
        }

        if (!res.ok) throw new Error(`bootstrap failed: ${res.status}`);
        const data = await res.json();
        if (stoppedRef.current) return;

        valuesRef.current = new Map(
          (data.values as Array<{ id: number; intensity: number }>).map((v) => [v.id, v.intensity])
        );

        setState((prev) => ({
          ...prev,
          stations: data.stations ?? [],
          values: new Map(valuesRef.current),
          serverTime: data.serverTime ?? null,
        }));

        connectWs();
      } catch (err) {
        if (stoppedRef.current) return;
        connectingOrConnectedRef.current = false;
        setState((prev) => ({ ...prev, status: "error", lastError: String(err) }));
        scheduleReconnect();
      }
    }

    // ── Tauri 経路 ─────────────────────────────────────────────
    // bootstrap の代わりに realtime_start で初期スナップショットを取得し、
    // 以降は realtime-frame イベントで差分フレームを受け取る。
    async function startTauri() {
      if (stoppedRef.current) return;
      connectingOrConnectedRef.current = true;
      tauriSubscriptionWanted = true;
      setState((prev) => ({ ...prev, status: "connecting", lastError: null }));
      // 購読を realtime_start より先に張ること。Rust 側は開始直後から
      // 差分フレームを emit し始めるが、リスナー未登録の間に emit された
      // イベントは捨てられる。特に初回フレームは全観測点分の値を含むため、
      // それを落とすと「値が変化した観測点だけが少しずつ表示される」
      // 状態になる (2026-12-10 実機で確認)。あわせて古い値は捨て、
      // スナップショット+差分で組み立て直す。
      valuesRef.current = new Map();
      try {
        await subscribeTauriFrames();
        if (stoppedRef.current || !tauriSubscriptionWanted) return;

        void invoke("diag_log", { message: "useRealtimeStream: invoking realtime_start" }).catch(() => {});
        const data = await invoke<RealtimeBootstrapData>("realtime_start");
        void invoke("diag_log", { message: `realtime_start ok: stations=${(data.stations ?? []).length} values=${(data.values ?? []).length}` }).catch(() => {});
        if (stoppedRef.current || !tauriSubscriptionWanted) {
          // 開始処理の最中に終了/切断された。Rust 側の収集だけが残らないよう
          // 明示的に止めておく。
          void invoke("realtime_stop").catch(() => {});
          return;
        }

        // invoke 中に届いた差分フレームの方がスナップショットより新しいので、
        // 既に値がある観測点は上書きしない。
        for (const v of data.values ?? []) {
          if (!valuesRef.current.has(v.id)) valuesRef.current.set(v.id, v.intensity);
        }

        setState((prev) => ({
          ...prev,
          stations: data.stations ?? [],
          values: new Map(valuesRef.current),
          serverTime: data.serverTime ?? null,
        }));

        reconnectAttemptRef.current = 0;
        setState((prev) => ({ ...prev, status: "open", lastError: null }));
        // 再接続でエンジンが作り直されていた場合に備え、表示種別を再適用する
        if (displayTypeRef.current !== "jma_s") {
          void invoke("realtime_set_display_type", { displayType: displayTypeRef.current }).catch(() => {});
        }
      } catch (err) {
        void invoke("diag_log", { message: `realtime_start error: ${String(err)}` }).catch(() => {});
        // 終了済み、または猶予期間明けの切断済みなら、エラー表示も再試行もしない
        if (stoppedRef.current || !tauriSubscriptionWanted) return;
        teardownTauri();
        setState((prev) => ({ ...prev, status: "error", lastError: String(err) }));
        scheduleReconnect();
      }
    }

    async function subscribeTauriFrames() {
      if (unlistenFrame) return;
      let diagFirstFrame = true;
      const unlisten = await listen<number[]>("realtime-frame", (event) => {
        if (diagFirstFrame) {
          diagFirstFrame = false;
          void invoke("diag_log", { message: "first realtime-frame received by front" }).catch(() => {});
        }
        // ペイロードはバイナリフレームのバイト列(number[])。WS の ArrayBuffer と
        // 同一形式なので、そのまま decodeIntensityDelta に渡す。
        try {
          const bytes = Uint8Array.from(event.payload ?? []);
          if (bytes.byteLength === 0) return;
          const msg = decodeIntensityDelta(bytes.buffer as ArrayBuffer);
          applyEntries(msg.entries);
          latestDataTimeRef.current = msg.dataTime;
          dirtyRef.current = true;
        } catch (err) {
          // WS 経路と同様、1フレームのデコード失敗では全体を落とさない
          console.error("[realtime] decode error", err);
        }
      });
      if (stoppedRef.current || !tauriSubscriptionWanted) {
        // listen の解決前に切断されていた場合は、購読を即座に破棄する
        unlisten();
        return;
      }
      unlistenFrame = unlisten;

      // 表示チャンネル(生RGBスナップショット)も同じタイミングで購読する
      const unlistenDisplay = await listen<{ display_type: string; frame: number[] }>(
        "display-frame",
        (event) => {
          // 種別切り替え直後に届いた旧種別のフレームは捨てる
          if (!event.payload || event.payload.display_type !== displayTypeRef.current) return;
          try {
            const { dataTime, colors } = decodeDisplayFrame(Uint8Array.from(event.payload.frame ?? []));
            setState((prev) => ({ ...prev, displayColors: colors, displayDataTime: dataTime }));
          } catch (err) {
            console.error("[realtime] display frame decode error", err);
          }
        }
      );
      if (stoppedRef.current || !tauriSubscriptionWanted) {
        unlistenDisplay();
        return;
      }
      unlistenDisplayFrame = unlistenDisplay;
    }

    function teardownTauri() {
      tauriSubscriptionWanted = false;
      if (unlistenFrame) {
        unlistenFrame();
        unlistenFrame = null;
      }
      if (unlistenDisplayFrame) {
        unlistenDisplayFrame();
        unlistenDisplayFrame = null;
      }
      connectingOrConnectedRef.current = false;
      void invoke("realtime_stop").catch(() => {});
    }

    // 経路によらない接続開始口。connectFn と再接続タイマーはこちらを使う。
    function startConnection() {
      if (tauri) {
        void startTauri();
      } else {
        void bootstrap();
      }
    }

    function connectWs() {
      if (stoppedRef.current) return;
      const streamUrl = new URL(`${wsBase}/v1/stream`);
      if (token) streamUrl.searchParams.set("token", token);
      const ws = new WebSocket(streamUrl.toString());
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttemptRef.current = 0;
        if (!stoppedRef.current) setState((prev) => ({ ...prev, status: "open", lastError: null }));
      };

      ws.onmessage = (ev) => {
        if (!(ev.data instanceof ArrayBuffer)) return;
        try {
          const msg = decodeIntensityDelta(ev.data);
          applyEntries(msg.entries);
          latestDataTimeRef.current = msg.dataTime;
          dirtyRef.current = true;
        } catch (err) {
          // 1メッセージのデコード失敗で接続全体を落とす必要は無いので、
          // ログだけ残して読み飛ばす
          console.error("[realtime] decode error", err);
        }
      };

      ws.onclose = () => {
        connectingOrConnectedRef.current = false;
        if (stoppedRef.current) return;
        setState((prev) => ({ ...prev, status: "closed" }));
        scheduleReconnect();
      };

      ws.onerror = () => {
        // onerrorの後にoncloseも呼ばれるので、再接続スケジューリングは
        // oncloseに一本化する(ここでは状態更新のみ)
        if (!stoppedRef.current) setState((prev) => ({ ...prev, status: "error" }));
      };
    }

    function scheduleReconnect() {
      if (stoppedRef.current) return;
      const attempt = reconnectAttemptRef.current++;
      const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS);
      reconnectTimerRef.current = setTimeout(() => {
        // bootstrapからやり直す(長時間切断していた場合、差分だけでは
        // 状態を正しく復元できないため)。Tauri経路では realtime_start の
        // やり直しに相当する。
        startConnection();
      }, delay);
    }

    connectFnRef.current = () => {
      if (stoppedRef.current || connectingOrConnectedRef.current) return;
      startConnection();
    };
    teardownFnRef.current = teardownConnection;

    flushTimerRef.current = setInterval(flush, UPDATE_THROTTLE_MS);

    return () => {
      // baseUrl/tokenが変わった場合、またはアンマウント時のみ実行される
      // (enabledはこのeffectの依存に含めていないため、タブの出入りでは実行されない)
      stoppedRef.current = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (disconnectTimerRef.current) clearTimeout(disconnectTimerRef.current);
      if (flushTimerRef.current) clearInterval(flushTimerRef.current);
      teardownConnection();
      latestDataTimeRef.current = null;
      setState({ status: "idle", stations: [], values: new Map(), serverTime: null, dataTime: null, lastError: null, displayColors: new Map(), displayDataTime: null });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseUrl, token, flush, applyEntries]);

  // enabled(タブのアクティブ/非アクティブ)の切り替えに反応する軽量なeffect。
  // ここではWS接続の生成・破棄そのものは行わず、上のeffectが用意した
  // connectFnRef/teardownFnRef経由で「開始する」「猶予期間後に止める」を
  // 指示するだけ。
  useEffect(() => {
    if (enabled) {
      if (disconnectTimerRef.current) {
        clearTimeout(disconnectTimerRef.current);
        disconnectTimerRef.current = null;
      }
      connectFnRef.current();
    } else {
      disconnectTimerRef.current = setTimeout(() => {
        teardownFnRef.current();
        setState((prev) => (prev.status === "idle" ? prev : { ...prev, status: "idle" }));
      }, DISCONNECT_GRACE_MS);
    }
  }, [enabled]);

  return { ...state, setDisplayType };
}
