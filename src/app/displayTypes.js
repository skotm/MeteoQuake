// 表示種別(強震モニタ/長周期モニタ)のカタログ。
// Windows版(Tauri)でのみ切り替え可能で、Web版は常に jma_s(震度・地表)。
// Rust側 mq-core display::DISPLAY_TYPES と対応する。

export const DEFAULT_DISPLAY_TYPE = "jma_s";

// メニュー表示用のグループ定義。base は地表/地中サフィックスを除いた種別。
// longPeriod: true のグループは地表のみ(地中が存在しない)。
export const DISPLAY_TYPE_GROUPS = [
  {
    label: "強震モニタ",
    items: [
      { base: "jma", label: "震度" },
      { base: "acmap", label: "加速度" },
      { base: "vcmap", label: "速度" },
      { base: "dcmap", label: "変位" },
    ],
  },
  {
    label: "応答スペクトル",
    items: [
      { base: "rsp0125", label: "0.125Hz" },
      { base: "rsp0250", label: "0.25Hz" },
      { base: "rsp0500", label: "0.5Hz" },
      { base: "rsp1000", label: "1Hz" },
      { base: "rsp2000", label: "2Hz" },
      { base: "rsp4000", label: "4Hz" },
    ],
  },
  {
    label: "長周期地震動",
    longPeriod: true,
    items: [
      { base: "abrspmx", label: "最大" },
      { base: "abrsp1s", label: "1秒" },
      { base: "abrsp2s", label: "2秒" },
      { base: "abrsp3s", label: "3秒" },
      { base: "abrsp4s", label: "4秒" },
      { base: "abrsp5s", label: "5秒" },
      { base: "abrsp6s", label: "6秒" },
      { base: "abrsp7s", label: "7秒" },
    ],
  },
];

const VALID_DISPLAY_TYPES = new Set();
for (const group of DISPLAY_TYPE_GROUPS) {
  for (const item of group.items) {
    VALID_DISPLAY_TYPES.add(`${item.base}_s`);
    if (!group.longPeriod) VALID_DISPLAY_TYPES.add(`${item.base}_b`);
  }
}

export function isValidDisplayType(displayType) {
  return VALID_DISPLAY_TYPES.has(displayType);
}

// "acmap_b" → { base: "acmap", surface: "b", longPeriod: false, label: "加速度" }
export function parseDisplayType(displayType) {
  const surface = displayType.endsWith("_b") ? "b" : "s";
  const base = displayType.slice(0, -2);
  for (const group of DISPLAY_TYPE_GROUPS) {
    const item = group.items.find((i) => i.base === base);
    if (item) {
      return { base, surface, longPeriod: !!group.longPeriod, groupLabel: group.label, label: item.label };
    }
  }
  return { base, surface, longPeriod: false, groupLabel: "", label: displayType };
}

// 地図上のチップ表示用ラベル。例: "加速度・地中" / "長周期 最大" / "応答 1Hz・地表"
export function displayTypeChipLabel(displayType) {
  const p = parseDisplayType(displayType);
  if (p.longPeriod) return `長周期 ${p.label}`;
  if (p.groupLabel === "応答スペクトル") return `応答 ${p.label}・${p.surface === "b" ? "地中" : "地表"}`;
  return `${p.label}・${p.surface === "b" ? "地中" : "地表"}`;
}

// 値域バー(しきい値スライダー)用のスケール定義。
// 全種別とも公式凡例では同じグラデーションで、位置は震度換算値(-3〜7)で
// 共通に持つ。種別ごとに目盛りラベルと単位だけが変わる(公式の凡例画像
// ScaleImg / ScaleImg2 で確認済み)。ticks は [震度換算位置, ラベル]。
// 長周期は色の対応がやや特殊なため、位置→Sva の換算は近似。
const SCALE_TICKS = {
  jma: {
    unit: null,
    ticks: [[-3, "-3"], [-2, "-2"], [-1, "-1"], [0, "0"], [1, "1"], [2, "2"], [3, "3"], [4, "4"], [5, "5"], [6, "6"], [7, "7"]],
  },
  acmap: {
    unit: "gal",
    ticks: [[-3, "0.01"], [-1, "0.1"], [1, "1"], [3, "10"], [5, "100"], [7, "1000"]],
  },
  vcmap: {
    unit: "cm/s",
    ticks: [[-3, "0.001"], [-1, "0.01"], [1, "0.1"], [3, "1"], [5, "10"], [7, "100"]],
  },
  dcmap: {
    unit: "cm",
    ticks: [[-3, "0.0001"], [-1, "0.001"], [1, "0.01"], [3, "0.1"], [5, "1"], [7, "10"]],
  },
  // 応答スペクトルは速度と同じスケール
  rsp: {
    unit: "cm/s",
    ticks: [[-3, "0.001"], [-1, "0.01"], [1, "0.1"], [3, "1"], [5, "10"], [7, "100"]],
  },
  // 長周期: Sva[cm/s] 0.001〜1000。位置 I に対して log10(Sva) = 0.6I - 1.2
  abrsp: {
    unit: "Sva cm/s",
    ticks: [[-3, "0.001"], [-1.33, "0.01"], [0.33, "0.1"], [2, "1"], [3.67, "10"], [5.33, "100"], [7, "1000"]],
  },
};

export function displayTypeScale(displayType) {
  const { base } = parseDisplayType(displayType);
  if (base.startsWith("rsp")) return SCALE_TICKS.rsp;
  if (base.startsWith("abrsp")) return SCALE_TICKS.abrsp;
  return SCALE_TICKS[base] || SCALE_TICKS.jma;
}

const STORAGE_KEY = "mq-display-type";

export function loadStoredDisplayType() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isValidDisplayType(stored) ? stored : DEFAULT_DISPLAY_TYPE;
  } catch {
    return DEFAULT_DISPLAY_TYPE;
  }
}

export function saveDisplayType(displayType) {
  try {
    localStorage.setItem(STORAGE_KEY, displayType);
  } catch {
    // 保存できなくても動作は続ける
  }
}
