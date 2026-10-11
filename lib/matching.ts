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

// 行銷用語，對辨識沒有資訊量
const STOPWORDS = new Set([
  "預購", "現貨", "海外現貨", "現貨秒發", "正版授權", "限量", "雕像",
  "系列", "場景", "第一彈", "第二彈", "第三彈", "第四彈", "第五彈",
  "含運", "工作室", "studio", "studios", "x", "×", "gk",
]);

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
  ["葬送的芙莉蓮", ["芙莉蓮"]],
  ["銀魂", ["銀魂", "伊麗莎白"]],
  ["Fate", ["fate", "殺生院", "saber"]],
  ["原神", ["原神", "八重神子", "妮露", "雷電將軍"]],
];

export type ContentRating = "general" | "suggestive" | "adult";

const ADULT_KEYWORDS = [
  "色色", "r18", "r-18", "18+", "成人", "矽膠", "可脫", "脫衣",
  "裸", "夜襲", "性感私房",
];

// 擦邊（性感系）：不到 18+，但不適合直接出現在首頁
const SUGGESTIVE_KEYWORDS = [
  "泳裝", "性感", "兔女", "內衣", "比基尼", "出浴", "濕身",
  "誘惑", "魅惑", "黑絲", "hot girls", "女僕", "蕾絲", "吊帶襪",
  "透視", "死庫水", "洗澡", "沐浴", "泡湯", "睡衣", "浴巾",
];

export function normalizeName(name: string): string {
  return name
    .replace(/【[^】]*】/g, " ")
    .replace(/[（）()\[\]｜|,，!！?？~～·・&＆]/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function extractTokens(name: string): string[] {
  const tokens = normalizeName(name)
    .split(" ")
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !STOPWORDS.has(t));
  return [...new Set(tokens)];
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

const MIN_SHARED_TOKENS = 2;
const MIN_SCORE = 0.3;

// 比例詞（1/6、1/4…）太常見，不能當成「兩個商品是同款」的證據
function isScaleToken(token: string): boolean {
  return /^\d+\/\d+$/.test(token);
}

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
            if (!isScaleToken(t)) sharedDistinctive++;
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
