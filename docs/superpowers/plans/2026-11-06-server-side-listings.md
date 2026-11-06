# 首頁改為伺服器端分頁 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 首頁／性感系／成人專區不再把全部商品整包送給瀏覽器：每次只送一頁 24 件，篩選與搜尋交給資料庫，首頁區塊與篩選選單加一小時快取。

**Architecture:** 同一套 Next.js 16 + Turso 架構，只改資料流。新增 `queryListingsPage`（SQL 篩選＋排序＋LIMIT/OFFSET）與 `getListingFacets`（GROUP BY 計數）；頁面依網址參數在伺服器渲染第一頁，「載入更多」打新的 `/api/listings`。首頁區塊與選單計數用 `unstable_cache`（revalidate 3600、tag `listings`），後台審核寫入後 `revalidateTag`。

**Tech Stack:** Next.js 16.3（無 Cache Components）、React 19、@libsql/client、vitest。

**Spec:** 無獨立 spec 檔；依據 2026-11-06 架構評估（對話內）：實測首頁每次查詢 42,359 列、序列化約 27.6 MB、查詢 7.7 秒；`listings` 無 `(review_status, content_rating)` 索引。

## Global Constraints

- 不換框架、不新增 npm 依賴。
- 程式註解用繁體中文，風格比照 `lib/db/client.ts`（說明「為什麼」）。
- 公開查詢一律 `review_status = 'approved'` 且指定 `content_rating`——待審商品絕不能經由新 API 外流。
- `content_rating` 只接受 `general | suggestive | adult`；其他值 API 回 400。
- 每頁固定 24 件（沿用 `PAGE_SIZE = 24`）。
- 「熱門優先」排序維持現行規則：`is_featured DESC, seriesRank ASC, price DESC`；「最新上架」：`scraped_at DESC`。排序最後一律補 `id DESC`，分頁才穩定。
- 搜尋用 `name LIKE '%q%' ESCAPE '\'`，不用 FTS5：FTS5 的 trigram 分詞需三個字以上，「悟空」「鳴人」這類兩字搜尋會失效。
- `revalidateTag` 必須用兩參數形式 `revalidateTag("listings", "max")`（單參數在 Next 16 已棄用）。
- 修改正式資料庫的唯一動作是 `CREATE INDEX IF NOT EXISTS`（部署後第一次冷啟動執行）；部署前須取得使用者明確同意。
- Commit 結尾：`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。

## Review Focus

1. 搜尋字含 `%`、`_`、`\`（例如「1/4 100%」）→ 應當成字面搜尋，不是萬用字元。→ Task 1 測試 `escapes LIKE wildcards`。
2. 網址被亂改（`?stock=xxx`、`?offset=-5`、`?offset=abc`、`?sort=hack`、`?rating=pending`）→ 忽略無效值或回 400，不得報 500、不得回傳待審商品。→ Task 2 測試。
3. 「載入更多」途中換篩選 → 舊請求回來不可把別的條件的商品接在新列表後面。→ Task 4 步驟以 query 字串作 `key` 重掛元件，並在 fetch 回來時比對 query。
4. 兩件商品排序鍵完全相同（同價、同作品）→ 翻頁不可重複或漏掉。→ Task 1 測試 `paginates without duplicates on ties`。
5. 後台核准商品後，首頁計數最遲一小時更新、手動審核則立即更新。→ Task 3 在審核 route 呼叫 `revalidateTag`，測試以 mock 驗證有呼叫。

---

### Task 1: 資料庫查詢層（索引、分頁查詢、篩選計數）

**Files:**
- Modify: `lib/db/schema.ts`（`SCHEMA_SQL` 末尾）
- Modify: `lib/db/client.ts`（新增函式，放在 `getVisibleListings` 之後）
- Modify: `lib/matching.ts`（`seriesRank` 旁）
- Test: `test/db/client.test.ts`、`test/matching.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // lib/matching.ts —— 把 seriesRank 轉成 SQL，與 JS 版結果一致
  export function seriesRankSql(column?: string): { sql: string; args: string[] }
  // lib/db/client.ts
  export type ListingSort = "popular" | "newest";
  export interface ListingsQuery {
    contentRating: ContentRating;
    q: string; distributor: string; stock: StockStatus | ""; series: string;
    sort: ListingSort; offset: number; limit: number;
  }
  export async function queryListingsPage(db: Client, query: ListingsQuery):
    Promise<{ items: ListingSummary[]; total: number }>
  export interface ListingFacets {
    total: number;
    lastScrapedAt: string | null;
    distributors: [string, number][];      // 依 id 字母排序
    stock: [StockStatus, number][];
    series: [string, number][];            // 依件數由多到少
  }
  export async function getListingFacets(db: Client, contentRating: ContentRating): Promise<ListingFacets>
  export interface HomeSections { featured: ListingSummary[]; newest: ListingSummary[]; backdropImages: string[] }
  export async function getHomeSections(db: Client, iconicCharacters: string[]): Promise<HomeSections>
  ```

- [ ] **Step 1: 寫失敗測試**（`test/db/client.test.ts`，沿用 `createDb(":memory:")` 與 `makeListing`）
  - `queryListingsPage only returns approved listings of the requested rating`：塞 approved/general、pending/general、approved/suggestive 各一 → general 查詢 `total === 1`。
  - `filters by q, distributor, stock, series together`：斷言只回符合全部條件者，`total` 等於符合數而非頁數。
  - `escapes LIKE wildcards`：名稱 `"1/4 100% 悟空"` 與 `"1/4 1000 悟空"`，`q: "100%"` → 只回第一件；`q: "_"` → 0 件。
  - `sorts popular by featured, series rank, price desc`：精選 > 熱門作品 > 高價。
  - `paginates without duplicates on ties`：30 件同價同作品，`offset 0` 與 `offset 24` 兩頁 id 聯集 30、交集 0。
  - `getListingFacets counts per distributor/stock/series and returns lastScrapedAt`。
  - `getHomeSections returns at most 12 featured and 12 newest and one backdrop per character with image`。
  - `test/matching.test.ts`：`seriesRankSql matches seriesRank`——對 `POPULAR_SERIES` 前 3 個、一個未知作品、`null`，用 `SELECT ${sql} FROM (SELECT ? AS series)` 在 `:memory:` 查出的值等於 `seriesRank()`。

- [ ] **Step 2: 執行確認失敗**
  Run: `npx vitest run test/db/client.test.ts test/matching.test.ts`
  Expected: FAIL（函式不存在）

- [ ] **Step 3: 實作**
  - `schema.ts` 加：`CREATE INDEX IF NOT EXISTS idx_listings_visible ON listings (review_status, content_rating, scraped_at);`
  - `seriesRankSql`：產生 `CASE <column> WHEN ? THEN 0 WHEN ? THEN 1 … ELSE (CASE WHEN <column> IS NULL THEN N+1 ELSE N END) END`，`column` 預設 `"series"`，作品名一律走參數。
  - `queryListingsPage`：WHERE 只對非空條件加子句；`q` 先把 `\`、`%`、`_` 前面加 `\` 再包 `%…%`；`total` 用同一 WHERE 的 `COUNT(*)`，與分頁查詢放在同一個 `db.batch([...], "read")`。
  - `getListingFacets`：一次 `batch` 送四條 GROUP BY／MAX 查詢。
  - `getHomeSections`：精選 `is_featured = 1` 依熱門排序 LIMIT 12；最新 `scraped_at DESC` LIMIT 12；背景圖每個角色 `name LIKE ? AND image_url IS NOT NULL LIMIT 1`，最多取 2 張且 id 不重複（沿用首頁現行邏輯），全部限 approved/general。

- [ ] **Step 4: 執行確認通過**
  Run: `npx vitest run`
  Expected: 全部 PASS（含既有測試）

- [ ] **Step 5: Commit** `feat: 商品列表改用 SQL 分頁查詢與篩選計數，補上可見商品索引`

### Task 2: 網址參數解析與 `/api/listings`

**Files:**
- Create: `lib/listings-query.ts`
- Create: `app/api/listings/route.ts`
- Test: `test/listings-query.test.ts`

**Interfaces:**
- Consumes: `ListingsQuery`、`queryListingsPage`（Task 1）
- Produces:
  ```ts
  export const PAGE_SIZE = 24;
  type Params = Record<string, string | string[] | undefined>;
  // 無效值一律退回預設；offset 夾在 0..10000，q 去空白並截 100 字
  export function parseListingsParams(params: Params, contentRating: ContentRating): ListingsQuery
  // 把 query 轉回網址參數（省略預設值與 offset），供連結與 key 使用
  export function listingsSearchString(query: ListingsQuery): string
  export function parseContentRating(value: string | null): ContentRating | null
  ```
  `GET /api/listings?rating=general&q=&distributor=&stock=&series=&sort=&offset=` → `200 { items, total }`；`rating` 無效 → `400 { error: "參數錯誤" }`。

- [ ] **Step 1: 寫失敗測試**
  - `defaults when params missing`：`{ q:"", distributor:"", stock:"", series:"", sort:"popular", offset:0, limit:24 }`。
  - `ignores invalid stock and sort`、`clamps offset`（`"-5"`→0、`"abc"`→0、`"999999"`→10000）、`takes first value of array params`、`trims and caps q at 100 chars`。
  - `parseContentRating rejects pending and unknown`：`"pending"`、`"approved"`、`null` → `null`。
  - `listingsSearchString round-trips through parseListingsParams`。

- [ ] **Step 2: 執行確認失敗** — Run: `npx vitest run test/listings-query.test.ts`，Expected: FAIL
- [ ] **Step 3: 實作** `lib/listings-query.ts` 與 route（`export const dynamic = "force-dynamic"`，`URLSearchParams` 轉成 `Params` 後呼叫 `parseListingsParams`）。
- [ ] **Step 4: 執行確認通過** — Run: `npx vitest run`，Expected: PASS
- [ ] **Step 5: Commit** `feat: 新增 /api/listings 分頁 API 與網址參數解析`

### Task 3: 快取層與審核後失效

**Files:**
- Create: `lib/cached-listings.ts`
- Modify: `app/api/admin/review/route.ts`（寫入成功、回傳前）
- Test: `test/cached-listings.test.ts`

**Interfaces:**
- Consumes: `getListingFacets`、`getHomeSections`、`getComparablePairs`（既有）
- Produces:
  ```ts
  export const LISTINGS_TAG = "listings";
  export const getCachedFacets: (contentRating: ContentRating) => Promise<ListingFacets>
  export const getCachedHomeSections: () => Promise<HomeSections>
  export const getCachedComparablePairs: () => Promise<ComparablePair[]>  // 已套用首頁現行的「價差 ≤ 3 倍」過濾
  export function invalidateListingsCache(): void  // revalidateTag(LISTINGS_TAG, "max")
  ```
  三者皆 `unstable_cache(fn, [key], { revalidate: 3600, tags: [LISTINGS_TAG] })`；首頁背景角色清單 `["耿鬼","悟空","魯夫","可達鴨","佐助","皮卡丘"]` 移到此檔。

- [ ] **Step 1: 寫失敗測試**：`vi.mock("next/cache")`，斷言 `invalidateListingsCache()` 以 `("listings", "max")` 呼叫 `revalidateTag`；`getCachedComparablePairs` 過濾掉價差 > 3 倍的組合（mock `unstable_cache` 為直通）。
- [ ] **Step 2: 執行確認失敗** — `npx vitest run test/cached-listings.test.ts`，FAIL
- [ ] **Step 3: 實作**，並在審核 route 每個成功寫入分支呼叫 `invalidateListingsCache()`。
- [ ] **Step 4: 執行確認通過** — `npx vitest run`，PASS
- [ ] **Step 5: Commit** `feat: 首頁區塊與篩選計數加一小時快取，後台審核後立即失效`

### Task 4: 列表元件與三個頁面改用伺服器分頁

**Files:**
- Modify: `app/listings-browser.tsx`（改寫資料來源，卡片 JSX 不動）
- Modify: `app/(home)/page.tsx`、`app/spicy/page.tsx`、`app/adult/page.tsx`

**Interfaces:**
- Consumes: Task 1–3 全部
- Produces（新 props）:
  ```ts
  ListingsBrowser({ basePath: string; query: ListingsQuery; initialItems: ListingSummary[];
                    total: number; facets: ListingFacets })
  ```

- [ ] **Step 1: 改寫 `ListingsBrowser`**
  - 下拉選單選項與計數改讀 `facets`（不再從 listings 現算）。
  - 改任一篩選／排序／清除搜尋 → `router.push(\`${basePath}${listingsSearchString(next)}\`, { scroll: false })`，由伺服器重新渲染第一頁。
  - 「載入更多」→ `fetch(\`/api/listings?rating=…&offset=${items.length}…\`)` 接在後面；回來時若目前 query 已變則丟棄；載入中按鈕停用並顯示「載入中…」；失敗顯示「載入失敗，請再試一次」。
  - 計數文字改為「符合 {total} 件，顯示前 {items.length} 件」。
- [ ] **Step 2: 改三個頁面**：讀 `searchParams` → `parseListingsParams` → 平行跑 `queryListingsPage` 與 `getCachedFacets`；`<ListingsBrowser key={listingsSearchString(query)} …/>`。首頁另用 `getCachedHomeSections`、`getCachedComparablePairs`，「追蹤 N 件」與「最後掃描」改讀 facets；`searching` 判斷維持「有 q 或 series」；熱門作品捷徑改用 `facets.series.slice(0, 10)`。移除三頁對 `getVisibleListings` 的使用（函式保留，測試仍在用）。
- [ ] **Step 3: 型別與 lint** — Run: `npx tsc --noEmit && npm run lint && npx vitest run`，Expected: 無錯誤、全部 PASS
- [ ] **Step 4: Commit** `feat: 首頁與專區改為伺服器分頁，不再整包傳送全部商品`

### Task 5: 用正式資料快照實測

**Files:**
- Create（scratchpad，不進 repo）：`snapshot.mts`——唯讀讀取 Turso 的 approved 商品與 listing_matches，寫進本機 `file:` 資料庫。

- [ ] **Step 1: 建快照** — 只對 Turso 下 SELECT；本機檔放 scratchpad。Expected: 本機 approved/general 筆數 = 正式站當下數字。
- [ ] **Step 2: 本機正式模式啟動** — `npm run build && TURSO_DATABASE_URL=file:<快照> TURSO_AUTH_TOKEN= AUTH_USER= AUTH_PASSWORD= npm start`
- [ ] **Step 3: 量測**（curl）：
  - `/` HTML 大小 < 500 KB（原本約 27 MB）。
  - `/?q=悟空`、`/?series=<熱門作品>&stock=in_stock&sort=newest` 只回符合條件的商品，總數與直接 SQL 計數一致。
  - `/api/listings?rating=general&offset=24` 回 24 件、與第一頁不重複；`?rating=pending` 回 400。
  - `/spicy`、`/adult`、`/item/<id>` 正常。
- [ ] **Step 4: 向使用者回報量測結果，取得部署同意**（部署會在正式資料庫建立索引）。同意後才合併／推送。
