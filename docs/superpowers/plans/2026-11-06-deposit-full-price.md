# 訂金／全款分開抓取與比價 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 九家代理商的每件商品都分開記錄「全款價」與「訂金價」；所有比價、配對、最低價標示只用全款價，訂金永遠不跟全款比。

**Architecture:** 新增 `lib/pricing.ts`：把版本名稱分類成 訂金／全款／尾款／未標示，並由版本推導 `fullPrice`、`depositPrice`。`listings` 加 `full_price`、`deposit_price`、`price_parsed_at` 欄位；`price` 改存「全款價（未知時才退回原始最低價）」。toyer／SCC／吉Toys 三家補抓版本。既有資料：有存版本的六家直接重算；三家需重抓頁面（GitHub Actions 分批）。

**Tech Stack:** Next.js 16、@libsql/client（Turso）、cheerio、vitest、GitHub Actions。

**Spec:** 使用者 2026-11-06 指示：「比價不能用訂金跟全款比」「每家都有分，每個資料都要抓取到」。記憶：`gk-no-deposit-compare`。

## 現況（2026-11-06 唯讀調查）

| 代理商 | 平台 | 版本名稱範例 | 現在存的 price |
|---|---|---|---|
| 夢迴 kytoyscollection | EasyStore | `訂金`=4320 / `全款`=9120；另有 `定金` | 最低版本＝訂金 |
| 無人島 uninhabitedisland | EasyStore | `標準版, 訂金`=3500 / `標準版, 全額`=9200 | 訂金 |
| 不二 notwogk | EasyStore | `小比例訂金｜全款17744`=8000 / `小比例全款17744`=17744；有的版本價全是 9999（佔位） | 訂金或 9999 |
| GK國度 gknation | EasyStore | `訂金（到貨需補尾款及國際運費）`=2330 / `全款（到貨需補國際運費）`=5660 | 訂金 |
| 玩購 onegotoys | EasyStore | `綾波零, 定金-須補尾款及國際運費`=2590 / `綾波零, 全款-須補國際運費`=5090 | 訂金 |
| 玩驛 toystation | 自有 | `預購訂金(需補尾款+國際運費)1/6`=2830 / `預購總價(需補國際運費)1/6`=5660 | 訂金（`Math.min`） |
| 玩具給庫 toyer | Cyberbiz | `productVariantsInfo`：`全款(補運費)`=2220 / `訂金(補尾款+運費)`=820 | JSON-LD 820＝訂金，**未存版本** |
| SCC scctoys | Shopline | 內嵌 `variations`：`全款（未含國際運費）` / `訂金（未含國際運費）`（`price.dollars`） | JSON-LD（未存版本） |
| 吉Toys jigk | bvshop（Nuxt） | 版本在 Nuxt payload；說明文字有「全款13000元」「產品定金：2000元」 | JSON-LD（未存版本） |

## Global Constraints

