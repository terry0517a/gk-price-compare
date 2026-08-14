# GK 比價網站 — 快速啟動 MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立一個可以立即動起來的最小可行版本：抓取一家代理商（kytoyscollection）的商品資料、存進 SQLite，並用一個網頁把結果列出來。

**Architecture:** Next.js (App Router, TypeScript) 單一專案，scraper 用 `fetch` + `cheerio` 解析 HTML，資料存進本機 SQLite（`better-sqlite3`），首頁是讀取 SQLite 的 Server Component。

**Tech Stack:** Next.js 15 (App Router) + TypeScript, better-sqlite3, cheerio, vitest, tsx

---

## Scope 與後續規劃

完整設計請見 `docs/superpowers/specs/2026-08-13-gk-price-aggregator-design.md`。這份 MVP 計畫**只實作其中一小塊垂直切片**，目的是讓你今天就能看到真的資料被抓下來、存起來、顯示在網頁上。以下功能**刻意先不做**，會在後續的計畫裡處理：

- 其他 4 家可抓取的代理商（SCC、玩具給庫、GK叔叔、玩驛）— SCC 與 GK叔叔的商品資料是前端 JS 動態渲染的，需要無頭瀏覽器（Playwright），架構上與這次的靜態 HTML 解析不同，值得獨立一個計畫處理
- 跨代理商商品配對邏輯（工作室名稱 + 圖片指紋 + AI視覺判斷）— 目前只有一家代理商，沒有配對的必要，等第二家代理商上線後再做
- Product / Variant 資料模型 — 這次先用單一 `listings` 表存原始抓取結果，等配對邏輯確定後再拆成 Product/Variant/Listing 三層
- 系列彙整頁、搜尋頁、後台審核頁 — 只做最基本的瀏覽首頁
- 排程自動抓取 — 這次先手動執行抓取指令

## 選定的代理商：kytoyscollection.easy.co

已用 `curl` 實際驗證過這家網站的 HTML 結構：

- 分類頁（例如「現貨專區」）的原始 HTML 裡就有商品連結，不需要瀏覽器渲染：
  `https://kytoyscollection.easy.co/collections/%E7%8F%BE%E8%B2%A8%E5%B0%88%E5%8D%80`
- 商品頁的原始 HTML 裡有一段 `EasyStore.OptionSelectorsNew.create('productSelect', 'radio', { product: {...JSON...}, onVariantSelected: ... })`，這個 JSON 裡就包含商品名稱、價格、庫存狀態（`available`）、圖片網址，可以直接解析，不需要瀏覽器渲染

（SCC、GK叔叔等站台商品資料是前端 JS 動態載入，不適合這次的作法，留給後續計畫用 Playwright 處理。）

## 檔案結構

```
gk-price-compare/            ← 專案根目錄（就是目前這個資料夾）
├── lib/
│   ├── db/
│   │   ├── schema.sql        ← SQLite schema
│   │   └── client.ts         ← DB 連線與 CRUD 函式
│   └── scrapers/
│       └── kytoyscollection.ts   ← 這家代理商的解析邏輯
├── scripts/
│   └── scrape.ts              ← 手動執行的抓取腳本
├── app/
│   ├── layout.tsx
│   └── page.tsx                ← 首頁，列出所有抓到的商品
├── test/
│   ├── fixtures/
│   │   ├── kytoyscollection-collection.html
│   │   └── kytoyscollection-product.html
│   ├── db/
│   │   └── client.test.ts
│   └── scrapers/
│       └── kytoyscollection.test.ts
├── data/                       ← SQLite db 檔案存放處（.gitignore）
└── docs/                       ← 已存在，設計文件
```

---

