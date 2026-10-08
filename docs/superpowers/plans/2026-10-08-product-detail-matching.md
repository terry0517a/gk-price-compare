# 商品詳細頁＋跨代理商配對＋作品標籤＋成人專區 實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 商品卡片改連站內詳細頁並顯示其他代理商可能同款比價；修正 toyer 庫存誤判；新增作品標籤與成人專區；篩選改瀏覽器端即時運算。

**Architecture:** 名稱辨識核心（清洗／斷詞／作品字典／成人關鍵字／相似度）放在 `lib/matching.ts`，爬蟲結束時對全部 listings 跑一次 enrichment（寫回 `series`、`is_adult`）並全量重建 `listing_matches` 表。詳細頁直接讀預算好的配對。首頁改為 server 撈資料、client component 篩選。

**Tech Stack:** Next.js 16（App Router、params/searchParams 為 Promise 需 await）、@libsql/client（Turso）、Tailwind 4、vitest。

**Spec:** `docs/superpowers/specs/2026-10-08-product-detail-matching-design.md`

## Global Constraints

- `AGENTS.md`：寫任何 Next.js 程式前先查 `node_modules/next/dist/docs/`；已確認動態路由寫法為 `params: Promise<{ id: string }>` + `await params`。
- commit message 結尾加 `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`。
- 所有測試指令：`npx vitest run <file>`；全部測試 `npm test`；建置驗證 `npm run build`。
- UI 文案一律繁體中文；配對結果顯示「可能同款」，不得寫成斷定語氣。
- 深色主題沿用 `app/globals.css` 既有的 `.glass`、`.glass-hover`、`.neon-text`、`.scan-divider` class。

---

### Task 1: 修正 toyer 預購商品被誤標為售完

**Files:**
- Modify: `lib/scrapers/toyer.ts:41-49`
- Test: `test/scrapers/toyer.test.ts`

**Interfaces:**
- Produces: `parseProductPage(html): ScrapedProduct`（行為變更：名稱含「預購」且不含「結單」→ `preorder`，即使 availability 是 OutOfStock）

**背景：** toyer 的 JSON-LD 對預購商品標 `"availability":"OutOfStock"`（fixture `test/fixtures/toyer-product.html` 即是：名稱含【預購】、availability OutOfStock）。現行邏輯 OutOfStock 優先 → 全被標成 sold_out。既有測試斷言 `sold_out` 是錯的，要一併改。

- [ ] **Step 1: 改測試期望並新增案例**

把 `test/scrapers/toyer.test.ts` 的 `expect(product.stockStatus).toBe("sold_out");` 改成 `expect(product.stockStatus).toBe("preorder");`，並在同一個 `describe("toyer parseProductPage")` 內加：

```ts
  it("marks 結單 items as sold_out even if the name also says 預購", () => {
    // 以 parse 出的實際商品名為錨點替換，避免誤改 fixture 裡其他 JSON 的 name 欄位
    const baseName = parseProductPage(productFixture).name;
    const html = productFixture.replaceAll(baseName, `【預購已結單】${baseName}`);
    expect(parseProductPage(html).stockStatus).toBe("sold_out");
  });

  it("marks items without 預購 and without OutOfStock as in_stock", () => {
    const baseName = parseProductPage(productFixture).name;
    const html = productFixture
      .replaceAll(baseName, "現貨 可達鴨 寶可夢")
      .replaceAll('"availability":"OutOfStock"', '"availability":"InStock"');
    expect(parseProductPage(html).stockStatus).toBe("in_stock");
  });
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npx vitest run test/scrapers/toyer.test.ts`
Expected: FAIL（第一個案例拿到 sold_out 而非 preorder）

- [ ] **Step 3: 修正判斷順序**

`lib/scrapers/toyer.ts` 中把：

```ts
  const availability = data.offers.availability ?? "";
  let stockStatus: ScrapedProduct["stockStatus"];
  if (availability.includes("OutOfStock")) {
    stockStatus = "sold_out";
  } else if (data.name.includes("預購")) {
    stockStatus = "preorder";
  } else {
    stockStatus = "in_stock";
  }
```

改為：

```ts
  const availability = data.offers.availability ?? "";
  let stockStatus: ScrapedProduct["stockStatus"];
  // toyer 的預購商品 JSON-LD 一律標 OutOfStock，名稱才是可否下單的依據
  if (data.name.includes("結單")) {
    stockStatus = "sold_out";
  } else if (data.name.includes("預購")) {
    stockStatus = "preorder";
  } else if (availability.includes("OutOfStock")) {
    stockStatus = "sold_out";
  } else {
    stockStatus = "in_stock";
  }
```

- [ ] **Step 4: 跑測試確認通過**

Run: `npx vitest run test/scrapers/toyer.test.ts`
Expected: PASS（4 個案例全過）

- [ ] **Step 5: Commit**

```bash
git add lib/scrapers/toyer.ts test/scrapers/toyer.test.ts
git commit -m "Fix toyer preorder items being marked sold_out

toyer marks preorder products OutOfStock in JSON-LD; the product name
(預購/結單) is the real signal for orderability.

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 2: 名稱辨識核心 `lib/matching.ts`

**Files:**
- Create: `lib/matching.ts`
- Test: `test/matching.test.ts`

**Interfaces:**
- Produces:
  - `normalizeName(name: string): string` — 去【…】前綴、全形轉半形、轉小寫
  - `extractTokens(name: string): string[]` — 去重的關鍵詞陣列
  - `detectSeries(name: string): string | null` — 作品名或 null
  - `isAdult(name: string): boolean`
  - `similarity(a: string[], b: string[]): number` — 0~1（Dice 係數）
  - `computeMatches(listings: MatchInput[]): MatchPair[]`，其中
    `interface MatchInput { id: number; distributor: string; name: string }`、
    `interface MatchPair { listingId: number; matchedListingId: number; score: number }`（雙向各一筆）

- [ ] **Step 1: 寫失敗測試 `test/matching.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import {
  normalizeName,
  extractTokens,
  detectSeries,
  isAdult,
  similarity,
  computeMatches,
} from "../lib/matching";

