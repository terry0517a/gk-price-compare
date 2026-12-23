// 名稱辨識核心：商品名稱清洗、斷詞、作品辨識、成人判定、跨代理商相似度配對。
// 配對是「猜測」：UI 一律以「可能同款」呈現。

import { extractStudio, studioKey } from "./studio";

export interface MatchInput {
  id: number;
  distributor: string;
  name: string;
}

export interface MatchPair {
  listingId: number;
  matchedListingId: number;
  score: number;
}

// 行銷噪音：斷詞前先從字串整段移除（中文黏寫也移得掉）
const NOISE_PATTERNS: RegExp[] = [
  /海外現貨|現貨秒發|正版授權|已結單|預購|現貨|含運|限量款?|雕像|系列|場景|聯動|聯名|工作室/g,
  /第[0-9一二三四五六七八九十]+彈/g,
];

// 拉丁／數字段的無資訊詞
const LATIN_STOPWORDS = new Set(["studio", "studios", "x", "gk", "ver"]);

// 作品字典：正規名稱 → 會出現在商品名裡的別名／代表性角色
const SERIES_ALIASES: [string, string[]][] = [
  ["海賊王", ["海賊王", "航海王", "one piece", "魯夫", "草帽海賊團", "卡塔庫栗"]],
  ["寶可夢", ["寶可夢", "pokemon", "神奇寶貝", "皮卡丘", "可達鴨", "耿鬼", "妙蛙種子"]],
  ["火影忍者", ["火影忍者", "疾風傳", "宇智波", "卡卡西"]],
  ["間諜家家酒", ["間諜家家酒", "spy family", "阿尼亞"]],
  ["七龍珠", ["七龍珠", "dragon ball", "悟空", "沙魯", "普烏"]],
  ["灌籃高手", ["灌籃高手", "slam dunk", "櫻木花道", "流川楓", "湘北"]],
  ["咒術迴戰", ["咒術迴戰", "五條悟", "咒術師"]],
  ["進擊的巨人", ["進擊的巨人", "米卡莎", "艾連", "阿爾敏"]],
  ["鏈鋸人", ["鏈鋸人", "瑪奇瑪", "電次"]],
  ["遊戲王", ["遊戲王", "青眼", "黑魔導"]],
  ["數碼寶貝", ["數碼寶貝", "數碼", "亞古獸"]],
  ["吉卜力", ["神隱少女", "龍貓", "宮崎駿", "無臉男", "魔法公主", "霍爾"]],
  ["東京喰種", ["東京喰種", "金木研"]],
  ["獵人", ["全職獵人", "獵人", "奇犽", "尼特羅"]],
  ["葬送的芙莉蓮", ["葬送的芙莉蓮", "芙莉蓮"]],
  ["銀魂", ["銀魂", "伊麗莎白"]],
  ["Fate", ["fate", "殺生院", "saber"]],
  ["原神", ["原神", "八重神子", "妮露", "雷電將軍"]],
  ["魔物獵人", ["魔物獵人", "monster hunter", "怨虎龍", "鎖刃龍"]],
  ["絕區零", ["絕區零", "zenless"]],
  ["崩壞星穹鐵道", ["崩壞星穹鐵道", "星穹鐵道", "崩壞"]],
  ["碧藍航線", ["碧藍航線", "azur lane"]],
  ["碧藍檔案", ["碧藍檔案", "蔚藍檔案", "blue archive"]],
  ["死神", ["死神", "bleach", "井上織姬", "黑崎一護"]],
  ["我的英雄學院", ["我的英雄學院", "綠谷出久", "爆豪勝己"]],
  ["鬼滅之刃", ["鬼滅之刃", "demon slayer", "炭治郎", "彌豆子"]],
  ["我推的孩子", ["我推的孩子", "星野愛"]],
  ["Re:從零開始", ["從零開始的異世界", "雷姆", "拉姆", "愛蜜莉雅"]],
  ["偶像大師", ["偶像大師", "idolmaster", "樋口圓香"]],
  ["零之使魔", ["零之使魔", "露易絲"]],
  ["膽大黨", ["膽大黨", "dandadan"]],
  ["蠟筆小新", ["蠟筆小新", "小新"]],
  ["鳴潮", ["鳴潮", "wuthering"]],
  ["凡人修仙傳", ["凡人修仙傳", "凡人動畫", "韓立"]],
  ["刃牙", ["刃牙", "範馬勇次郎", "范馬勇次郎"]],
  ["超人力霸王", ["超人力霸王", "奧特曼", "奧特小q"]],
  ["賽博朋克", ["賽博朋克", "邊緣行者", "cyberpunk"]],
  ["名偵探柯南", ["名偵探柯南", "工藤新一"]],
  ["咒術迴戰", ["咒術迴戰", "五條悟", "咒術師", "兩面宿儺", "両面宿儺"]],
];