- 訂金價絕不可出現在任何「比較」：首頁可比價、商品頁其他代理商、「最低價」標示、配對結果排序。
- 全款價未知（只有訂金）的商品：照常上架顯示，但**不進入任何比價**，卡片標「訂金 NT$X（全款未標示）」。
- 版本分類規則（依序判斷，第一個符合者勝出）：含 `訂金|定金|頭款` → `deposit`；含 `全款|全額|總價|付清` → `full`；含 `尾款|補款` → `balance`；其他 → `unspecified`。
- 不二GK 的訂金版本名稱內含「全款N」時，N 視為該版本的全款價候選（版本價可能是 9999 佔位）。
- 寫入正式資料庫的每個動作（重算、重抓、部署後新欄位遷移）都要先取得使用者明確同意。
- 抓取禮貌：每頁間隔 ≥ 500 ms，沿用既有重試延遲；排程在台北深夜。
- Commit 結尾：`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。

## Review Focus

1. 同一商品有多個比例／款式，每個都有訂金與全款 → 全款價取「全款版本中最低者」，不可拿某款的訂金配另一款的全款。→ Task 1 測試。
2. 版本只有 `尾款` 或只有 `訂金` → `fullPrice` 為 null，不可退回訂金當全款。→ Task 1 測試。
3. 沒有任何付款字樣的現貨商品（單一價或比例版本）→ 全款價＝標價，照常比價。→ Task 1 測試。
4. 價格歷史：舊紀錄是訂金價，新紀錄是全款價 → 圖表不可出現假的「漲價一倍」。→ Task 2 `price_history.basis`，圖表只畫 `full`。
5. 重抓中斷後重跑 → 從斷點續跑，不重抓已完成者、不漏抓。→ Task 6 測試 `price_parsed_at`。

---

### Task 1: 付款類型分類與價格推導

**Files:** Create `lib/pricing.ts`；Test `test/pricing.test.ts`

**Interfaces — Produces:**
```ts
export type PaymentKind = "deposit" | "full" | "balance" | "unspecified";
export function classifyPayment(label: string): PaymentKind
export interface DerivedPrices { fullPrice: number | null; depositPrice: number | null }
export function derivePrices(price: number, variants: ProductVariant[] | null): DerivedPrices
```
規則：variants 中出現任一 `deposit`／`full` → `fullPrice = min(full 版本價 ∪ 訂金版本名稱內「全款N」)`，無則 null；`depositPrice = min(deposit 版本價)`，無則 null；`balance` 一律忽略。完全沒有 deposit/full → `fullPrice = min(unspecified 版本價) ?? price`、`depositPrice = null`。不二 9999 佔位：版本名稱有「全款N」時以 N 為準。

- [ ] **Step 1: 失敗測試**（用上表真實版本名稱與價格）：
  - `classifyPayment` 對表中每個名稱回傳正確類型；`"尾款"`→balance；`"1/6"`→unspecified；`"全款(補運費)"`→full；`"訂金(補尾款+運費)"`→deposit。
  - `derivePrices`：夢迴 → `{full: 9120, deposit: 4320}`；無人島兩版 → `{9200, 3500}`；玩驛兩比例 → `{5660, 2830}`；玩購三款 → `{5090, 2590}`；不二 `["大比例訂金｜全款6490"=9999,"大比例全款6490"=9999,"小比例全款2580"=9999]` → `{full: 2580, deposit: 9999}`… 註：佔位訂金價 9999 ≥ 全款時 `depositPrice` 設 null。
  - 只有訂金 `[訂金=500]` → `{full: null, deposit: 500}`；只有尾款 → `{full: null, deposit: null}`；無版本 → `{full: price, deposit: null}`；比例版本 `[1/6=3000, 1/4=5000]` → `{3000, null}`。
- [ ] **Step 2:** `npx vitest run test/pricing.test.ts` → FAIL
- [ ] **Step 3:** 實作
- [ ] **Step 4:** `npx vitest run` → PASS
- [ ] **Step 5:** Commit `feat: 版本付款類型分類與全款／訂金價格推導`

### Task 2: 資料庫欄位與寫入

**Files:** Modify `lib/db/client.ts`（`Listing`、`migrate`、`upsertListing`、`rowToListing`、`SUMMARY_COLUMNS`、`recordPriceSnapshots`、`getPriceHistory`）、`lib/scrape-runner.ts`（ScrapedProduct → Listing 處）、`scripts/backfill-catalog.ts`；Test `test/db/client.test.ts`、`test/scrape-enrichment.test.ts`

**Interfaces — Produces:** `Listing` 新增 `fullPrice: number | null; depositPrice: number | null`；`listings` 新欄位 `full_price REAL`、`deposit_price REAL`、`price_parsed_at TEXT`；`price_history` 新欄位 `basis TEXT NOT NULL DEFAULT 'legacy'`。
`export function toListingPrices(scraped: ScrapedProduct): { price: number; fullPrice: number | null; depositPrice: number | null }`（放 `lib/pricing.ts`）：`price = fullPrice ?? scraped.price`。

- [ ] **Step 1: 失敗測試**：upsert 後讀回 `fullPrice/depositPrice`；`recordPriceSnapshots` 只為 `full_price IS NOT NULL` 的商品記錄、`basis='full'`、價格取 `full_price`；`getPriceHistory` 只回 `basis='full'`；舊資料庫遷移後新欄位存在且舊歷史為 `legacy`。
- [ ] **Step 2–4:** RED → 實作（爬蟲與回填寫入時呼叫 `toListingPrices`，並設 `price_parsed_at = now`）→ `npx vitest run` PASS
- [ ] **Step 5:** Commit `feat: 商品分開儲存全款價與訂金價，價格歷史只記全款`

### Task 3: toyer、SCC、吉Toys 補抓版本

**Files:** Modify `lib/scrapers/toyer.ts`、`lib/scrapers/scctoys.ts`、`lib/scrapers/jigk.ts`；Test `test/scrapers/toyer.test.ts`、`test/scrapers/new-distributors.test.ts`（沿用 `test/fixtures/*-product.html`）

**Interfaces — Produces:** 三家 `parseProductPage` 回傳 `variants`（`normalizeVariants` 格式）。

- [ ] **Step 1: 失敗測試**：
  - toyer fixture → variants 含 `{label:"全款(補運費)",price:2220}`、`{label:"訂金(補尾款+運費)",price:820}`（來源 `productVariantsInfo`：`|` 分隔、欄位以 `,` 分隔，第 3 欄價格、第 8 欄名稱）。
  - SCC fixture → variants 為內嵌 `variations` 各筆 `fields_translations["zh-hant"]` 以 `, ` 串接 ＋ `price.dollars`（期望值於 Step 1 從 fixture 讀出寫死）。
  - 吉Toys fixture → 先從 Nuxt payload／選項按鈕找出版本與價格；若頁面無結構化版本，改用說明文字 `全款\s*(\d+)` 與 `[訂定]金[:：]?\s*(\d+)` 組成 `[{label:"全款",…},{label:"訂金",…}]`。兩者皆無 → `variants: null`。
- [ ] **Step 2–4:** RED → 實作 → `npx vitest run` PASS
- [ ] **Step 5:** Commit `feat: toyer、SCC、吉Toys 抓取訂金與全款版本`

### Task 4: 比價只用全款

**Files:** Modify `lib/db/client.ts`（`getComparablePairs`、`getMatchesForListing`）、`app/item/[id]/page.tsx`；Test `test/db/client.test.ts`

- [ ] **Step 1: 失敗測試**：`getComparablePairs` 排除任一邊 `full_price IS NULL`，回傳的 `price` 為全款價；`getMatchesForListing` 回傳 `fullPrice`。
- [ ] **Step 2–4:** RED → 實作；商品頁「其他代理商」只列 `fullPrice` 非 null 者並以全款價比較；本商品全款未知時不顯示「最低價」→ PASS
- [ ] **Step 5:** Commit `fix: 比價與最低價只用全款價，訂金永不參與比較`

### Task 5: 價格顯示

**Files:** Modify `app/listings-browser.tsx`、`app/(home)/page.tsx`（MiniCard、可比價卡）、`app/item/[id]/page.tsx`（版本列表加「訂金／全款／尾款」標籤）

- [ ] **Step 1:** 卡片：主價＝`fullPrice`；有 `depositPrice` 時下方小字「訂金 NT$X」；`fullPrice` 為 null 時主價顯示「訂金 NT$X」並註「全款未標示」；「起」只在全款版本有兩種以上價格時出現。
- [ ] **Step 2:** `npx tsc --noEmit && npm run lint && npx vitest run` → 全過
- [ ] **Step 3:** Commit `feat: 列表與商品頁分開顯示全款與訂金`

### Task 6: 既有資料重算與重抓腳本

**Files:** Create `scripts/recompute-prices.ts`、`scripts/rescrape-prices.ts`、`.github/workflows/price-rescrape.yml`；Test `test/rescrape-prices.test.ts`

**Interfaces — Produces:**
- `recompute-prices.ts [--apply]`：對 `variants_json` 非空的商品用 `derivePrices` 重算並寫入 `price/full_price/deposit_price`；預設只印統計（各家 全款已知／只有訂金／無付款字樣 件數）。每 500 筆一批。
- `rescrape-prices.ts --distributor=<toyer|scctoys|jigk> [--batch=N]`：挑 `price_parsed_at IS NULL` 者重抓頁面、寫回版本與價格、設 `price_parsed_at`；頁間 500 ms；抓失敗不設 `price_parsed_at`（下次重試），商品已下架（404）設 `price_parsed_at` 並記錄。
- workflow：每晚台北 02:30 依序跑三家各一批（預設 3000），`workflow_dispatch` 可指定；全部完成後自動無事可做。

- [ ] **Step 1: 失敗測試**：`selectRescrapeBatch(db, distributor, n)` 只挑未處理者、依 id 排序；處理一批後再呼叫不重複；抓取失敗者仍在下一批。
- [ ] **Step 2–4:** RED → 實作 → PASS
- [ ] **Step 5:** Commit `feat: 既有商品全款／訂金重算與分批重抓`

### Task 7: 實測與上線（每一步需使用者同意）

- [ ] **Step 1:** 本機快照（唯讀複製）跑 `recompute-prices.ts`，回報各家統計與 20 件隨機抽樣（名稱、版本、推導出的全款／訂金）。
- [ ] **Step 2:** 本機快照實測首頁、商品頁比價：抽查的比價組合兩邊皆為全款。
- [ ] **Step 3:** 取得同意 → 合併部署（新欄位遷移）→ 正式資料庫跑 `recompute-prices.ts --apply` → 啟用 `price-rescrape.yml`。
- [ ] **Step 4:** 重抓完成後唯讀驗證：九家「全款已知」比例、仍只有訂金的清單。