### Task 1: 專案初始化

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.mjs`, `app/layout.tsx`, `app/page.tsx`, `.gitignore`（由 create-next-app 產生）
- Modify: `.gitignore`（加一行）

- [ ] **Step 1: 用 create-next-app 建立專案**

在專案根目錄（`/Users/terry/Desktop/GK new`，目前只有 `docs/` 和 `.git/`）執行：

```bash
npx create-next-app@latest . --typescript --tailwind --eslint --app --no-src-dir --import-alias "@/*" --use-npm
```

過程中若詢問是否要在非空資料夾建立專案，選擇繼續（`docs/` 和 `.git/` 不會造成衝突）。

- [ ] **Step 2: 安裝額外套件**

```bash
npm install better-sqlite3 cheerio
npm install --save-dev @types/better-sqlite3 vitest tsx
```

- [ ] **Step 3: 設定 vitest**

建立 `vitest.config.ts`：

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
  },
});
```

在 `package.json` 的 `scripts` 區塊加入：

```json
"test": "vitest run",
"scrape": "tsx scripts/scrape.ts"
```

- [ ] **Step 4: 更新 .gitignore**

在 `.gitignore` 最後加一行：

```
data/
```

- [ ] **Step 5: 確認專案可以啟動**

```bash
npm run dev
```

瀏覽 http://localhost:3000，確認看到 Next.js 預設首頁後，按 Ctrl+C 停掉。

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "Scaffold Next.js project with TypeScript, Tailwind, and test tooling"
```

---

### Task 2: SQLite 資料層

**Files:**
- Create: `lib/db/schema.sql`
- Create: `lib/db/client.ts`
- Test: `test/db/client.test.ts`

- [ ] **Step 1: 寫 schema**

建立 `lib/db/schema.sql`：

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
  UNIQUE(distributor, source_url)
);
```

- [ ] **Step 2: 寫 client.ts**

建立 `lib/db/client.ts`：

```ts
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const DB_PATH = path.join(process.cwd(), "data", "gk.db");

export type StockStatus = "in_stock" | "sold_out" | "preorder";

export interface Listing {
  distributor: string;
  name: string;
  price: number;
  currency: string;
  stockStatus: StockStatus;
  sourceUrl: string;
  imageUrl: string | null;
  scrapedAt: string;
}

export interface StoredListing extends Listing {
  id: number;
}

export function createDb(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const database = new Database(dbPath);
  const schema = fs.readFileSync(
    path.join(process.cwd(), "lib", "db", "schema.sql"),
    "utf-8",
  );
  database.exec(schema);
  return database;
}

let defaultDb: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!defaultDb) {
    defaultDb = createDb(DB_PATH);
  }
  return defaultDb;
}

export function upsertListing(database: Database.Database, listing: Listing): void {
  database
    .prepare(
      `INSERT INTO listings (distributor, name, price, currency, stock_status, source_url, image_url, scraped_at)
       VALUES (@distributor, @name, @price, @currency, @stockStatus, @sourceUrl, @imageUrl, @scrapedAt)
       ON CONFLICT(distributor, source_url) DO UPDATE SET
         name = excluded.name,
         price = excluded.price,
         currency = excluded.currency,
         stock_status = excluded.stock_status,
         image_url = excluded.image_url,
         scraped_at = excluded.scraped_at`,
    )
    .run(listing);
}

export function getAllListings(database: Database.Database): StoredListing[] {
  const rows = database
    .prepare(
      `SELECT id, distributor, name, price, currency, stock_status AS stockStatus,
              source_url AS sourceUrl, image_url AS imageUrl, scraped_at AS scrapedAt
       FROM listings
       ORDER BY scraped_at DESC`,
    )
    .all();
  return rows as StoredListing[];
}
```

- [ ] **Step 3: 寫測試**

建立 `test/db/client.test.ts`：

