// 名稱辨識核心：商品名稱清洗、斷詞、作品辨識、成人判定、跨代理商相似度配對。
// 配對是「猜測」：UI 一律以「可能同款」呈現。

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
  const normalized = normalizeName(name);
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

// 門檻以真實商品名驗證：同款黏寫案例 dice≈0.78；同工作室不同商品 dice≈0.39（被分數擋）；
// 同作品不同角色、只共享作品名的組合（被「有效共享詞」擋）
const MIN_SHARED_TOKENS = 2; // 有效（非比例、非作品名）共享單元下限
const MIN_SCORE = 0.45;

// 比例詞（1/6、1/4…）太常見，不能當成「兩個商品是同款」的證據
function isScaleToken(token: string): boolean {
  return /^\d+\/\d+$/.test(token);
}

// 作品名／代表角色的單元同理：只計入相似分數，不計入同款證據門檻，
// 否則「葬送的芙莉蓮」這種長作品名一共享就會把不同商品湊成同款
const SERIES_UNITS: Set<string> = (() => {
  const set = new Set<string>();
  for (const [, aliases] of SERIES_ALIASES) {
    for (const alias of aliases) {
      for (const unit of extractTokens(alias)) {
        set.add(unit);
      }
    }
  }
  return set;
})();

export function computeMatches(listings: MatchInput[]): MatchPair[] {
  const tokenized = listings.map((l) => {
    const tokens = extractTokens(l.name);
    return { ...l, tokens, tokenSet: new Set(tokens) };
  });

  // 倒排索引：token → 擁有它的 listings，避免全量兩兩比較
  const index = new Map<string, number[]>();
  tokenized.forEach((l, i) => {
    for (const token of l.tokens) {
      const bucket = index.get(token);
      if (bucket) bucket.push(i);
      else index.set(token, [i]);
    }
  });

  const seen = new Set<string>();
  const pairs: MatchPair[] = [];

  for (const bucket of index.values()) {
    if (bucket.length < 2) continue;
    for (let x = 0; x < bucket.length; x++) {
      for (let y = x + 1; y < bucket.length; y++) {
        const a = tokenized[bucket[x]];
        const b = tokenized[bucket[y]];
        if (a.distributor === b.distributor) continue;
        const key = a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`;
        if (seen.has(key)) continue;
        seen.add(key);

        let shared = 0;
        let sharedDistinctive = 0;
        for (const t of a.tokens) {
          if (b.tokenSet.has(t)) {
            shared++;
            if (!isScaleToken(t) && !SERIES_UNITS.has(t)) sharedDistinctive++;
          }
        }
        if (sharedDistinctive < MIN_SHARED_TOKENS) continue;
        const score = dice(shared, a.tokens.length, b.tokens.length);
        if (score < MIN_SCORE) continue;

        pairs.push({ listingId: a.id, matchedListingId: b.id, score });
        pairs.push({ listingId: b.id, matchedListingId: a.id, score });
      }
    }
  }

  return pairs;
}