describe("normalizeName", () => {
  it("strips 【…】 marketing prefixes and lowercases", () => {
    expect(normalizeName("【海外現貨】抽象 五條阿尼亞 間諜家家酒")).toBe(
      "抽象 五條阿尼亞 間諜家家酒",
    );
    expect(normalizeName("【預購】OPPS 1/6 妮露")).toBe("opps 1/6 妮露");
  });
});

describe("extractTokens", () => {
  it("splits on whitespace and drops stopwords", () => {
    const tokens = extractTokens("【預購】Sun 櫻木花道買鞋 灌籃高手場景系類第三彈");
    expect(tokens).toContain("sun");
    expect(tokens).toContain("櫻木花道買鞋");
    expect(tokens).not.toContain("預購");
  });

  it("deduplicates tokens", () => {
    const tokens = extractTokens("皮卡丘 皮卡丘 寶可夢");
    expect(tokens.filter((t) => t === "皮卡丘")).toHaveLength(1);
  });
});

describe("detectSeries", () => {
  it("maps alias names to one canonical series", () => {
    expect(detectSeries("【海外現貨】Jacksdo 海賊船小海浪底座 泡泡馬特海賊王")).toBe("海賊王");
    expect(detectSeries("【現貨秒發】海賊王 泳裝系列第三彈 羅賓 X Hot Girls")).toBe("海賊王");
    expect(detectSeries("航海王馬林福特海軍本部創意擺件")).toBe("海賊王");
    expect(detectSeries("【預購】智爺 可達鴨 コダック 寶可夢作品 第2彈")).toBe("寶可夢");
    expect(detectSeries("LD×造夢坊 萌電 皮卡丘")).toBe("寶可夢");
    expect(detectSeries("【現貨秒發】火影忍者 宇智波佐助 X 忍工作室")).toBe("火影忍者");
  });

  it("returns null when no series keyword is found", () => {
    expect(detectSeries("【預購】 CPXX & DP9 1/1 功德箱")).toBeNull();
  });
});

describe("isAdult", () => {
  it("flags adult keywords", () => {
    expect(isAdult("【可動預購】可色色 ROSEIDOL ROSE005")).toBe(true);
    expect(isAdult("【預購】無名 1/6 原子之心 雙生舞伶 矽膠胸 可爆甲")).toBe(true);
    expect(isAdult("【預購】鯨歌 1/4 此世全部之欲 殺生院 R18")).toBe(true);
  });

  it("does not flag normal products", () => {
    expect(isAdult("【海外現貨】喵喵島 MMLAND 龍貓卡西法")).toBe(false);
    expect(isAdult("【現貨秒發】寶可夢 耿鬼 X FXW")).toBe(false);
  });
});

describe("similarity", () => {
  it("scores identical token sets as 1", () => {
    expect(similarity(["抽象", "五條阿尼亞"], ["抽象", "五條阿尼亞"])).toBe(1);
  });

  it("scores disjoint token sets as 0", () => {
    expect(similarity(["妮露"], ["赫拉克羅斯", "寶可夢"])).toBe(0);
  });
});

describe("computeMatches", () => {
  const listings = [
    { id: 1, distributor: "kytoyscollection", name: "【海外現貨】抽象 002 卡卡西阿尼 火影忍者 間諜家家酒" },
    { id: 2, distributor: "toyer", name: "【預購】抽象 002 卡卡西阿尼 火影忍者" },
    { id: 3, distributor: "toystation", name: "【現貨秒發】寶可夢 耿鬼 X FXW" },
    { id: 4, distributor: "kytoyscollection", name: "【海外現貨】抽象 004 第七班共鳴 天照阿尼亞" },
  ];

  it("matches the same product across distributors, both directions", () => {
    const pairs = computeMatches(listings);
    expect(pairs.some((p) => p.listingId === 1 && p.matchedListingId === 2)).toBe(true);
    expect(pairs.some((p) => p.listingId === 2 && p.matchedListingId === 1)).toBe(true);
  });

  it("does not match unrelated products", () => {
    const pairs = computeMatches(listings);
    expect(pairs.some((p) => p.listingId === 3)).toBe(false);
  });

  it("never matches within the same distributor", () => {
    const pairs = computeMatches(listings);
    expect(pairs.some((p) => p.listingId === 1 && p.matchedListingId === 4)).toBe(false);
  });
});
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npx vitest run test/matching.test.ts`
Expected: FAIL（模組不存在）

- [ ] **Step 3: 實作 `lib/matching.ts`**

```ts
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

const ADULT_KEYWORDS = [
  "色色", "r18", "r-18", "18+", "成人", "矽膠", "可脫", "脫衣",
  "裸", "夜襲", "性感私房",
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

export function isAdult(name: string): boolean {
  const normalized = normalizeName(name);
  return ADULT_KEYWORDS.some((kw) => normalized.includes(kw));
}

// Dice 係數：2×交集 / (|A|+|B|)
export function similarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  const shared = a.filter((t) => setB.has(t)).length;
  return (2 * shared) / (a.length + b.length);
}

const MIN_SHARED_TOKENS = 2;
const MIN_SCORE = 0.3;