```ts
import { describe, it, expect, beforeEach } from "vitest";
import type Database from "better-sqlite3";
import { createDb, upsertListing, getAllListings, type Listing } from "../../lib/db/client";

describe("db client", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = createDb(":memory:");
  });

  it("inserts and retrieves a listing", () => {
    const listing: Listing = {
      distributor: "kytoyscollection",
      name: "測試商品",
      price: 1000,
      currency: "TWD",
      stockStatus: "in_stock",
      sourceUrl: "https://example.com/products/test",
      imageUrl: "https://example.com/test.jpg",
      scrapedAt: "2026-08-14T00:00:00.000Z",
    };

    upsertListing(db, listing);
    const all = getAllListings(db);

    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject(listing);
  });

  it("updates an existing listing instead of duplicating it", () => {
    const base: Listing = {
      distributor: "kytoyscollection",
      name: "測試商品",
      price: 1000,
      currency: "TWD",
      stockStatus: "in_stock",
      sourceUrl: "https://example.com/products/test",
      imageUrl: null,
      scrapedAt: "2026-08-14T00:00:00.000Z",
    };

    upsertListing(db, base);
    upsertListing(db, { ...base, price: 1200, stockStatus: "sold_out" });

    const all = getAllListings(db);
    expect(all).toHaveLength(1);
    expect(all[0].price).toBe(1200);
    expect(all[0].stockStatus).toBe("sold_out");
  });
});
```

- [ ] **Step 4: 執行測試，確認通過**

Run: `npm test -- test/db/client.test.ts`
Expected: 2 個測試都 PASS

- [ ] **Step 5: Commit**

```bash
git add lib/db test/db
git commit -m "Add SQLite schema and DB client with tests"
```

---

### Task 3: Scraper — 從分類頁抓出商品連結

**Files:**
- Create: `lib/scrapers/kytoyscollection.ts`
- Create: `test/fixtures/kytoyscollection-collection.html`
- Test: `test/scrapers/kytoyscollection.test.ts`

- [ ] **Step 1: 抓取分類頁 HTML 作為測試 fixture**

```bash
mkdir -p test/fixtures
curl -s -A "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36" \
  "https://kytoyscollection.easy.co/collections/%E7%8F%BE%E8%B2%A8%E5%B0%88%E5%8D%80" \
  -o test/fixtures/kytoyscollection-collection.html
```

執行後確認檔案不是空的：`wc -l test/fixtures/kytoyscollection-collection.html`，應該有一萬多行。

- [ ] **Step 2: 寫失敗的測試**

建立 `test/scrapers/kytoyscollection.test.ts`：

```ts
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { extractProductUrls } from "../../lib/scrapers/kytoyscollection";

const collectionFixture = fs.readFileSync(
  path.join(__dirname, "..", "fixtures", "kytoyscollection-collection.html"),
  "utf-8",
);

describe("extractProductUrls", () => {
  it("extracts unique product page URLs from the collection page", () => {
    const urls = extractProductUrls(collectionFixture);

    expect(urls.length).toBeGreaterThan(0);
    expect(
      urls.every((u) => u.startsWith("https://kytoyscollection.easy.co/")),
    ).toBe(true);
    expect(urls.every((u) => u.includes("/products/"))).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
  });
});
```

- [ ] **Step 3: 執行測試，確認失敗**

Run: `npm test -- test/scrapers/kytoyscollection.test.ts`
Expected: FAIL，因為 `lib/scrapers/kytoyscollection.ts` 還不存在

- [ ] **Step 4: 實作 extractProductUrls**

建立 `lib/scrapers/kytoyscollection.ts`：

```ts
import * as cheerio from "cheerio";

const BASE_URL = "https://kytoyscollection.easy.co";

export function extractProductUrls(html: string): string[] {
  const $ = cheerio.load(html);
  const urls = new Set<string>();

  $('a[href*="/products/"]').each((_, el) => {
    const href = $(el).attr("href");
    if (href) {
      urls.add(new URL(href, BASE_URL).toString());
    }
  });

  return [...urls];
}
```

- [ ] **Step 5: 執行測試，確認通過**

Run: `npm test -- test/scrapers/kytoyscollection.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add lib/scrapers test/scrapers test/fixtures/kytoyscollection-collection.html
git commit -m "Add kytoyscollection scraper: extract product URLs from collection page"
```

---

### Task 4: Scraper — 解析商品頁

**Files:**
- Modify: `lib/scrapers/kytoyscollection.ts`
- Create: `test/fixtures/kytoyscollection-product.html`
- Modify: `test/scrapers/kytoyscollection.test.ts`