export type ContentRating = "general" | "suggestive" | "adult";

// 首頁「熱門優先」排序用：越前面越熱門（台灣 GK 圈主流 IP），
// 不在清單上的作品與無法辨識作品者沉到最後
export const POPULAR_SERIES = [
  "海賊王", "火影忍者", "七龍珠", "灌籃高手", "寶可夢", "咒術迴戰",
  "鏈鋸人", "進擊的巨人", "間諜家家酒", "東京喰種", "獵人",
  "葬送的芙莉蓮", "數碼寶貝", "遊戲王", "吉卜力", "銀魂", "原神", "Fate",
];

const SERIES_RANK = new Map(POPULAR_SERIES.map((s, i) => [s, i]));

export function seriesRank(series: string | null): number {
  if (!series) return POPULAR_SERIES.length + 1;
  return SERIES_RANK.get(series) ?? POPULAR_SERIES.length;
}

// seriesRank 的 SQL 版：讓資料庫直接依熱門度排序分頁，結果必須與 JS 版一致
export function seriesRankSql(column = "series"): { sql: string; args: string[] } {
  const whens = POPULAR_SERIES.map((_, i) => `WHEN ? THEN ${i}`).join(" ");
  return {
    sql: `(CASE WHEN ${column} IS NULL THEN ${POPULAR_SERIES.length + 1} ELSE (CASE ${column} ${whens} ELSE ${POPULAR_SERIES.length} END) END)`,
    args: [...POPULAR_SERIES],
  };
}

const ADULT_KEYWORDS = [
  "色色", "r18", "r-18", "18+", "成人", "矽膠", "可脫", "脫衣",
  "裸", "夜襲", "性感私房", "觸手",
  // 專出成人商品的工作室（2026-10-21/24 自動抓取漏網事件後加入）
  "spider-studio", "beast-studio",
];

// 擦邊（性感系）：不到 18+，但不適合直接出現在首頁
const SUGGESTIVE_KEYWORDS = [
  "泳裝", "性感", "兔女", "內衣", "比基尼", "出浴", "濕身",
  "誘惑", "魅惑", "黑絲", "hot girls", "女僕", "蕾絲", "吊帶襪",
  "透視", "死庫水", "洗澡", "沐浴", "泡湯", "睡衣", "浴巾", "懷孕",
  "素體", "爆衣",
];