export function computeMatches(listings: MatchInput[]): MatchPair[] {
  const tokenized = listings.map((l) => ({ ...l, tokens: extractTokens(l.name) }));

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

        const setB = new Set(b.tokens);
        const shared = a.tokens.filter((t) => setB.has(t)).length;
        if (shared < MIN_SHARED_TOKENS) continue;
        const score = (2 * shared) / (a.tokens.length + b.tokens.length);
        if (score < MIN_SCORE) continue;

        pairs.push({ listingId: a.id, matchedListingId: b.id, score });
        pairs.push({ listingId: b.id, matchedListingId: a.id, score });
      }
    }
  }

  return pairs;
}
```

- [ ] **Step 4: 跑測試確認通過**

Run: `npx vitest run test/matching.test.ts`
Expected: PASS。若 `computeMatches` 的門檻讓測試案例配不上（例如 1↔2 的 Dice 分數低於 0.3），調整測試中商品名以外的方式是錯的——應檢查斷詞結果再微調 `MIN_SCORE`（允許 0.25~0.4 區間），並在 commit message 說明選擇的值。

- [ ] **Step 5: Commit**

```bash
git add lib/matching.ts test/matching.test.ts
git commit -m "Add name-recognition core: tokenize, series dict, adult flag, cross-distributor matching

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 3: 資料庫欄位、`listing_matches` 表與讀寫函式

**Files:**
- Modify: `lib/db/schema.sql`
- Modify: `lib/db/client.ts`
- Test: `test/db/client.test.ts`（新）

**Interfaces:**
- Consumes: Task 2 的 `MatchPair`
- Produces（`lib/db/client.ts` 匯出，全部 async）:
  - `Listing` 介面新增 `series: string | null; isAdult: boolean;`（`StoredListing` 隨之繼承）
  - `getListingById(db: Client, id: number): Promise<StoredListing | null>`
  - `getMatchesForListing(db: Client, id: number): Promise<(StoredListing & { score: number })[]>`（依 score 降冪）
  - `updateListingEnrichment(db: Client, id: number, series: string | null, isAdult: boolean): Promise<void>`
  - `replaceAllMatches(db: Client, pairs: MatchPair[]): Promise<void>`（整表重建）

- [ ] **Step 1: 寫失敗測試 `test/db/client.test.ts`**

```ts
import { describe, it, expect, beforeEach } from "vitest";
import type { Client } from "@libsql/client";
import {
  createDb,
  upsertListing,
  getAllListings,
  getListingById,
  getMatchesForListing,
  updateListingEnrichment,
  replaceAllMatches,
  type Listing,
} from "../../lib/db/client";

function makeListing(overrides: Partial<Listing> = {}): Listing {
  return {
    distributor: "kytoyscollection",
    name: "測試商品",
    price: 1000,
    currency: "TWD",
    stockStatus: "in_stock",
    sourceUrl: `https://example.com/${Math.random()}`,
    imageUrl: null,
    scrapedAt: "2026-10-08T00:00:00.000Z",
    series: null,
    isAdult: false,
    ...overrides,
  };
}

describe("db client", () => {
  let db: Client;

  beforeEach(async () => {
    db = await createDb(":memory:");
  });

  it("round-trips series and isAdult through upsert and getAllListings", async () => {
    await upsertListing(db, makeListing({ series: "海賊王", isAdult: true }));
    const [row] = await getAllListings(db);
    expect(row.series).toBe("海賊王");
    expect(row.isAdult).toBe(true);
  });

  it("getListingById returns the listing or null", async () => {
    await upsertListing(db, makeListing());
    const [row] = await getAllListings(db);
    expect((await getListingById(db, row.id))?.name).toBe("測試商品");
    expect(await getListingById(db, 99999)).toBeNull();
  });

  it("updateListingEnrichment writes series and is_adult", async () => {
    await upsertListing(db, makeListing());
    const [row] = await getAllListings(db);
    await updateListingEnrichment(db, row.id, "寶可夢", true);
    const updated = await getListingById(db, row.id);
    expect(updated?.series).toBe("寶可夢");
    expect(updated?.isAdult).toBe(true);
  });

  it("replaceAllMatches rebuilds the table and getMatchesForListing joins listings", async () => {
    await upsertListing(db, makeListing({ name: "A 商品" }));
    await upsertListing(db, makeListing({ distributor: "toyer", name: "B 商品" }));
    const [a, b] = (await getAllListings(db)).sort((x, y) => x.id - y.id);

    await replaceAllMatches(db, [
      { listingId: a.id, matchedListingId: b.id, score: 0.8 },
      { listingId: b.id, matchedListingId: a.id, score: 0.8 },
    ]);
    const matches = await getMatchesForListing(db, a.id);
    expect(matches).toHaveLength(1);
    expect(matches[0].name).toBe("B 商品");
    expect(matches[0].score).toBe(0.8);

    // 重建後舊資料消失
    await replaceAllMatches(db, []);
    expect(await getMatchesForListing(db, a.id)).toHaveLength(0);
  });
});
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npx vitest run test/db/client.test.ts`
Expected: FAIL（新函式不存在／欄位缺失）

- [ ] **Step 3: 更新 `lib/db/schema.sql`**

```sql
CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  distributor TEXT NOT NULL,
  name TEXT NOT NULL,
  price REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'TWD',
  stock_status TEXT NOT NULL,
  source_url TEXT NOT NULL,
  image_url TEXT,
  scraped_at TEXT NOT NULL,
  series TEXT,
  is_adult INTEGER NOT NULL DEFAULT 0,
  UNIQUE(distributor, source_url)
);

CREATE TABLE IF NOT EXISTS listing_matches (
  listing_id INTEGER NOT NULL,
  matched_listing_id INTEGER NOT NULL,
  score REAL NOT NULL,
  PRIMARY KEY (listing_id, matched_listing_id)
);

CREATE INDEX IF NOT EXISTS idx_listing_matches_listing
  ON listing_matches (listing_id);