- [ ] **Step 1: 抓取商品頁 HTML 作為測試 fixture**

```bash
curl -s -A "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36" \
  "https://kytoyscollection.easy.co/collections/%E7%8F%BE%E8%B2%A8%E5%B0%88%E5%8D%80/products/-%E6%B5%B7%E5%A4%96%E7%8F%BE%E8%B2%A8-%E6%8A%BD%E8%B1%A1-%E4%BA%94%E6%A2%9D%E9%98%BF%E5%B0%BC%E4%BA%9E-%E9%96%93%E8%AB%9C%E5%AE%B6%E5%AE%B6%E9%85%92" \
  -o test/fixtures/kytoyscollection-product.html
```

確認檔案不是空的：`wc -l test/fixtures/kytoyscollection-product.html`（應該有近六千行）。

- [ ] **Step 2: 在測試檔加入失敗的測試**

在 `test/scrapers/kytoyscollection.test.ts` 補上（維持原本的 `extractProductUrls` 測試不動，新增 import 與新的 `describe` 區塊）：

```ts
import { extractProductUrls, parseProductPage } from "../../lib/scrapers/kytoyscollection";

const productFixture = fs.readFileSync(
  path.join(__dirname, "..", "fixtures", "kytoyscollection-product.html"),
  "utf-8",
);

describe("parseProductPage", () => {
  it("extracts name, price, stock status, and image from the embedded product JSON", () => {
    const product = parseProductPage(productFixture);

    expect(product.name).toContain("五條");
    expect(product.price).toBe(3350);
    expect(product.stockStatus).toBe("in_stock");
    expect(product.imageUrl).toMatch(/^https:\/\//);
  });
});
```

（把 `import { extractProductUrls, parseProductPage } from ...` 這行取代原本檔案裡的 import，`productFixture` 常數加在 `collectionFixture` 常數下面。）

- [ ] **Step 3: 執行測試，確認新測試失敗**

Run: `npm test -- test/scrapers/kytoyscollection.test.ts`
Expected: `extractProductUrls` 那個測試 PASS，`parseProductPage` 測試 FAIL（因為函式還不存在）

- [ ] **Step 4: 實作 parseProductPage**

在 `lib/scrapers/kytoyscollection.ts` 補上：

```ts
export interface ScrapedProduct {
  name: string;
  price: number;
  stockStatus: "in_stock" | "sold_out";
  imageUrl: string | null;
}

export function parseProductPage(html: string): ScrapedProduct {
  const match = html.match(/product:\s*(\{[\s\S]*?\}),\s*onVariantSelected/);
  if (!match) {
    throw new Error("Could not find embedded product JSON on page");
  }

  const data = JSON.parse(match[1]);
  const available = Boolean(data.available);
  const imageUrl: string | null =
    data.variants?.[0]?.featured_image?.img_url ?? null;

  return {
    name: data.name,
    price: Number(data.price),
    stockStatus: available ? "in_stock" : "sold_out",
    imageUrl,
  };
}
```

- [ ] **Step 5: 執行測試，確認全部通過**

Run: `npm test -- test/scrapers/kytoyscollection.test.ts`
Expected: 2 個測試都 PASS

- [ ] **Step 6: Commit**

```bash
git add lib/scrapers test/scrapers test/fixtures/kytoyscollection-product.html
git commit -m "Add kytoyscollection scraper: parse product page for price/stock/image"
```

---

### Task 5: 抓取腳本（串接 scraper 與資料庫）

**Files:**
- Create: `scripts/scrape.ts`

這支腳本會真的打網路（不是用 fixture），所以不寫自動化測試，改用手動執行驗證。

- [ ] **Step 1: 寫 scrape.ts**

建立 `scripts/scrape.ts`：

```ts
import { extractProductUrls, parseProductPage } from "../lib/scrapers/kytoyscollection";
import { getDb, upsertListing } from "../lib/db/client";

const COLLECTION_URL =
  "https://kytoyscollection.easy.co/collections/%E7%8F%BE%E8%B2%A8%E5%B0%88%E5%8D%80";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status}`);
  }
  return res.text();
}