export function normalizeName(name: string): string {
  return name
    .replace(/【[^】]*】/g, " ")
    .replace(/[（）()\[\]｜|,，!！?？~～·・&＆]/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// 比對單元：拉丁／數字段整段一個單元（含 1/6 這類比例詞）；
// 中文（含日文假名）段展開成二字詞——這樣「龍貓卡西法」和「龍貓卡西法夢幻」、
// 「MMLAND喵喵島」和「喵喵島 MMLAND」這類黏寫／加長的同款名稱才比得起來
export function extractTokens(name: string): string[] {
  let s = normalizeName(name);
  for (const pattern of NOISE_PATTERNS) {
    s = s.replace(pattern, " ");
  }

  const runs = s.match(/[a-z0-9][a-z0-9./+'-]*|[぀-ヿ㐀-鿿]+/g) ?? [];
  const units = new Set<string>();
  for (const run of runs) {
    if (/^[a-z0-9]/.test(run)) {
      if (!LATIN_STOPWORDS.has(run)) units.add(run);
    } else if (run.length === 1) {
      units.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        units.add(run.slice(i, i + 2));
      }
    }
  }
  return [...units];
}

export function detectSeries(name: string): string | null {
  const normalized = normalizeName(name);
  for (const [canonical, aliases] of SERIES_ALIASES) {
    if (aliases.some((alias) => normalized.includes(alias))) {
      return canonical;
    }
  }
  return null;
}

export function detectRating(name: string): ContentRating {
  // normalizeName 會丟掉【】裡的字（配對用不到），但店家常把分級寫在那裡（【R18預購】），
  // 所以分級要連原始名稱一起看——2026-12-20 發現約 50 件因此被判成一般
  const normalized = `${normalizeName(name)} ${name.toLowerCase()}`;
  if (ADULT_KEYWORDS.some((kw) => normalized.includes(kw))) return "adult";
  if (SUGGESTIVE_KEYWORDS.some((kw) => normalized.includes(kw))) return "suggestive";
  return "general";
}

// 分級高低序：頁面只顯示不高於自身分級的「可能同款」
export const RATING_RANK: Record<ContentRating, number> = {
  general: 0,
  suggestive: 1,
  adult: 2,
};

// Dice 係數：2×交集 / (|A|+|B|)
function dice(shared: number, lenA: number, lenB: number): number {
  return (2 * shared) / (lenA + lenB);
}

export function similarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  const shared = a.filter((t) => setB.has(t)).length;
  return dice(shared, a.length, b.length);
}

// 同款判定的三道關卡（2026-10-26 重寫：原本線上 13 組有 11 組誤配）：
//   1. 同一家工作室——不同店賣的是同一家工作室的同一件貨
//   2. 共享「罕見詞」——作品名、角色名、「裝飾畫」這類到處都有的詞不算證據
//   3. 整體相似度夠高
const MIN_SCORE = 0.45;
// 一個詞出現在超過這個比例的商品裡，就太常見、不能當同款證據
const COMMON_TOKEN_RATIO = 0.02;
const MIN_DISTINCTIVE_SAME_STUDIO = 2; // 已確認同工作室時需要的罕見共享詞
const MIN_DISTINCTIVE_NO_STUDIO = 4; // 工作室資訊缺失時要求更多證據
// 同款的商品名幾乎完全重疊；同工作室的「不同商品」只會部分重疊
const MIN_COVERAGE = 0.6;

// 同一家工作室常被寫成「喵喵島」與「MMLAND喵喵島」，互相包含即視為同一家
function studiosMatch(a: string, b: string): boolean {
  return a === b || a.includes(b) || b.includes(a);
}

// 比例詞（1/6、1/4…）太常見，不能當成「兩個商品是同款」的證據
function isScaleToken(token: string): boolean {
  return /^\d+\/\d+$/.test(token);
}

// 作品名與代表角色的字詞：無論在語料中多罕見，都不能證明「這兩件是同一款」
// （魔物獵人的怨虎龍 vs 鎖刃龍、安妮亞的舞獅版 vs 泳圈版）
const SERIES_TOKENS: Set<string> = (() => {
  const set = new Set<string>();
  for (const [canonical, aliases] of SERIES_ALIASES) {
    for (const term of [canonical, ...aliases]) {
      for (const token of extractTokens(term)) set.add(token);
    }
  }
  return set;
})();

export function computeMatches(listings: MatchInput[]): MatchPair[] {
  const tokenized = listings.map((l) => {
    const tokens = extractTokens(l.name);
    const studio = extractStudio(l.name);
    return {
      ...l,
      tokens,
      tokenSet: new Set(tokens),
      studio: studio ? studioKey(studio) : null,
      // 工作室本身的字詞不算「商品證據」——同工作室是另一道獨立關卡
      studioTokens: studio ? new Set(extractTokens(studio)) : new Set<string>(),
    };
  });

  // 詞頻統計：出現在越多商品裡的詞，越不能當作「這兩件是同款」的證據
  const docFreq = new Map<string, number>();
  for (const l of tokenized) {
    for (const token of l.tokenSet) {
      docFreq.set(token, (docFreq.get(token) ?? 0) + 1);
    }
  }
  const commonCutoff = Math.max(2, Math.ceil(listings.length * COMMON_TOKEN_RATIO));

  // 倒排索引：token → 擁有它的 listings，避免全量兩兩比較
  const index = new Map<string, number[]>();
  tokenized.forEach((l, i) => {
    for (const token of l.tokens) {
      const bucket = index.get(token);
      if (bucket) bucket.push(i);
      else index.set(token, [i]);
    }
  });

  const pairs: MatchPair[] = [];
  // 每件商品各自數「和後面每件共享幾個罕見詞」：證據詞必定罕見，
  // 合格配對至少共享 MIN_DISTINCTIVE_SAME_STUDIO 個，少於這個數的不必細比。
  // 計數表每件重用、最多 N 筆——舊寫法用全域 Set 去重，組合數隨 N² 長大，
  // 全目錄 7.8 萬件時約 9600 萬組，超過 Set 上限（2^24）而崩潰。
  const sharedRare = new Map<number, number>();

  for (let i = 0; i < tokenized.length; i++) {
    const a = tokenized[i];
    sharedRare.clear();
    for (const token of a.tokenSet) {
      if ((docFreq.get(token) ?? 0) > commonCutoff) continue;
      const bucket = index.get(token)!;
      // 桶子依索引遞增排列，只看比自己後面的商品，每組只比一次
      for (let k = bucket.length - 1; k >= 0 && bucket[k] > i; k--) {
        sharedRare.set(bucket[k], (sharedRare.get(bucket[k]) ?? 0) + 1);
      }
    }
    for (const [j, rareCount] of sharedRare) {
      if (rareCount < MIN_DISTINCTIVE_SAME_STUDIO) continue;
      const b = tokenized[j];
      if (a.distributor === b.distributor) continue;

      // 關卡 1：兩邊都有工作室資訊時必須是同一家
      const bothHaveStudio = a.studio !== null && b.studio !== null;
      if (bothHaveStudio && !studiosMatch(a.studio!, b.studio!)) continue;

      // 「商品證據」＝罕見、非比例、非工作室名的詞
      const isEvidence = (token: string, side: typeof a) =>
        !isScaleToken(token) &&
        !SERIES_TOKENS.has(token) &&
        !side.studioTokens.has(token) &&
        (docFreq.get(token) ?? 0) <= commonCutoff;

      let shared = 0;
      let distinctive = 0;
      for (const token of a.tokens) {
        if (!b.tokenSet.has(token)) continue;
        shared++;
        if (isEvidence(token, a) && isEvidence(token, b)) distinctive++; // 關卡 2
      }

      const required = bothHaveStudio
        ? MIN_DISTINCTIVE_SAME_STUDIO
        : MIN_DISTINCTIVE_NO_STUDIO;
      if (distinctive < required) continue;

      // 關卡 3：覆蓋率——同款的商品名幾乎全部重疊，
      // 同工作室的不同商品（暴怒小新 vs 江口洋介小新）只會部分重疊
      const evidenceCount = (side: typeof a) =>
        side.tokens.filter((t) => isEvidence(t, side)).length;
      const minEvidence = Math.min(evidenceCount(a), evidenceCount(b));
      if (minEvidence === 0 || distinctive / minEvidence < MIN_COVERAGE) continue;

      const score = dice(shared, a.tokens.length, b.tokens.length);
      if (score < MIN_SCORE) continue;

      pairs.push({ listingId: a.id, matchedListingId: b.id, score });
      pairs.push({ listingId: b.id, matchedListingId: a.id, score });
    }
  }

  return pairs;
}