```

- [ ] **Step 4: 更新 `lib/db/client.ts`**

關鍵點（完整修改）：

1. schema 現在是多個語句，`createDb` 中 `await client.execute(schema)` 改為 `await client.executeMultiple(schema)`，之後呼叫 `await migrate(client)`。
2. 線上 Turso 的舊 `listings` 表沒有新欄位，`CREATE TABLE IF NOT EXISTS` 不會補，必須遷移：

```ts
// 既有資料庫補欄位（SQLite 沒有 ADD COLUMN IF NOT EXISTS）
async function migrate(client: Client): Promise<void> {
  const info = await client.execute("PRAGMA table_info(listings)");
  const columns = new Set(info.rows.map((row) => String(row.name)));
  if (!columns.has("series")) {
    await client.execute("ALTER TABLE listings ADD COLUMN series TEXT");
  }
  if (!columns.has("is_adult")) {
    await client.execute(
      "ALTER TABLE listings ADD COLUMN is_adult INTEGER NOT NULL DEFAULT 0",
    );
  }
}
```

3. `Listing` 介面加 `series: string | null;` 與 `isAdult: boolean;`。
4. `upsertListing` 的 INSERT 欄位與 UPDATE SET 各加 `series = excluded.series`、`is_adult = excluded.is_adult`，args 加 `series: listing.series`、`isAdult: listing.isAdult ? 1 : 0`。
5. 抽一個共用的 row 轉換函式並讓 `getAllListings` 使用：

```ts
function rowToListing(row: Record<string, unknown>): StoredListing {
  return {
    id: Number(row.id),
    distributor: String(row.distributor),
    name: String(row.name),
    price: Number(row.price),
    currency: String(row.currency),
    stockStatus: row.stockStatus as StockStatus,
    sourceUrl: String(row.sourceUrl),
    imageUrl: row.imageUrl === null ? null : String(row.imageUrl),
    scrapedAt: String(row.scrapedAt),
    series: row.series === null ? null : String(row.series),
    isAdult: Number(row.isAdult) === 1,
  };
}

const LISTING_COLUMNS = `id, distributor, name, price, currency,
  stock_status AS stockStatus, source_url AS sourceUrl, image_url AS imageUrl,
  scraped_at AS scrapedAt, series, is_adult AS isAdult`;
```

6. 新函式：

```ts
export async function getListingById(
  database: Client,
  id: number,
): Promise<StoredListing | null> {
  const result = await database.execute({
    sql: `SELECT ${LISTING_COLUMNS} FROM listings WHERE id = :id`,
    args: { id },
  });
  const row = result.rows[0];
  return row ? rowToListing(row as unknown as Record<string, unknown>) : null;
}

export async function getMatchesForListing(
  database: Client,
  id: number,
): Promise<(StoredListing & { score: number })[]> {
  const result = await database.execute({
    sql: `SELECT ${LISTING_COLUMNS.replace("id,", "listings.id,")}, m.score AS score
          FROM listing_matches m
          JOIN listings ON listings.id = m.matched_listing_id
          WHERE m.listing_id = :id
          ORDER BY m.score DESC`,
    args: { id },
  });
  return result.rows.map((row) => ({
    ...rowToListing(row as unknown as Record<string, unknown>),
    score: Number((row as unknown as Record<string, unknown>).score),
  }));
}

export async function updateListingEnrichment(
  database: Client,
  id: number,
  series: string | null,
  isAdult: boolean,
): Promise<void> {
  await database.execute({
    sql: "UPDATE listings SET series = :series, is_adult = :isAdult WHERE id = :id",
    args: { id, series, isAdult: isAdult ? 1 : 0 },
  });
}

export async function replaceAllMatches(
  database: Client,
  pairs: { listingId: number; matchedListingId: number; score: number }[],
): Promise<void> {
  const statements = [
    { sql: "DELETE FROM listing_matches", args: {} },
    ...pairs.map((p) => ({
      sql: `INSERT OR REPLACE INTO listing_matches (listing_id, matched_listing_id, score)
            VALUES (:listingId, :matchedListingId, :score)`,
      args: { listingId: p.listingId, matchedListingId: p.matchedListingId, score: p.score },
    })),
  ];
  await database.batch(statements, "write");
}
```

注意 `getMatchesForListing` 的 SELECT 用 `LISTING_COLUMNS.replace(...)` 是因為 join 之下 `id` 有歧義；若覺得脆弱可以直接在該函式內寫完整欄位列表（兩者擇一，不要留下壞掉的字串替換）。

- [ ] **Step 5: 跑測試確認通過**

Run: `npx vitest run test/db/client.test.ts`
Expected: PASS（`:memory:` URL 不經過 `file:` 分支，`createDb(":memory:")` 可直接用）

- [ ] **Step 6: 既有呼叫端修補**

`lib/scrape-runner.ts` 的 `upsertListing(db, {...})` 物件補上 `series: null, isAdult: false`（enrichment 在 Task 4 統一回填；upsert 的 UPDATE SET 會把舊值蓋成 null/0，沒關係——Task 4 在同一次 scrape 內馬上重算）。跑 `npm test` 與 `npx tsc --noEmit` 確認整個專案過關。

- [ ] **Step 7: Commit**

```bash
git add lib/db/schema.sql lib/db/client.ts lib/scrape-runner.ts test/db/client.test.ts
git commit -m "Add series/is_adult columns, listing_matches table, and db helpers with migration

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 4: 爬蟲結束後跑 enrichment＋配對

**Files:**
- Modify: `lib/scrape-runner.ts`
- Test: `test/scrape-enrichment.test.ts`（新）

**Interfaces:**
- Consumes: Task 2 全部函式、Task 3 的 `updateListingEnrichment`／`replaceAllMatches`／`getAllListings`
- Produces: `enrichAndMatch(db: Client): Promise<{ enriched: number; matchPairs: number }>`（從 `lib/scrape-runner.ts` 匯出）；`ScrapeSummary` 新增選填欄位 `enrichment?: { enriched: number; matchPairs: number } | { error: string }`

- [ ] **Step 1: 寫失敗測試 `test/scrape-enrichment.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { createDb, upsertListing, getAllListings, getMatchesForListing, type Listing } from "../lib/db/client";
import { enrichAndMatch } from "../lib/scrape-runner";

function listing(distributor: string, name: string): Listing {
  return {
    distributor,
    name,
    price: 1000,
    currency: "TWD",
    stockStatus: "in_stock",
    sourceUrl: `https://example.com/${distributor}/${encodeURIComponent(name)}`,
    imageUrl: null,
    scrapedAt: "2026-10-08T00:00:00.000Z",
    series: null,
    isAdult: false,
  };
}