async function main() {
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.split("=")[1]) : undefined;

  console.log(`Fetching collection page: ${COLLECTION_URL}`);
  const collectionHtml = await fetchHtml(COLLECTION_URL);
  let productUrls = extractProductUrls(collectionHtml);
  console.log(`Found ${productUrls.length} product URLs`);

  if (limit) {
    productUrls = productUrls.slice(0, limit);
    console.log(`Limiting to first ${limit} products`);
  }

  const db = getDb();
  let success = 0;
  let failed = 0;

  for (const url of productUrls) {
    try {
      const html = await fetchHtml(url);
      const product = parseProductPage(html);
      upsertListing(db, {
        distributor: "kytoyscollection",
        name: product.name,
        price: product.price,
        currency: "TWD",
        stockStatus: product.stockStatus,
        sourceUrl: url,
        imageUrl: product.imageUrl,
        scrapedAt: new Date().toISOString(),
      });
      success++;
      console.log(`  OK: ${product.name} - NT$${product.price} - ${product.stockStatus}`);
    } catch (err) {
      failed++;
      console.error(`  FAILED: ${url}`, err);
    }
    await sleep(500);
  }

  console.log(`Done. ${success} succeeded, ${failed} failed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

- [ ] **Step 2: 小規模執行，驗證能跑**

```bash
npm run scrape -- --limit=5
```

Expected: 印出 5 筆商品的名稱、價格、庫存狀態，最後顯示 `Done. 5 succeeded, 0 failed.`。每筆之間會停 0.5 秒（禮貌性延遲，避免對代理商網站造成負擔）。

- [ ] **Step 3: 檢查資料真的存進資料庫**

```bash
sqlite3 data/gk.db "SELECT distributor, name, price, stock_status FROM listings LIMIT 5;"
```

（如果沒有 `sqlite3` 指令，用 `npx tsx -e "import { getDb, getAllListings } from './lib/db/client'; console.log(getAllListings(getDb()))"` 代替）

- [ ] **Step 4: Commit**

```bash
git add scripts
git commit -m "Add scrape script that ties scraper output into the DB"
```

---

### Task 6: 首頁 — 列出抓到的商品

**Files:**
- Modify: `app/page.tsx`

- [ ] **Step 1: 改寫首頁**

把 `app/page.tsx` 內容換成：

```tsx
import { getDb, getAllListings, type StockStatus } from "@/lib/db/client";

const STOCK_LABELS: Record<StockStatus, string> = {
  in_stock: "現貨",
  sold_out: "售完",
  preorder: "預購",
};

const STOCK_COLORS: Record<StockStatus, string> = {
  in_stock: "bg-green-100 text-green-800",
  sold_out: "bg-gray-200 text-gray-500",
  preorder: "bg-yellow-100 text-yellow-800",
};

export default function HomePage() {
  const db = getDb();
  const listings = getAllListings(db);

  return (
    <main className="mx-auto max-w-5xl p-6">
      <h1 className="mb-2 text-2xl font-bold">GK 代理商比價</h1>
      <p className="mb-6 text-sm text-gray-500">
        目前僅涵蓋 kytoyscollection 一家代理商，尚未包含其他代理商，價格資料可能非即時。
      </p>
      {listings.length === 0 ? (
        <p className="text-gray-500">
          目前沒有資料，請先執行 <code>npm run scrape -- --limit=5</code> 抓取資料。
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {listings.map((listing) => (
            <li key={listing.id} className="rounded border p-4">
              {listing.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={listing.imageUrl}
                  alt={listing.name}
                  className="mb-2 h-40 w-full object-cover"
                />
              )}
              <p className="text-sm text-gray-500">{listing.distributor}</p>
              <h2 className="font-medium">{listing.name}</h2>
              <p className="mt-1 text-lg font-semibold">
                NT$ {listing.price.toLocaleString()}
              </p>
              <span
                className={`mt-1 inline-block rounded px-2 py-0.5 text-xs ${STOCK_COLORS[listing.stockStatus]}`}
              >
                {STOCK_LABELS[listing.stockStatus]}
              </span>
              <a
                href={listing.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 block text-sm text-blue-600 underline"
              >
                前往代理商網站
              </a>
              <p className="mt-1 text-xs text-gray-400">
                更新於 {new Date(listing.scrapedAt).toLocaleString("zh-TW")}
              </p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
```

- [ ] **Step 2: 確認資料庫已有資料（若 Task 5 已跑過可略過）**

```bash
npm run scrape -- --limit=10
```

- [ ] **Step 3: 手動驗證頁面**

```bash
npm run dev
```

瀏覽 http://localhost:3000，確認：
- 看到商品卡片，每張有圖片、名稱、價格、庫存標籤（現貨=綠色、售完=灰色）
- 點「前往代理商網站」會開新分頁連到 kytoyscollection 的真實商品頁
- 頁面上方有「目前僅涵蓋...」的聲明文字

驗證完按 Ctrl+C 停掉。

- [ ] **Step 4: Commit**

```bash
git add app/page.tsx
git commit -m "Add homepage listing all scraped products"
```

---

### Task 7: README

**Files:**
- Create: `README.md`

- [ ] **Step 1: 寫 README**

建立 `README.md`：

```markdown
# GK 代理商比價網站

比較多家 GK（Garage Kit）代理商的商品價格與庫存。完整設計請見
`docs/superpowers/specs/2026-08-13-gk-price-aggregator-design.md`。

## 目前進度（MVP）

只做了一家代理商（kytoyscollection.easy.co）的抓取 + 一個列出商品的首頁，
用來驗證「抓取 → 存資料庫 → 顯示」這條路是通的。

**還沒做（下一步）：**
- 其他代理商（SCC、玩具給庫、GK叔叔、玩驛）— 其中 SCC、GK叔叔需要無頭瀏覽器
- 跨代理商商品配對（工作室 + 圖片指紋 + AI 判斷）
- Product/Variant 資料模型
- 系列彙整頁、搜尋頁、後台審核頁
- 排程自動抓取

## 開發環境需求

- Node.js 18+

## 安裝

\`\`\`bash
npm install
\`\`\`

## 抓取資料

\`\`\`bash
npm run scrape                # 抓全部（目前約 50 筆）
npm run scrape -- --limit=5   # 只抓前 5 筆，測試用
\`\`\`

資料存在 \`data/gk.db\`（SQLite，未進版本控制）。

## 開發伺服器

\`\`\`bash
npm run dev
\`\`\`

瀏覽 http://localhost:3000

## 測試

\`\`\`bash
npm test
\`\`\`
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "Add README with setup and usage instructions"
```

---

## Self-Review 檢查結果

- **Spec 涵蓋度**：這份計畫只實作設計文件第2.1節（其中一家代理商）、第3節資料模型的簡化版（單一 listings 表，Product/Variant 留待配對邏輯確定後再拆）、第6節頁面架構的首頁部分。第2.2、4的其餘代理商、第5節配對邏輯、第6節其餘頁面、第7節後台審核，都在文件開頭「Scope 與後續規劃」明確列為下一步，不在這份計畫範圍內。
- **佔位符掃描**：所有步驟都有完整程式碼，沒有 TODO / 「加上適當的錯誤處理」這類空話。
- **型別一致性**：`Listing` / `StoredListing` / `StockStatus` / `ScrapedProduct` 這幾個型別在 `lib/db/client.ts`、`lib/scrapers/kytoyscollection.ts`、`scripts/scrape.ts`、`app/page.tsx` 之間的欄位名稱（`stockStatus`、`sourceUrl`、`imageUrl`、`scrapedAt`）保持一致；函式名稱 `createDb`/`getDb`/`upsertListing`/`getAllListings`/`extractProductUrls`/`parseProductPage` 在各任務中前後呼叫一致。