describe("enrichAndMatch", () => {
  it("fills series/is_adult and rebuilds matches", async () => {
    const db = await createDb(":memory:");
    await upsertListing(db, listing("kytoyscollection", "【海外現貨】抽象 002 卡卡西阿尼 火影忍者 間諜家家酒"));
    await upsertListing(db, listing("toyer", "【預購】抽象 002 卡卡西阿尼 火影忍者"));
    await upsertListing(db, listing("toystation", "【可動預購】可色色 ROSEIDOL ROSE005"));

    const result = await enrichAndMatch(db);
    expect(result.enriched).toBe(3);
    expect(result.matchPairs).toBeGreaterThanOrEqual(2);

    const rows = await getAllListings(db);
    const kakashi = rows.find((r) => r.distributor === "kytoyscollection")!;
    const adult = rows.find((r) => r.distributor === "toystation")!;
    expect(kakashi.series).toBe("火影忍者");
    expect(adult.isAdult).toBe(true);

    const matches = await getMatchesForListing(db, kakashi.id);
    expect(matches.some((m) => m.distributor === "toyer")).toBe(true);
  });
});
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npx vitest run test/scrape-enrichment.test.ts`
Expected: FAIL（`enrichAndMatch` 不存在）

- [ ] **Step 3: 實作**

`lib/scrape-runner.ts` 新增（import `type Client`、`getAllListings`、`updateListingEnrichment`、`replaceAllMatches` 自 `./db/client`，以及 `detectSeries`、`isAdult`、`computeMatches` 自 `./matching`）：

```ts
export async function enrichAndMatch(
  db: Client,
): Promise<{ enriched: number; matchPairs: number }> {
  const listings = await getAllListings(db);

  for (const l of listings) {
    await updateListingEnrichment(db, l.id, detectSeries(l.name), isAdult(l.name));
  }

  const pairs = computeMatches(
    listings.map((l) => ({ id: l.id, distributor: l.distributor, name: l.name })),
  );
  await replaceAllMatches(db, pairs);

  return { enriched: listings.length, matchPairs: pairs.length };
}
```

`runScrape` 結尾（`return` 前）加上，並把 `ScrapeSummary` 介面補上 `enrichment?: { enriched: number; matchPairs: number } | { error: string };`：

```ts
  let enrichment: ScrapeSummary["enrichment"];
  try {
    // 配對失敗不影響抓資料：listings 已寫入，matches 沿用上一次的結果
    enrichment = await enrichAndMatch(db);
  } catch (err) {
    enrichment = { error: err instanceof Error ? err.message : String(err) };
  }

  return { totalFound, success, failed, items, enrichment };
```

- [ ] **Step 4: 跑測試確認通過**

Run: `npx vitest run test/scrape-enrichment.test.ts` 之後 `npm test`
Expected: 全部 PASS

- [ ] **Step 5: Commit**

```bash
git add lib/scrape-runner.ts test/scrape-enrichment.test.ts
git commit -m "Run series/adult enrichment and match rebuild after each scrape

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 5: 商品詳細頁 `/item/[id]`

**Files:**
- Create: `app/item/[id]/page.tsx`
- Modify: `lib/distributors.ts`（無需改動，僅引用）

**Interfaces:**
- Consumes: `getListingById`、`getMatchesForListing`、`distributorLabel`、`DISTRIBUTOR_STYLES`／`STOCK_LABELS`／`STOCK_STYLES`（樣式常數直接複製到本檔，首頁的會在 Task 6 搬進 client component，兩邊各自持有）

**驗證方式：** 此頁為 UI，無單元測試；以 `npm run build` ＋ Task 8 的實機驗證把關。

- [ ] **Step 1: 實作 `app/item/[id]/page.tsx`**

```tsx
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getDb,
  getListingById,
  getMatchesForListing,
  type StockStatus,
  type StoredListing,
} from "@/lib/db/client";
import { distributorLabel } from "@/lib/distributors";

export const dynamic = "force-dynamic";

const STOCK_LABELS: Record<StockStatus, string> = {
  in_stock: "現貨",
  sold_out: "售完",
  preorder: "預購",
};

const STOCK_STYLES: Record<StockStatus, string> = {
  in_stock: "border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
  sold_out: "border-slate-500/40 bg-slate-500/10 text-slate-400",
  preorder: "border-amber-400/40 bg-amber-400/10 text-amber-300",
};

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" });
}

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function ItemPage({ params }: PageProps) {
  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) notFound();

  const db = await getDb();
  const listing = await getListingById(db, numericId);
  if (!listing) notFound();

  const matches = await getMatchesForListing(db, numericId);
  const lowestPrice = Math.min(listing.price, ...matches.map((m) => m.price));

  return (
    <main className="mx-auto max-w-5xl px-5 py-10">
      <Link href="/" className="font-mono text-xs text-sky-400/80 hover:text-sky-300">
        ← 返回列表
      </Link>

      <section className="glass mt-4 grid gap-6 rounded-2xl p-6 sm:grid-cols-2">
        <div className="relative aspect-square overflow-hidden rounded-xl bg-slate-900/60">
          {listing.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={listing.imageUrl} alt={listing.name} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center font-mono text-xs text-slate-600">
              NO IMAGE
            </div>
          )}
        </div>

        <div className="flex flex-col">
          <div className="flex flex-wrap gap-2">
            <span className="rounded-full border border-sky-400/40 bg-sky-400/10 px-2.5 py-0.5 text-[11px] text-sky-300">
              {distributorLabel(listing.distributor)}
            </span>
            <span className={`rounded-full border px-2.5 py-0.5 text-[11px] ${STOCK_STYLES[listing.stockStatus]}`}>
              {STOCK_LABELS[listing.stockStatus]}
            </span>
            {listing.series && (
              <span className="rounded-full border border-violet-400/40 bg-violet-400/10 px-2.5 py-0.5 text-[11px] text-violet-300">
                {listing.series}
              </span>
            )}
          </div>

          <h1 className="mt-3 text-xl font-semibold leading-snug text-slate-100">{listing.name}</h1>

          <p className="mt-4 font-mono text-3xl font-bold">
            <span className="text-sm text-slate-500">NT$ </span>
            <span className="neon-text">{listing.price.toLocaleString()}</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-600">更新於 {formatTime(listing.scrapedAt)}</p>

          <a
            href={listing.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="glass glass-hover mt-6 inline-block rounded-xl border-sky-400/40 px-6 py-3 text-center text-sm font-medium text-sky-200"
          >
            前往 {distributorLabel(listing.distributor)} 購買 ↗
          </a>
        </div>
      </section>

      <section className="mt-10">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-500">
          其他代理商的可能同款
        </h2>
        <div className="scan-divider mt-2 mb-5" />

        {matches.length === 0 ? (
          <p className="text-sm text-slate-500">其他代理商暫無同款（配對為自動猜測，可能有遺漏）。</p>
        ) : (
          <ul className="space-y-3">
            {matches.map((m: StoredListing & { score: number }) => (
              <li key={m.id}>
                <Link
                  href={`/item/${m.id}`}
                  className="glass glass-hover flex items-center gap-4 rounded-xl p-3"
                >
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-slate-900/60">
                    {m.imageUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.imageUrl} alt={m.name} className="h-full w-full object-cover" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-slate-200">{m.name}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-sky-300">{distributorLabel(m.distributor)}</span>
                      <span className={`rounded-full border px-2 py-0.5 ${STOCK_STYLES[m.stockStatus]}`}>
                        {STOCK_LABELS[m.stockStatus]}
                      </span>
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-mono text-base font-semibold text-slate-100">
                      NT$ {m.price.toLocaleString()}
                    </p>
                    {m.price === lowestPrice && m.price < listing.price && (
                      <p className="font-mono text-[11px] text-emerald-300">最低價</p>
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-[11px] leading-relaxed text-slate-600">
          「可能同款」由程式比對商品名稱自動產生，僅供參考，下單前請以代理商頁面為準。
        </p>
      </section>
    </main>
  );
}
```

- [ ] **Step 2: 建置驗證**

Run: `npm run build`
Expected: 成功，路由表出現 `ƒ /item/[id]`

- [ ] **Step 3: Commit**

```bash
git add app/item
git commit -m "Add /item/[id] detail page with cross-distributor price comparison

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 6: 首頁改版 — client 端篩選、作品標籤、卡片連詳細頁、排除成人

**Files:**
- Create: `app/listings-browser.tsx`（client component，含卡片／篩選列／搜尋）
- Modify: `app/page.tsx`（變薄：撈資料＋統計＋頁尾）

**Interfaces:**
- Consumes: `StoredListing`（已含 `series`、`isAdult`）
- Produces: `<ListingsBrowser listings={StoredListing[]} />`（default export；Task 7 重用）

- [ ] **Step 1: 實作 `app/listings-browser.tsx`**

```tsx
"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { StockStatus, StoredListing } from "@/lib/db/client";
import { distributorLabel } from "@/lib/distributors";

const STOCK_LABELS: Record<StockStatus, string> = {
  in_stock: "現貨",
  sold_out: "售完",
  preorder: "預購",
};

const STOCK_STYLES: Record<StockStatus, string> = {
  in_stock: "border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
  sold_out: "border-slate-500/40 bg-slate-500/10 text-slate-400",
  preorder: "border-amber-400/40 bg-amber-400/10 text-amber-300",
};

const DISTRIBUTOR_STYLES: Record<string, string> = {
  kytoyscollection: "border-sky-400/40 bg-sky-400/10 text-sky-300",
  toyer: "border-violet-400/40 bg-violet-400/10 text-violet-300",
  toystation: "border-fuchsia-400/40 bg-fuchsia-400/10 text-fuchsia-300",
};

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-xs transition ${
        active
          ? "border-sky-400/60 bg-sky-400/15 text-sky-200"
          : "border-slate-600/50 text-slate-400 hover:border-sky-400/40"
      }`}
    >
      {children}
    </button>
  );
}

export default function ListingsBrowser({ listings }: { listings: StoredListing[] }) {
  const [q, setQ] = useState("");
  const [distributor, setDistributor] = useState("");
  const [stock, setStock] = useState<StockStatus | "">("");
  const [series, setSeries] = useState("");

  const distributors = useMemo(
    () => [...new Set(listings.map((l) => l.distributor))].sort(),
    [listings],
  );
  const seriesList = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of listings) {
      if (l.series) counts.set(l.series, (counts.get(l.series) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [listings]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return listings.filter((l) => {
      if (needle && !l.name.toLowerCase().includes(needle)) return false;
      if (distributor && l.distributor !== distributor) return false;
      if (stock && l.stockStatus !== stock) return false;
      if (series && l.series !== series) return false;
      return true;
    });
  }, [listings, q, distributor, stock, series]);

  return (
    <>
      <section className="mb-8 space-y-4">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜尋商品名稱、角色、作品…（即時篩選）"
          className="glass w-full rounded-xl px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-sky-400/60"
        />

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] uppercase tracking-widest text-slate-500">代理商</span>
          <Chip active={!distributor} onClick={() => setDistributor("")}>全部</Chip>
          {distributors.map((id) => (
            <Chip key={id} active={distributor === id} onClick={() => setDistributor(id)}>
              {distributorLabel(id)}
            </Chip>
          ))}

          <span className="ml-3 font-mono text-[11px] uppercase tracking-widest text-slate-500">狀態</span>
          <Chip active={!stock} onClick={() => setStock("")}>全部</Chip>
          {(Object.keys(STOCK_LABELS) as StockStatus[]).map((status) => (
            <Chip key={status} active={stock === status} onClick={() => setStock(status)}>
              {STOCK_LABELS[status]}
            </Chip>
          ))}
        </div>

        {seriesList.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] uppercase tracking-widest text-slate-500">作品</span>
            <Chip active={!series} onClick={() => setSeries("")}>全部</Chip>
            {seriesList.map((name) => (
              <Chip key={name} active={series === name} onClick={() => setSeries(name)}>
                {name}
              </Chip>
            ))}
          </div>
        )}
      </section>

      {filtered.length === 0 ? (
        <div className="glass rounded-2xl p-10 text-center text-slate-400">
          <p className="font-mono text-sm">NO MATCH</p>
          <p className="mt-2 text-sm">沒有符合條件的商品，試試其他關鍵字或清除篩選。</p>
        </div>
      ) : (
        <>
          <p className="mb-4 font-mono text-xs text-slate-500">
            {filtered.length} / {listings.length} 筆
          </p>
          <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.map((listing) => (
              <li key={listing.id} className="glass glass-hover group overflow-hidden rounded-2xl">
                <Link href={`/item/${listing.id}`} className="block">
                  <div className="relative aspect-square overflow-hidden bg-slate-900/60">
                    {listing.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={listing.imageUrl}
                        alt={listing.name}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center font-mono text-xs text-slate-600">
                        NO IMAGE
                      </div>
                    )}
                    <span
                      className={`absolute left-3 top-3 rounded-full border px-2.5 py-0.5 text-[11px] backdrop-blur ${STOCK_STYLES[listing.stockStatus]}`}
                    >
                      {STOCK_LABELS[listing.stockStatus]}
                    </span>
                  </div>

                  <div className="p-4">
                    <div className="flex flex-wrap gap-1.5">
                      <span
                        className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] ${
                          DISTRIBUTOR_STYLES[listing.distributor] ??
                          "border-slate-500/40 bg-slate-500/10 text-slate-300"
                        }`}
                      >
                        {distributorLabel(listing.distributor)}
                      </span>
                      {listing.series && (
                        <span className="inline-block rounded-full border border-violet-400/30 bg-violet-400/5 px-2.5 py-0.5 text-[11px] text-violet-300/80">
                          {listing.series}
                        </span>
                      )}
                    </div>
                    <h2 className="mt-2 line-clamp-2 min-h-[2.6em] text-sm leading-snug text-slate-200">
                      {listing.name}
                    </h2>
                    <p className="mt-2 font-mono text-lg font-semibold">
                      <span className="text-xs text-slate-500">NT$ </span>
                      <span className="neon-text">{listing.price.toLocaleString()}</span>
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-slate-600">
                      {new Date(listing.scrapedAt).toLocaleString("zh-TW", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
```

- [ ] **Step 2: 改寫 `app/page.tsx`**

整檔取代為（保留 header／stats／footer 的現有視覺，移除 searchParams、表單與卡片區塊）：

```tsx
import Link from "next/link";
import { getDb, getAllListings } from "@/lib/db/client";
import { DISTRIBUTOR_INFO, distributorLabel } from "@/lib/distributors";
import ListingsBrowser from "./listings-browser";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const db = await getDb();
  const all = await getAllListings(db);
  const visible = all.filter((l) => !l.isAdult);

  const distributors = [...new Set(visible.map((l) => l.distributor))].sort();
  const inStockCount = visible.filter((l) => l.stockStatus === "in_stock").length;
  const lastUpdated = visible.length
    ? new Date(
        Math.max(...visible.map((l) => new Date(l.scrapedAt).getTime())),
      ).toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" })
    : "—";

  return (
    <main className="mx-auto max-w-7xl px-5 py-10">
      <header className="mb-8">
        <div className="flex items-baseline gap-3">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            <span className="neon-text">GK PRICE RADAR</span>
          </h1>
          <span className="font-mono text-xs tracking-[0.3em] text-sky-400/70">v0.3</span>
        </div>
        <p className="mt-2 text-sm text-slate-400">
          GK 代理商比價雷達 — 一站掃描多家代理商的價格與庫存
        </p>
        <div className="scan-divider mt-6" />
      </header>

      <section className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "追蹤商品", value: String(visible.length) },
          { label: "代理商", value: String(distributors.length) },
          { label: "現貨中", value: String(inStockCount) },
          { label: "最後掃描", value: lastUpdated },
        ].map((stat) => (
          <div key={stat.label} className="glass rounded-xl px-4 py-3">
            <p className="font-mono text-[11px] uppercase tracking-widest text-sky-400/70">
              {stat.label}
            </p>
            <p className="mt-1 truncate font-mono text-xl font-semibold text-slate-100">
              {stat.value}
            </p>
          </div>
        ))}
      </section>

      {visible.length === 0 ? (
        <div className="glass rounded-2xl p-10 text-center text-slate-400">
          <p className="font-mono text-sm">NO DATA</p>
          <p className="mt-2 text-sm">
            目前沒有資料，請先訪問 <code className="text-sky-300">/api/scrape</code> 觸發抓取。
          </p>
        </div>
      ) : (
        <ListingsBrowser listings={visible} />
      )}

      <footer className="mt-12">
        <div className="scan-divider mb-5" />
        <p className="text-xs leading-relaxed text-slate-500">
          目前涵蓋 {distributors.map((id) => distributorLabel(id)).join("、")}{" "}
          {Object.keys(DISTRIBUTOR_INFO).length} 家代理商，未涵蓋全部市場，價格與庫存以代理商官網為準。
          本站僅為比價工具，非銷售方。
        </p>
        <p className="mt-2 text-xs">
          <Link href="/adult" className="text-slate-600 underline hover:text-slate-400">
            成人專區（18+）
          </Link>
        </p>
      </footer>
    </main>
  );
}
```

- [ ] **Step 3: 建置驗證**

Run: `npm run build && npm test`
Expected: 全過。`/adult` 尚未存在也能 build（Link 只是連結）；若 lint 擋未知路由則先跑 Task 7 再回來 build。

- [ ] **Step 4: Commit**

```bash
git add app/page.tsx app/listings-browser.tsx
git commit -m "Move homepage filtering client-side, add series chips, link cards to detail page, hide adult items

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 7: 成人專區 `/adult`

**Files:**
- Create: `app/adult/page.tsx`（server：撈 isAdult 商品）
- Create: `app/adult/adult-gate.tsx`（client：18 歲確認閘門）

**Interfaces:**
- Consumes: `ListingsBrowser`（Task 6）、`getAllListings`
- Produces: 無（終端頁面）

- [ ] **Step 1: 實作 `app/adult/adult-gate.tsx`**

```tsx
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const STORAGE_KEY = "gk-adult-confirmed";

export default function AdultGate({ children }: { children: React.ReactNode }) {
  // null = 尚未讀取 localStorage（避免 SSR/CSR 不一致閃爍）
  const [confirmed, setConfirmed] = useState<boolean | null>(null);

  useEffect(() => {
    try {
      setConfirmed(localStorage.getItem(STORAGE_KEY) === "1");
    } catch {
      setConfirmed(false);
    }
  }, []);

  if (confirmed === null) return null;

  if (!confirmed) {
    return (
      <div className="mx-auto mt-24 max-w-md px-5">
        <div className="glass rounded-2xl p-8 text-center">
          <p className="font-mono text-sm tracking-widest text-amber-300">18+ ONLY</p>
          <h1 className="mt-3 text-lg font-semibold text-slate-100">成人專區</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            本區商品含成人內容，僅限年滿 18 歲者瀏覽。
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.setItem(STORAGE_KEY, "1");
                } catch {
                  // 無痕模式存不了就只放行這一次
                }
                setConfirmed(true);
              }}
              className="glass glass-hover rounded-xl border-amber-400/40 px-5 py-2.5 text-sm font-medium text-amber-200"
            >
              我已滿 18 歲
            </button>
            <Link
              href="/"
              className="glass glass-hover rounded-xl px-5 py-2.5 text-sm text-slate-300"
            >
              離開
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
```

- [ ] **Step 2: 實作 `app/adult/page.tsx`**

```tsx
import Link from "next/link";
import { getDb, getAllListings } from "@/lib/db/client";
import ListingsBrowser from "../listings-browser";
import AdultGate from "./adult-gate";

export const dynamic = "force-dynamic";

export const metadata = { title: "成人專區（18+）｜GK PRICE RADAR" };

export default async function AdultPage() {
  const db = await getDb();
  const adultListings = (await getAllListings(db)).filter((l) => l.isAdult);

  return (
    <AdultGate>
      <main className="mx-auto max-w-7xl px-5 py-10">
        <header className="mb-8">
          <Link href="/" className="font-mono text-xs text-sky-400/80 hover:text-sky-300">
            ← 返回首頁
          </Link>
          <div className="mt-3 flex items-baseline gap-3">
            <h1 className="text-2xl font-bold tracking-tight">
              <span className="neon-text">成人專區</span>
            </h1>
            <span className="font-mono text-xs tracking-[0.3em] text-amber-400/70">18+</span>
          </div>
          <p className="mt-2 text-sm text-slate-400">
            此區商品由程式自動標記，可能有遺漏或誤標。
          </p>
          <div className="scan-divider mt-6" />
        </header>

        {adultListings.length === 0 ? (
          <div className="glass rounded-2xl p-10 text-center text-slate-400">
            <p className="font-mono text-sm">EMPTY</p>
            <p className="mt-2 text-sm">目前沒有被標記為成人向的商品。</p>
          </div>
        ) : (
          <ListingsBrowser listings={adultListings} />
        )}
      </main>
    </AdultGate>
  );
}
```

- [ ] **Step 3: 建置驗證**

Run: `npm run build && npm test && npm run lint`
Expected: 全過，路由表出現 `ƒ /adult`

- [ ] **Step 4: Commit**

```bash
git add app/adult
git commit -m "Add 18+ gated adult zone at /adult

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 8: 本機整體驗證 → 合併部署 → 線上驗證

**Files:** 無新檔案

- [ ] **Step 1: 本機端到端驗證**

```bash
npm test && npm run lint && npm run build
```

再用本機 dev server＋本機 SQLite 快驗（`.env.local` 的 Turso 變數會讓本機直連線上 DB——直接驗線上資料亦可，但不得在本機觸發 /api/scrape 寫壞線上資料；只讀頁面）：啟動 `npm run dev`，瀏覽 `/`（卡片連到 `/item/N`、篩選即時）、任一 `/item/N`、`/adult`（閘門出現）。

- [ ] **Step 2: 合併回 main 並推送**

```bash
git checkout main && git pull --ff-only
git merge --no-ff feature/product-detail-matching -m "Merge feature/product-detail-matching: detail page, matching, series tags, adult zone

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
git push origin main
```

- [ ] **Step 3: 等待 Render 部署完成後觸發抓取**

輪詢首頁 HTML 出現 `v0.3` 字樣即為新版上線，然後（帳密取自 `.env.local`）：

```bash
curl -s -u "$AUTH_USER:$AUTH_PASSWORD" "https://gk-price-compare.onrender.com/api/scrape?limit=30"
```

Expected: 回應 JSON 含 `"enrichment":{"enriched":N,"matchPairs":M}`，且 toyer 商品的 `stockStatus` 多為 `preorder` 而非 `sold_out`。

- [ ] **Step 4: 線上驗證**

- `/`：預購篩選看得到 toyer 商品；作品標籤列出現；成人商品（如「可色色 ROSEIDOL」）不在首頁
- `/item/<id>`：開啟任一商品，有「可能同款」或「暫無同款」區塊
- `/adult`：閘門正常，確認後看得到被標記商品

- [ ] **Step 5: 回報 Terry**

以白話總結：修了什麼、新增什麼、請他驗收哪三個頁面。
