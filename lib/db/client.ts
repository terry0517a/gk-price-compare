import type { ContentRating } from "../matching";
import { UNAVAILABLE_PATTERN } from "../popularity";
import { PLACEHOLDER_PRICES, type ProductVariant } from "../scrapers/types";
import { wrapConnection, type Db } from "./driver";
import { DB_SLOT_MS, markDbAwake } from "../db-activity";
import { connectPostgres } from "./postgres";
import { SCHEMA_SQL, SCHEMA_VERSION } from "./schema";
import { SCORES_VERSION, stricterRatingSql, type ImageRating } from "../image-review";
import {
  computeRerates,
  isExplicitChildName,
  SAME_ITEM_SCORE,
  type RatingPair,
  type RerateChange,
  type RerateRow,
} from "../rerate";
import type { Queryable } from "./driver";
import { displayName } from "../display-name";
import { decorSql, type ProductKind } from "../product-kind";
import { isHttpUrl, normalizeSourceUrl } from "../source-url";
import { buildSearchTerms } from "../search-normalize";

export type { Db } from "./driver";

export type StockStatus = "in_stock" | "sold_out" | "preorder";

export type ReviewStatus = "pending" | "approved" | "hidden";

export interface Listing {
  distributor: string;
  name: string;
  price: number;
  currency: string;
  stockStatus: StockStatus;
  sourceUrl: string;
  imageUrl: string | null;
  scrapedAt: string;
  series: string | null;
  contentRating: ContentRating;
  // auto＝關鍵字自動判定（爬蟲可更新）；manual＝人工分級（永不被自動流程覆蓋）
  ratingSource: "auto" | "manual";
  // 商品描述（從代理商頁面抓的純文字，可能為 null）
  description: string | null;
  // 人工精選門面商品：首頁置頂，爬蟲不會覆蓋
  isFeatured: boolean;
  // 多版本（JSON 存於 variants_json；單一版本為 null）
  variants: ProductVariant[] | null;
  // 隔離待審：pending＝尚未人工看圖，不得出現在任何公開列表（2026-10-24 Terry 決定）
  // hidden＝店家沒有標真實售價（佔位價 99999 等），不公開、也不進審核佇列；
  // 之後重抓到真實價格會自動回到 pending
  reviewStatus: ReviewStatus;
  // 全款價（比價只用這個）；只標訂金、全款未知時為 null，不進入任何比價（2026-11-06 使用者指示）
  fullPrice: number | null;
  // 訂金價（僅供顯示，永不參與比較）
  depositPrice: number | null;
}

export interface StoredListing extends Listing {
  id: number;
  // 同款合併（lib/grouping.ts）：這件是代表時，同一件商品共有幾家在賣、其中最低的全款價
  groupSellers: number;
  groupMinPrice: number | null;
}

// 網址寫法：
//   postgres://…          → Neon／任何 PostgreSQL
//   pglite:memory         → 內嵌 PostgreSQL，放記憶體（測試用）
//   pglite:<資料夾路徑>   → 內嵌 PostgreSQL，存在本機資料夾（本機沒設定資料庫時用）
export async function createDb(url: string): Promise<Db> {
  let db: Db;
  if (url.startsWith("pglite:")) {
    // 動態載入：正式環境連 Neon，不需要把內嵌資料庫打包進網站
    const { connectPglite } = await import("./pglite");
    const target = url.slice("pglite:".length);
    db = wrapConnection(connectPglite(target === "memory" ? undefined : target));
  } else {
    db = wrapConnection(connectPostgres(url));
  }
  await ensureSchema(db);
  return db;
}

// 資料庫進入唯讀狀態時（服務商因額度限制寫入時會這樣）一切寫入都會失敗：
// 資料表已存在就照常提供讀取，否則網站每次冷啟動都直接失敗
const writeBlockedClients = new WeakSet<Db>();

/** 這個連線的資料庫是唯讀狀態：爬蟲腳本據此直接失敗，不白跑 */
export function isWriteBlocked(client: Db): boolean {
  return writeBlockedClients.has(client);
}

export async function ensureSchema(client: Db): Promise<void> {
  const state = (
    await client.execute(
      `SELECT current_setting('transaction_read_only') AS read_only,
              to_regclass('schema_version') IS NOT NULL AS has_version,
              to_regclass('listings') IS NOT NULL AS has_listings`,
    )
  ).rows[0];
  const readOnly = state.read_only === "on";

  let version = 0;
  if (state.has_version) {
    const row = (await client.execute("SELECT MAX(version) AS v FROM schema_version")).rows[0];
    version = Number(row.v ?? 0);
  }

  if (readOnly) {
    if (!state.has_listings) {
      throw new Error("資料庫是唯讀狀態，而且還沒有建立資料表，無法啟動");
    }
    writeBlockedClients.add(client);
    console.warn("資料庫是唯讀狀態，略過建表與升級，只提供讀取");
    return;
  }

  // 版本一致就完全不碰結構：冷啟動少幾次往返，也不會為了建表去鎖住資料表
  if (version >= SCHEMA_VERSION) return;
  await client.executeMultiple(SCHEMA_SQL);
  await client.execute({
    sql: "INSERT INTO schema_version (version) VALUES (?) ON CONFLICT DO NOTHING",
    args: [SCHEMA_VERSION],
  });
}

/** 讀取資料庫連線網址；沒設定時回傳 null */
export function databaseUrl(): string | null {
  // 環境變數值可能在貼上時夾帶換行/空白（連線網址本身不含空白），一律清除
  const url = (process.env.DATABASE_URL ?? process.env.POSTGRES_URL)?.replace(/\s+/g, "");
  return url || null;
}

// 每次真的送出查詢時：記下「資料庫現在醒著」，並在 db_slots 記下這個 5 分鐘區間有用到資料庫
// （每個區間只多寫一次）。看門狗用它估算本月用掉多少免費時數。
// 直接改掉同一個物件的方法、不另外包一層：其他地方是用物件本身來認「這是哪一個連線」的
function trackActivity(db: Db): Db {
  const execute = db.execute.bind(db);
  const batch = db.batch.bind(db);
  const transaction = db.transaction.bind(db);
  let lastSlot = -1;
  const note = async () => {
    const now = Date.now();
    markDbAwake(now);
    const slot = Math.floor(now / DB_SLOT_MS);
    if (slot === lastSlot || isWriteBlocked(db)) return;
    lastSlot = slot;
    try {
      await execute({ sql: "INSERT INTO db_slots (slot) VALUES (?) ON CONFLICT DO NOTHING", args: [slot] });
    } catch {
      // 記帳失敗不能影響正事
    }
  };
  db.execute = async (stmt) => {
    await note();
    return execute(stmt);
  };
  db.batch = async (stmts) => {
    await note();
    return batch(stmts);
  };
  db.transaction = async (fn) => {
    await note();
    return transaction(fn);
  };
  return db;
}

// 掛在 globalThis 而不是模組變數：開發模式下「頁面」和「API」是分開打包的兩份程式，
// 各自有一份模組變數。內嵌資料庫（PGlite）開兩份的話，API 寫進去的資料頁面永遠看不到
const globalForDb = globalThis as typeof globalThis & { __gkDefaultDb?: Promise<Db> | null };

export function getDb(): Promise<Db> {
  if (!globalForDb.__gkDefaultDb) {
    const url = databaseUrl();
    // 線上（Vercel）與排程（GitHub Actions）沒設定就直接失敗：
    // 不能悄悄改用內嵌資料庫，否則抓取會「成功」寫進一個跑完就消失的地方
    if (!url && (process.env.VERCEL || process.env.CI)) {
      return Promise.reject(new Error("沒有設定 DATABASE_URL（Neon 連線網址）"));
    }
    // 本機沒設定：用內嵌資料庫（存在 data/pglite），不會碰到線上資料
    const created = createDb(url ?? "pglite:data/pglite").then(trackActivity);
    globalForDb.__gkDefaultDb = created;
    // 失敗的 Promise 不能快取，否則一次暫時性斷線會讓之後每個請求都永久失敗
    created.catch(() => {
      if (globalForDb.__gkDefaultDb === created) globalForDb.__gkDefaultDb = null;
    });
  }
  return globalForDb.__gkDefaultDb;
}

// [資料庫欄位, 程式裡的屬性名]。PostgreSQL 會把沒加引號的別名轉成小寫，所以別名一律加雙引號
const SUMMARY_FIELDS: [string, string][] = [
  ["id", "id"],
  ["distributor", "distributor"],
  ["name", "name"],
  ["price", "price"],
  ["currency", "currency"],
  ["stock_status", "stockStatus"],
  ["source_url", "sourceUrl"],
  ["image_url", "imageUrl"],
  ["scraped_at", "scrapedAt"],
  ["series", "series"],
  ["content_rating", "contentRating"],
  ["rating_source", "ratingSource"],
  ["is_featured", "isFeatured"],
  ["variants_json", "variantsJson"],
  ["review_status", "reviewStatus"],
  ["full_price", "fullPrice"],
  ["deposit_price", "depositPrice"],
  ["group_sellers", "groupSellers"],
  ["group_min_price", "groupMinPrice"],
];
const LISTING_FIELDS: [string, string][] = [...SUMMARY_FIELDS, ["description", "description"]];

// table＝欄位前要加的資料表別名；prefix＝輸出屬性名的前綴（一次查兩邊商品時用來區分）
function selectList(fields: [string, string][], table = "", prefix = ""): string {
  return fields
    .map(([column, alias]) => `${table ? `${table}.` : ""}${column} AS "${prefix}${alias}"`)
    .join(", ");
}

const LISTING_COLUMNS = selectList(LISTING_FIELDS);

function parseVariants(raw: unknown): ProductVariant[] | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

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
    series: row.series === null || row.series === undefined ? null : String(row.series),
    contentRating: (row.contentRating as ContentRating) ?? "general",
    ratingSource: row.ratingSource === "manual" ? "manual" : "auto",
    description:
      row.description === null || row.description === undefined
        ? null
        : String(row.description),
    isFeatured: Number(row.isFeatured) === 1,
    variants: parseVariants(row.variantsJson),
    reviewStatus:
      row.reviewStatus === "pending" || row.reviewStatus === "hidden"
        ? row.reviewStatus
        : "approved",
    fullPrice: nullableNumber(row.fullPrice),
    depositPrice: nullableNumber(row.depositPrice),
    groupSellers: Number(row.groupSellers ?? 1),
    groupMinPrice: nullableNumber(row.groupMinPrice),
  };
}

function nullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

// 店家沒放圖時會給佔位圖（/assets/images/products/no_image.png）或相對路徑：一律當成沒有圖
export function usableImageUrl(url: string | null | undefined): string | null {
  if (!url || !/^https?:\/\//i.test(url) || /no_image/i.test(url)) return null;
  return url;
}

export async function upsertListing(database: Db, input: Listing): Promise<void> {
  const listing = {
    ...input,
    imageUrl: usableImageUrl(input.imageUrl),
    // 同一頁有好幾種網址寫法：統一後才寫入，ON CONFLICT 才擋得住重複收錄
    sourceUrl: normalizeSourceUrl(input.sourceUrl),
  };
  // 這個網址之後會變成商品頁上「前往購買」的連結
  if (!isHttpUrl(listing.sourceUrl)) throw new Error("商品網址不是 http／https，不寫入");
  // 品名就寫明是兒童角色的成人向商品：不收錄。新商品直接隱藏、不必等看圖；
  // 既有商品見下面的 review_status（站長人工放行過的不自動隱藏）
  const nameBlocked = isExplicitChildName(listing.name);
  await database.execute({
    sql: `INSERT INTO listings (distributor, name, price, currency, stock_status, source_url, image_url, scraped_at, series, content_rating, rating_source, description, is_featured, variants_json, review_status, full_price, deposit_price, price_parsed_at, first_seen_at, image_rating)
          VALUES (:distributor, :name, :price, :currency, :stockStatus, :sourceUrl, :imageUrl, :scrapedAt, :series, :contentRating, :ratingSource, :description, :isFeatured, :variantsJson, :insertStatus, :fullPrice, :depositPrice, :scrapedAt, :scrapedAt, :insertImageRating)
          ON CONFLICT(distributor, source_url) DO UPDATE SET
            name = excluded.name,
            price = excluded.price,
            currency = excluded.currency,
            stock_status = excluded.stock_status,
            image_url = excluded.image_url,
            scraped_at = excluded.scraped_at,
            series = excluded.series,
            description = excluded.description,
            variants_json = excluded.variants_json,
            full_price = excluded.full_price,
            deposit_price = excluded.deposit_price,
            price_parsed_at = excluded.price_parsed_at,
            fail_count = 0,
            -- 非人工分級：名稱關鍵字與看圖結果取較嚴格者（重抓不會把看圖升級的分級降回去）
            content_rating = CASE WHEN listings.rating_source = 'manual'
                                  THEN listings.content_rating
                                  ELSE ${stricterRatingSql("excluded.content_rating", "listings.image_rating")} END,
            rating_source = CASE WHEN listings.rating_source = 'manual'
                                 THEN 'manual'
                                 ELSE excluded.rating_source END,
            image_rating = CASE WHEN :nameBlocked = 1 THEN 'blocked' ELSE listings.image_rating END,
            -- 不收錄的（兒童外觀的成人向商品：看圖判定，或品名寫明）一律維持隱藏，重抓不會放回來；
            -- 站長人工放行過的除外。
            -- 其餘的審核結果重抓時不動，只有「有沒有真實售價」會改變狀態：
            -- 變成佔位價 → 隱藏；隱藏中的商品抓到真實價格 → 照新商品的規則重新待審
            review_status = CASE WHEN (listings.image_rating = 'blocked' OR :nameBlocked = 1)
                                      AND listings.rating_source <> 'manual' THEN 'hidden'
                                 WHEN :reviewStatus = 'hidden' THEN 'hidden'
                                 WHEN listings.review_status = 'hidden' THEN :reviewStatus
                                 ELSE listings.review_status END`,
    args: {
      distributor: listing.distributor,
      name: listing.name,
      price: listing.price,
      currency: listing.currency,
      stockStatus: listing.stockStatus,
      sourceUrl: listing.sourceUrl,
      imageUrl: listing.imageUrl,
      scrapedAt: listing.scrapedAt,
      series: listing.series,
      contentRating: listing.contentRating,
      ratingSource: listing.ratingSource,
      description: listing.description,
      isFeatured: listing.isFeatured ? 1 : 0,
      variantsJson: listing.variants ? JSON.stringify(listing.variants) : null,
      reviewStatus: listing.reviewStatus,
      insertStatus: nameBlocked ? "hidden" : listing.reviewStatus,
      insertImageRating: nameBlocked ? "blocked" : null,
      nameBlocked: nameBlocked ? 1 : 0,
      fullPrice: listing.fullPrice,
      depositPrice: listing.depositPrice,
    },
  });
}

export async function getAllListings(database: Db): Promise<StoredListing[]> {
  const result = await database.execute(
    `SELECT ${LISTING_COLUMNS} FROM listings ORDER BY scraped_at DESC`,
  );
  return result.rows.map((row) => rowToListing(row as unknown as Record<string, unknown>));
}

// ── 排程（每日抓取、夜間回填）專用的精簡讀取 ──
// 免費資料庫每月對外傳輸量有限（Neon 每專案 5 GB，用完整個專案停到下個月）。
// 排程每天都要掃過全部商品，只拿真正用得到的欄位，傳輸量約為整列讀取的十分之一
// （商品描述最佔空間，而這些流程完全用不到）。

export interface EnrichmentRow {
  id: number;
  distributor: string;
  name: string;
  series: string | null;
  contentRating: ContentRating;
  ratingSource: "auto" | "manual";
  stockStatus: StockStatus;
  hasImage: boolean;
  fullPrice: number | null;
  popularity: number;
  reviewStatus: ReviewStatus;
  isFeatured: boolean;
  groupLeadId: number | null;
  groupSellers: number;
  groupMinPrice: number | null;
  // 看圖審核的結果；NULL＝還沒看過（或沒有圖）；blocked＝不收錄
  imageRating: ImageRating | null;
}

// 判斷作品／分級、計算同款配對與熱門分數所需的欄位
export async function getListingsForEnrichment(database: Db): Promise<EnrichmentRow[]> {
  const result = await database.execute(
    `SELECT id, distributor, name, series, content_rating AS "contentRating",
            rating_source AS "ratingSource", stock_status AS "stockStatus",
            (image_url IS NOT NULL) AS "hasImage", full_price AS "fullPrice", popularity,
            review_status AS "reviewStatus", is_featured AS "isFeatured",
            group_lead_id AS "groupLeadId", group_sellers AS "groupSellers",
            group_min_price AS "groupMinPrice", image_rating AS "imageRating"
     FROM listings ORDER BY id`,
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    distributor: String(row.distributor),
    name: String(row.name),
    series: row.series === null || row.series === undefined ? null : String(row.series),
    contentRating: (row.contentRating as ContentRating) ?? "general",
    ratingSource: row.ratingSource === "manual" ? "manual" : "auto",
    stockStatus: String(row.stockStatus) as StockStatus,
    hasImage: row.hasImage === true || row.hasImage === 1 || row.hasImage === "t",
    fullPrice: row.fullPrice === null || row.fullPrice === undefined ? null : Number(row.fullPrice),
    popularity: Number(row.popularity ?? 0),
    reviewStatus: String(row.reviewStatus) as ReviewStatus,
    isFeatured: Number(row.isFeatured) === 1 || row.isFeatured === true,
    groupLeadId: row.groupLeadId === null || row.groupLeadId === undefined ? null : Number(row.groupLeadId),
    groupSellers: Number(row.groupSellers ?? 1),
    groupMinPrice: row.groupMinPrice === null || row.groupMinPrice === undefined ? null : Number(row.groupMinPrice),
    imageRating: row.imageRating ? (String(row.imageRating) as ImageRating) : null,
  }));
}

export interface GroupingRow {
  id: number;
  distributor: string;
  contentRating: ContentRating;
  fullPrice: number | null;
  popularity: number;
  isFeatured: boolean;
  available: boolean;
  groupLeadId: number | null;
  groupSellers: number;
  groupMinPrice: number | null;
}

// 重算同款分組所需的欄位（只有公開商品會合併）。買不買得到在資料庫裡判斷，不必把商品名稱傳回來
export async function getGroupingRows(database: Db): Promise<GroupingRow[]> {
  const result = await database.execute(
    `SELECT id, distributor, content_rating AS "contentRating", full_price AS "fullPrice", popularity,
            is_featured AS "isFeatured", (${AVAILABLE_ONLY}) AS available,
            group_lead_id AS "groupLeadId", group_sellers AS "groupSellers", group_min_price AS "groupMinPrice"
     FROM listings WHERE review_status = 'approved' ORDER BY id`,
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    distributor: String(row.distributor),
    contentRating: (row.contentRating as ContentRating) ?? "general",
    fullPrice: nullableNumber(row.fullPrice),
    popularity: Number(row.popularity ?? 0),
    isFeatured: Number(row.isFeatured) === 1 || row.isFeatured === true,
    available: row.available === true || row.available === 1 || row.available === "t",
    groupLeadId: nullableNumber(row.groupLeadId),
    groupSellers: Number(row.groupSellers ?? 1),
    groupMinPrice: nullableNumber(row.groupMinPrice),
  }));
}

// 現有的同款配對（分數不低於 minScore）
export async function getMatchPairs(
  database: Db,
  minScore: number,
): Promise<{ listingId: number; matchedListingId: number; score: number }[]> {
  const result = await database.execute({
    sql: "SELECT listing_id, matched_listing_id, score FROM listing_matches WHERE score >= ?",
    args: [minScore],
  });
  return result.rows.map((row) => ({
    listingId: Number(row.listing_id),
    matchedListingId: Number(row.matched_listing_id),
    score: Number(row.score),
  }));
}

// 批次寫入同款合併結果（只送有變動的列）
export async function setGroups(
  database: Db,
  groups: { id: number; leadId: number; sellers: number; minPrice: number | null }[],
): Promise<void> {
  const CHUNK = 1000;
  for (let i = 0; i < groups.length; i += CHUNK) {
    const chunk = groups.slice(i, i + CHUNK);
    await database.execute({
      sql: `UPDATE listings AS l
            SET group_lead_id = v.lead_id, group_sellers = v.sellers, group_min_price = v.min_price
            FROM (VALUES ${chunk.map(() => "(?::int, ?::int, ?::int, ?::float8)").join(", ")})
              AS v(id, lead_id, sellers, min_price)
            WHERE l.id = v.id`,
      args: chunk.flatMap((g) => [g.id, g.leadId, g.sellers, g.minPrice]),
    });
  }
}

// 批次放行（工作室信譽自動審核用）：只動還在待審的列，人工已處理過的不碰
export async function approvePending(database: Db, ids: number[]): Promise<void> {
  const CHUNK = 1000;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    await database.execute({
      sql: `UPDATE listings SET review_status = 'approved'
            WHERE review_status = 'pending' AND id IN (${chunk.map(() => "?").join(", ")})`,
      args: chunk,
    });
  }
}

// 批次寫入熱門分數（只送有變動的列；一批一句 UPDATE）
export async function setPopularity(
  database: Db,
  scores: { id: number; popularity: number }[],
): Promise<void> {
  const CHUNK = 1000;
  for (let i = 0; i < scores.length; i += CHUNK) {
    const chunk = scores.slice(i, i + CHUNK);
    await database.execute({
      sql: `UPDATE listings AS l SET popularity = v.popularity
            FROM (VALUES ${chunk.map(() => "(?::int, ?::int)").join(", ")}) AS v(id, popularity)
            WHERE l.id = v.id`,
      args: chunk.flatMap((s) => [s.id, s.popularity]),
    });
  }
}

// 可能需要修正價格的商品：主價格是佔位價，或版本清單裡夾著佔位價。
// 版本存成 JSON 文字，用樣式比對找出 "price":99999 這類片段；新抓的商品入庫前就已清掉，
// 所以平常這裡幾乎查不到東西
export async function getPlaceholderPriceCandidates(
  database: Db,
): Promise<{ id: number; name: string; price: number; variants: ProductVariant[] | null }[]> {
  const inVariants = `"price":(0|1|${PLACEHOLDER_PRICES.join("|")})[,}]`;
  const result = await database.execute({
    sql: `SELECT id, name, price, variants_json AS "variantsJson" FROM listings
          WHERE NOT (price > 1)
             OR price IN (${PLACEHOLDER_PRICES.map(() => "?").join(", ")})
             OR variants_json ~ ?
          ORDER BY id`,
    args: [...PLACEHOLDER_PRICES, inVariants],
  });
  return result.rows.map((row) => ({
    id: Number(row.id),
    name: String(row.name),
    price: Number(row.price),
    variants: parseVariants(row.variantsJson),
  }));
}

// 回填用：已經入庫的商品網址（只拿網址，不拿整列）。
// 回傳的是統一寫法（lib/source-url.ts），比對前要先用 normalizeSourceUrl 處理手上的網址
export async function getKnownSourceUrls(database: Db): Promise<Set<string>> {
  const result = await database.execute("SELECT source_url FROM listings");
  return new Set(result.rows.map((row) => normalizeSourceUrl(String(row.source_url))));
}

// 補抓抓不成功的網址：滿 3 次就放棄。30 天後再給一次機會（店家可能把頁面修好了，或我們更新了解析器）
export const BACKFILL_MAX_FAILS = 3;

export async function getBackfillGivenUpUrls(database: Db): Promise<Set<string>> {
  const cutoff = new Date(Date.now() - 30 * 86400_000).toISOString();
  const result = await database.execute({
    sql: "SELECT source_url FROM backfill_failures WHERE fails >= ? AND last_failed_at >= ?",
    args: [BACKFILL_MAX_FAILS, cutoff],
  });
  return new Set(result.rows.map((row) => String(row.source_url)));
}

export async function recordBackfillFailures(database: Db, distributor: string, sourceUrls: string[]): Promise<void> {
  const now = new Date().toISOString();
  for (const url of new Set(sourceUrls.map(normalizeSourceUrl))) {
    await database.execute({
      sql: `INSERT INTO backfill_failures (source_url, distributor, fails, last_failed_at) VALUES (?, ?, 1, ?)
            ON CONFLICT(source_url) DO UPDATE SET fails = backfill_failures.fails + 1, last_failed_at = excluded.last_failed_at`,
      args: [url, distributor, now],
    });
  }
}

// 被標成重複的列（scripts/dedupe-listings.ts）：整理時不參與配對與分組，否則同一家會被算成兩家在賣
export async function getDuplicateListingIds(database: Db): Promise<Set<number>> {
  const result = await database.execute("SELECT id FROM listings WHERE duplicate_of IS NOT NULL");
  return new Set(result.rows.map((row) => Number(row.id)));
}

// 瀏覽數是過期就沒用的計數（熱門分數只看最近 30 天）：不清的話每件商品每天一列，只增不減
export const ITEM_VIEWS_KEEP_DAYS = 60;

export async function purgeOldItemViews(database: Db, now: Date = new Date()): Promise<number> {
  const cutoff = taipeiDay(new Date(now.getTime() - ITEM_VIEWS_KEEP_DAYS * 86400_000));
  const result = await database.execute({ sql: "DELETE FROM item_views WHERE day < ?", args: [cutoff] });
  return Number(result.rowsAffected ?? 0);
}

// 列表頁專用：省略 description（單筆可達 600 字，整站列表會多傳數十 MB）
export type ListingSummary = Omit<StoredListing, "description">;

const SUMMARY_COLUMNS = selectList(SUMMARY_FIELDS);

export async function getListingsSummary(database: Db): Promise<ListingSummary[]> {
  const result = await database.execute(
    `SELECT ${SUMMARY_COLUMNS} FROM listings ORDER BY scraped_at DESC`,
  );
  return result.rows.map((raw) => {
    const row = raw as unknown as Record<string, unknown>;
    const { description: _omitted, ...summary } = rowToListing({
      ...row,
      description: null,
    });
    return summary;
  });
}

// 公開頁面專用：直接在 SQL 篩掉待審與其他分級，
// 避免把整張表載進記憶體再過濾（全量回填後會有數萬列）
export async function getVisibleListings(
  database: Db,
  contentRating: ContentRating,
): Promise<ListingSummary[]> {
  const result = await database.execute({
    sql: `SELECT ${SUMMARY_COLUMNS} FROM listings
          WHERE review_status = 'approved' AND content_rating = :contentRating
          ORDER BY scraped_at DESC`,
    args: { contentRating },
  });
  return result.rows.map((raw) => {
    const row = raw as unknown as Record<string, unknown>;
    const { description: _omitted, ...summary } = rowToListing({ ...row, description: null });
    return summary;
  });
}

function rowToSummary(raw: unknown): ListingSummary {
  const row = raw as Record<string, unknown>;
  const { description: _omitted, ...summary } = rowToListing({ ...row, description: null });
  return summary;
}

// 「熱門優先」＝精選置頂 → 熱門分數（lib/popularity.ts，每天重算）；
// 最後補 id 讓同分商品順序固定，翻頁才不會重複或漏掉
function popularOrder(): { sql: string; args: string[] } {
  return { sql: "is_featured DESC, popularity DESC, id DESC", args: [] };
}

export type ListingSort = "popular" | "newest" | "price_asc" | "price_desc";

export interface ListingsQuery {
  contentRating: ContentRating;
  q: string;
  distributor: string;
  stock: StockStatus | "";
  series: string;
  sort: ListingSort;
  offset: number;
  limit: number;
  // true＝連已售完、已結單的也列出來（預設不列：訪客買不到）
  includeUnavailable?: boolean;
  // 一般區專用：decor＝只看框畫・周邊；沒給＝公仔列表（不含框畫・周邊，搜尋時例外）
  kind?: ProductKind;
}

// 列表預設只顯示「每組同款的代表」且「還買得到」的商品。
// 指定代理商時不合併（要看的是那一家自己的商品）；指定庫存狀態時照指定的來
const LEAD_ONLY = "(group_lead_id IS NULL OR group_lead_id = id)";
const DECOR_ONLY = decorSql();
const FIGURES_ONLY = `NOT (${DECOR_ONLY})`;
const AVAILABLE_ONLY = `stock_status <> 'sold_out' AND name !~ '${UNAVAILABLE_PATTERN}'`;

// 搜尋字裡的 % _ \ 要當字面比對（例如「1/4 100%」），不能變成萬用字元
function likeContains(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// 列表分頁：篩選、排序、分頁都交給資料庫，瀏覽器每次只拿一頁
// （原本整包送出全部商品，4 萬件時約 27 MB）
// countTotal＝false：「載入更多」不需要總數（第一頁已經給過），少掃一次整張表
export async function queryListingsPage(
  database: Db,
  query: ListingsQuery,
  countTotal?: true,
): Promise<{ items: ListingSummary[]; total: number }>;
export async function queryListingsPage(
  database: Db,
  query: ListingsQuery,
  countTotal: boolean,
): Promise<{ items: ListingSummary[]; total: number | null }>;
export async function queryListingsPage(
  database: Db,
  query: ListingsQuery,
  countTotal = true,
): Promise<{ items: ListingSummary[]; total: number | null }> {
  const where = ["review_status = 'approved'", "content_rating = ?"];
  const whereArgs: (string | number)[] = [query.contentRating];
  // 每個字詞都要符合、順序不拘（「寶可夢 皮卡丘」＝「皮卡丘 寶可夢」）。
  // 簡繁體、各地譯名、作品別名、沒打空白的處理都在 lib/search-normalize.ts
  for (const term of buildSearchTerms(query.q)) {
    const any: string[] = [];
    for (const pattern of term.patterns) {
      if (pattern.series) {
        any.push("(name ~* ? AND series = ?)");
        whereArgs.push(pattern.regex, pattern.series);
      } else {
        any.push("name ~* ?");
        whereArgs.push(pattern.regex);
      }
    }
    if (term.series) {
      any.push("series = ?");
      whereArgs.push(term.series);
    }
    where.push(`(${any.join(" OR ")})`);
  }
  // 框畫・周邊有自己的分頁；公仔列表不混進來。搜尋時兩種都找（找「裝飾畫」要找得到）
  if (query.contentRating === "general") {
    if (query.kind === "decor") where.push(DECOR_ONLY);
    else if (!query.q) where.push(FIGURES_ONLY);
  }
  if (query.distributor) {
    where.push("distributor = ?");
    whereArgs.push(query.distributor);
  }
  // 同款合併：「逛」的時候只列每組的代表。指定代理商或庫存狀態時不合併，每件都要找得到
  // （否則只有非代表那家有現貨時會查不到）。搜尋時也合併，但做法不同，見下面的 searchLeads
  if (!query.distributor && !query.q && !query.stock) where.push(LEAD_ONLY);
  const searchLeads = Boolean(query.q) && !query.distributor && !query.stock;
  if (query.stock) {
    where.push("stock_status = ?");
    whereArgs.push(query.stock);
  } else if (!query.includeUnavailable) {
    where.push(AVAILABLE_ONLY);
  }
  if (query.series) {
    where.push("series = ?");
    whereArgs.push(query.series);
  }
  const matchSql = where.join(" AND ");
  // 搜尋：先找出符合的每一件，再換成它那一組的代表，同一件商品才不會一家一張卡片重複出現。
  // 關鍵字只出現在非代表那一家的品名裡也找得到（換成代表顯示）。
  // 代表若已經不公開或分級不同（下架後還沒重新分組），就顯示符合的那一件自己，不會漏掉
  const whereSql = searchLeads
    ? `id IN (
         SELECT COALESCE(
                  (SELECT lead.id FROM listings lead
                    WHERE lead.id = m.group_lead_id AND lead.review_status = 'approved'
                      AND lead.content_rating = m.content_rating),
                  m.id)
           FROM (SELECT id, group_lead_id, content_rating FROM listings WHERE ${matchSql}) m)`
    : matchSql;
  // 價格排序只用全款價（同款合併的卡片用整組最低全款）：只知道訂金的商品價格不能比，一律排最後
  const fullPriceSql = "COALESCE(group_min_price, full_price)";
  const order =
    query.sort === "newest"
      ? { sql: "first_seen_at DESC NULLS LAST, id DESC", args: [] as string[] }
      : query.sort === "price_asc"
        ? { sql: `${fullPriceSql} ASC NULLS LAST, id DESC`, args: [] as string[] }
        : query.sort === "price_desc"
          ? { sql: `${fullPriceSql} DESC NULLS LAST, id DESC`, args: [] as string[] }
          : popularOrder();

  const pageStatement = {
    sql: `SELECT ${SUMMARY_COLUMNS} FROM listings WHERE ${whereSql}
          ORDER BY ${order.sql} LIMIT ? OFFSET ?`,
    args: [...whereArgs, ...order.args, query.limit, query.offset],
  };
  if (!countTotal) {
    const page = await database.execute(pageStatement);
    return { items: page.rows.map(rowToSummary), total: null };
  }
  const [page, count] = await database.batch(
    [pageStatement, { sql: `SELECT COUNT(*) AS n FROM listings WHERE ${whereSql}`, args: whereArgs }],
  );
  return { items: page.rows.map(rowToSummary), total: Number(count.rows[0].n) };
}

// 篩選選單的選項與件數（原本由瀏覽器拿全部商品現算）
export interface ListingFacets {
  total: number;
  lastScrapedAt: string | null;
  distributors: [string, number][];
  stock: [StockStatus, number][];
  series: [string, number][];
}

export async function getListingFacets(
  database: Db,
  contentRating: ContentRating,
  kind?: ProductKind,
): Promise<ListingFacets> {
  const kindSql = contentRating !== "general" ? "" : ` AND ${kind === "decor" ? DECOR_ONLY : FIGURES_ONLY}`;
  const visible = `review_status = 'approved' AND content_rating = ?${kindSql}`;
  const [summary, distributors, stock, series] = await database.batch(
    [
      { sql: `SELECT COUNT(*) AS n, MAX(scraped_at) AS last FROM listings WHERE ${visible}`, args: [contentRating] },
      { sql: `SELECT distributor AS k, COUNT(*) AS n FROM listings WHERE ${visible} AND ${AVAILABLE_ONLY} GROUP BY distributor ORDER BY distributor`, args: [contentRating] },
      { sql: `SELECT stock_status AS k, COUNT(*) AS n FROM listings WHERE ${visible} GROUP BY stock_status`, args: [contentRating] },
      // 作品件數要跟點進去的預設列表一致：同款只算一次、不算買不到的
      { sql: `SELECT series AS k, COUNT(*) AS n FROM listings WHERE ${visible} AND series IS NOT NULL AND ${LEAD_ONLY} AND ${AVAILABLE_ONLY} GROUP BY series ORDER BY n DESC, series`, args: [contentRating] },
    ],
  );
  const pairs = <K extends string>(rows: typeof distributors.rows) =>
    rows.map((row) => [String(row.k) as K, Number(row.n)] as [K, number]);
  const last = summary.rows[0].last;
  return {
    total: Number(summary.rows[0].n),
    lastScrapedAt: last === null || last === undefined ? null : String(last),
    distributors: pairs(distributors.rows),
    stock: pairs<StockStatus>(stock.rows),
    series: pairs(series.rows),
  };
}

// 「看圖找」頁：每個作品的件數與一張代表圖（優先精選商品的圖），在資料庫裡彙總。
// 原本把四萬多件公開商品整批讀回來再自己數，每開一次頁面要傳幾十 MB
export interface SeriesOverview {
  total: number;
  withoutSeries: number;
  series: { name: string; count: number; image: string | null }[];
}

export async function getSeriesOverview(database: Db): Promise<SeriesOverview> {
  const result = await database.execute(
    `SELECT series AS name, COUNT(*) AS n,
            (ARRAY_AGG(image_url ORDER BY is_featured DESC, scraped_at DESC, id DESC)
               FILTER (WHERE image_url IS NOT NULL))[1] AS image
     FROM listings
     WHERE review_status = 'approved' AND content_rating = 'general' AND ${FIGURES_ONLY}
       AND ${LEAD_ONLY} AND ${AVAILABLE_ONLY}
     GROUP BY series`,
  );
  const overview: SeriesOverview = { total: 0, withoutSeries: 0, series: [] };
  for (const row of result.rows) {
    const count = Number(row.n);
    overview.total += count;
    if (row.name === null || row.name === undefined) {
      overview.withoutSeries = count;
    } else {
      overview.series.push({
        name: String(row.name),
        count,
        image: row.image === null || row.image === undefined ? null : String(row.image),
      });
    }
  }
  return overview;
}

// 首頁區塊（精選、最新、背景圖）：各自只取幾件，不再為了這幾件載入全部商品
export interface HomeSections {
  featured: ListingSummary[];
  newest: ListingSummary[];
  backdropImages: string[];
}

const HOME_SECTION_SIZE = 12;

// 名稱拆成詞、排序後當成鍵：「A X B 正版授權」與「B A 正版授權」視為同一件
function wordSetKey(name: string): string {
  return displayName(name)
    .toLowerCase()
    .split(/[\s｜|,，、×]+|\sx\s/)
    .filter((w) => w && w !== "x")
    .sort()
    .join(" ");
}
const BACKDROP_COUNT = 2;

export async function getHomeSections(
  database: Db,
  iconicCharacters: string[],
): Promise<HomeSections> {
  const visible = `review_status = 'approved' AND content_rating = 'general' AND ${FIGURES_ONLY}`;
  const order = popularOrder();
  const [featured, newest, ...candidates] = await database.batch(
    [
      {
        // 多取一倍：下面要去掉重複的同一件商品。
        // 首頁這兩排只放現在買得到的：推薦或「剛上架」點進去卻是售完，等於叫人白跑一趟
        // （推薦的標記還在，補貨後會自己回來；補抓進來的舊商品多半已售完，也不該算剛上架）
        sql: `SELECT ${SUMMARY_COLUMNS} FROM listings WHERE ${visible} AND ${AVAILABLE_ONLY} AND is_featured = 1 AND ${LEAD_ONLY}
              ORDER BY ${order.sql} LIMIT ${HOME_SECTION_SIZE * 2}`,
        args: order.args,
      },
      {
        sql: `SELECT ${SUMMARY_COLUMNS} FROM listings WHERE ${visible} AND ${AVAILABLE_ONLY}
              ORDER BY first_seen_at DESC NULLS LAST, id DESC LIMIT ${HOME_SECTION_SIZE}`,
        args: [],
      },
      // 每個角色多取幾件備用：同一件商品名稱含兩個角色時，不能重複當背景
      ...iconicCharacters.map((character) => ({
        sql: `SELECT id, image_url AS "imageUrl" FROM listings
              WHERE ${visible} AND image_url IS NOT NULL AND name ILIKE ? ESCAPE '\\'
              ORDER BY ${order.sql} LIMIT ${BACKDROP_COUNT + 1}`,
        args: [likeContains(character), ...order.args],
      })),
    ],
  );

  const backdropImages: string[] = [];
  const usedIds = new Set<number>();
  for (const result of candidates) {
    const pick = result.rows.find((row) => !usedIds.has(Number(row.id)));
    if (pick) {
      usedIds.add(Number(pick.id));
      backdropImages.push(String(pick.imageUrl));
    }
    if (backdropImages.length === BACKDROP_COUNT) break;
  }

  // 站長推薦不要同一件商品出現兩次：同店重複上架（名稱用字相同、順序不同）或已配對成同款的只留排前面的
  const featuredAll = featured.rows.map(rowToSummary);
  const featuredIds = featuredAll.map((l) => l.id);
  const matched = new Set<string>();
  if (featuredIds.length > 1) {
    const marks = featuredIds.map(() => "?").join(", ");
    const pairs = await database.execute({
      sql: `SELECT listing_id AS a, matched_listing_id AS b FROM listing_matches
            WHERE listing_id IN (${marks}) AND matched_listing_id IN (${marks})`,
      args: [...featuredIds, ...featuredIds],
    });
    for (const row of pairs.rows) {
      matched.add(`${row.a}-${row.b}`);
      matched.add(`${row.b}-${row.a}`);
    }
  }
  const kept: ListingSummary[] = [];
  const seenNames = new Set<string>();
  for (const l of featuredAll) {
    const nameKey = wordSetKey(l.name);
    if (seenNames.has(nameKey) || kept.some((k) => matched.has(`${k.id}-${l.id}`))) continue;
    seenNames.add(nameKey);
    kept.push(l);
    if (kept.length === HOME_SECTION_SIZE) break;
  }

  return {
    featured: kept,
    newest: newest.rows.map(rowToSummary),
    backdropImages,
  };
}

// 審核佇列專用：只取待審列、只取畫面需要的欄位。
// 後台原本載入整張表（含描述）才過濾，資料破千後每次操作都要等好幾秒。
export interface PendingReviewItem {
  id: number;
  name: string;
  distributor: string;
  price: number;
  imageUrl: string | null;
  contentRating: ContentRating;
}

export async function getPendingForReview(
  database: Db,
  limit = 2000,
): Promise<PendingReviewItem[]> {
  const result = await database.execute({
    sql: `SELECT id, name, distributor, price, image_url AS "imageUrl",
                 content_rating AS "contentRating"
          FROM listings
          WHERE review_status = 'pending' AND image_url IS NOT NULL
          ORDER BY id
          LIMIT :limit`,
    args: { limit },
  });
  return result.rows.map((raw) => {
    const row = raw as unknown as Record<string, unknown>;
    return {
      id: Number(row.id),
      name: String(row.name),
      distributor: String(row.distributor),
      price: Number(row.price),
      imageUrl: row.imageUrl === null ? null : String(row.imageUrl),
      contentRating: (row.contentRating as ContentRating) ?? "general",
    };
  });
}

export type ReviewAction = "approve" | "suggestive" | "adult" | "hide" | "feature" | "unfeature";

// 一次更新多列：整組操作原本逐列送出，跨區往返各 ~110ms，19 件就要 2 秒
export async function applyReviewBatch(
  database: Db,
  ids: number[],
  action: ReviewAction,
): Promise<number> {
  if (ids.length === 0) return 0;
  const placeholders = ids.map(() => "?").join(", ");
  const sqlByAction: Record<ReviewAction, string> = {
    approve: `UPDATE listings SET review_status = 'approved' WHERE id IN (${placeholders})`,
    // 人工下架要記成人工決定（rating_source=manual），否則隔天工作室信譽自動放行又會把它放回來
    hide: `UPDATE listings SET review_status = 'pending', rating_source = 'manual' WHERE id IN (${placeholders})`,
    suggestive: `UPDATE listings SET content_rating = 'suggestive', rating_source = 'manual',
                 review_status = 'approved' WHERE id IN (${placeholders})`,
    adult: `UPDATE listings SET content_rating = 'adult', rating_source = 'manual',
            review_status = 'approved' WHERE id IN (${placeholders})`,
    feature: `UPDATE listings SET is_featured = 1, review_status = 'approved'
              WHERE id IN (${placeholders})`,
    unfeature: `UPDATE listings SET is_featured = 0 WHERE id IN (${placeholders})`,
  };
  const result = await database.execute({ sql: sqlByAction[action], args: ids });
  // 狀態或分級變了，原本的同款分組就不可信：這幾件、以及拿它們當代表的商品都先各自獨立顯示，
  // 等下一次每日整理重新分組（否則代表被下架時，同組的其他家會跟著從列表消失）
  if (action !== "feature" && action !== "unfeature") {
    await database.execute({
      sql: `UPDATE listings SET group_lead_id = NULL, group_sellers = 1, group_min_price = NULL
            WHERE id IN (${placeholders}) OR group_lead_id IN (${placeholders})`,
      args: [...ids, ...ids],
    });
  }
  return Number(result.rowsAffected ?? 0);
}

export async function getListingById(
  database: Db,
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
  database: Db,
  id: number,
): Promise<(StoredListing & { score: number })[]> {
  const result = await database.execute({
    sql: `SELECT ${selectList(LISTING_FIELDS, "listings")}, m.score AS score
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

// 這件商品所屬的同款組（含自己），商品頁的比價清單用。
// 同組的每一件都彼此配對過（computeGroups 不遞移），所以從配對表出發就找得齊，
// 不必掃整張 listings（group_lead_id 沒有索引）
export async function getGroupMembers(database: Db, id: number): Promise<StoredListing[]> {
  const result = await database.execute({
    sql: `SELECT ${selectList(LISTING_FIELDS, "listings")}
          FROM listings
          WHERE listings.id = :id
             OR (listings.id IN (SELECT matched_listing_id FROM listing_matches WHERE listing_id = :id)
                 AND listings.review_status = 'approved'
                 AND COALESCE(listings.group_lead_id, listings.id) =
                     (SELECT COALESCE(s.group_lead_id, s.id) FROM listings s WHERE s.id = :id))`,
    args: { id },
  });
  return result.rows.map((row) => rowToListing(row as unknown as Record<string, unknown>));
}

// 一次寫幾百筆：規則一改就會有上萬件要更新，一筆一趟網路來回要跑半小時以上，會超過排程的時限
export async function updateListingEnrichments(
  database: Db,
  updates: { id: number; series: string | null; rating: ContentRating }[],
): Promise<void> {
  const CHUNK = 500;
  for (let i = 0; i < updates.length; i += CHUNK) {
    const chunk = updates.slice(i, i + CHUNK);
    await database.execute({
      // 人工分級的列只更新作品欄位，分級不動
      sql: `UPDATE listings AS l SET
              series = v.series,
              content_rating = CASE WHEN l.rating_source = 'manual' THEN l.content_rating ELSE v.rating END
            FROM (VALUES ${chunk.map(() => "(?::int, ?::text, ?::text)").join(", ")}) AS v(id, series, rating)
            WHERE l.id = v.id`,
      args: chunk.flatMap((u) => [u.id, u.series, u.rating]),
    });
  }
}

export async function setManualRating(
  database: Db,
  id: number,
  contentRating: ContentRating,
): Promise<void> {
  // 人工分級＝有人看過圖 → 一併放行
  await database.execute({
    sql: `UPDATE listings SET content_rating = :contentRating, rating_source = 'manual',
          review_status = 'approved' WHERE id = :id`,
    args: { id, contentRating },
  });
}

// 既有資料的價格修正（每日 enrich 會跑）：寫回修正後的主價格與版本清單
export async function setPriceAndVariants(
  database: Db,
  id: number,
  price: number,
  variants: ProductVariant[] | null,
  fullPrice: number | null,
  depositPrice: number | null,
): Promise<void> {
  await database.execute({
    sql: `UPDATE listings SET price = :price, variants_json = :variantsJson,
            full_price = :fullPrice, deposit_price = :depositPrice WHERE id = :id`,
    args: { id, price, variantsJson: variants ? JSON.stringify(variants) : null, fullPrice, depositPrice },
  });
}

// 把還掛著佔位價的商品全部隱藏；回傳這次新隱藏了幾件
export async function hidePlaceholderPrices(database: Db): Promise<number> {
  const result = await database.execute({
    sql: `UPDATE listings SET review_status = 'hidden'
          WHERE review_status != 'hidden'
            AND (NOT (price > 1) OR price IN (${PLACEHOLDER_PRICES.map(() => "?").join(", ")}))`,
    args: PLACEHOLDER_PRICES,
  });
  return Number(result.rowsAffected ?? 0);
}

export async function setReviewStatus(
  database: Db,
  id: number,
  reviewStatus: ReviewStatus,
): Promise<void> {
  await database.execute({
    sql: "UPDATE listings SET review_status = :reviewStatus WHERE id = :id",
    args: { id, reviewStatus },
  });
}

// 每個 INSERT 塞多列，避免幾千組配對變成幾千條語句（每條都要跨網路往返一次）
const MATCH_INSERT_CHUNK = 500;

export async function setFeatured(
  database: Db,
  id: number,
  featured: boolean,
): Promise<void> {
  await database.execute({
    sql: "UPDATE listings SET is_featured = :featured WHERE id = :id",
    args: { id, featured: featured ? 1 : 0 },
  });
}

// 長時間純運算（全目錄配對約 20 秒）期間，連線池裡的閒置連線可能被對方關掉，
// 之後第一個請求失敗、第二個就正常（2026-11-04、11-09 在舊資料庫實測過）。
// 只包整表重建這類可重複執行的寫入。
const STALE_SOCKET_CODES = [
  "UND_ERR_SOCKET",
  "EPIPE",
  "ECONNRESET",
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "CONNECTION_DESTROYED",
];

export async function retryOnStaleSocket<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    const e = err as { code?: string; cause?: { code?: string } } | null;
    const code = e?.code ?? e?.cause?.code ?? "";
    if (!STALE_SOCKET_CODES.includes(code)) throw err;
    return await run();
  }
}

export async function replaceAllMatches(
  database: Db,
  pairs: { listingId: number; matchedListingId: number; score: number }[],
): Promise<{ written: number; deleted: number }> {
  // 只寫差異：配對每天只變動一小部分，全刪再全寫 22 萬組又慢又會讓資料表膨脹
  // （2026-11-08 曾因此把舊資料庫的寫入額度用完）。先整表讀回來比對
  const key = (a: number, b: number) => `${a}:${b}`;
  const existing = new Map<string, number>();
  const current = await database.execute(
    "SELECT listing_id, matched_listing_id, score FROM listing_matches",
  );
  for (const row of current.rows) {
    existing.set(key(Number(row.listing_id), Number(row.matched_listing_id)), Number(row.score));
  }

  // 同一組重複出現時以最後一筆為準
  const wanted = new Map<string, (typeof pairs)[number]>();
  for (const p of pairs) wanted.set(key(p.listingId, p.matchedListingId), p);
  // 分數重算常有 1e-16 的浮點誤差，不算變動
  const toWrite = [...wanted]
    .filter(([k, p]) => {
      const prev = existing.get(k);
      return prev === undefined || Math.abs(prev - p.score) > 1e-9;
    })
    .map(([, p]) => p);
  const toDelete = [...existing.keys()]
    .filter((k) => !wanted.has(k))
    .map((k) => k.split(":").map(Number) as [number, number]);

  const statements: { sql: string; args: (number | string)[] }[] = [];
  for (let i = 0; i < toDelete.length; i += MATCH_INSERT_CHUNK) {
    const chunk = toDelete.slice(i, i + MATCH_INSERT_CHUNK);
    statements.push({
      sql: `DELETE FROM listing_matches WHERE (listing_id, matched_listing_id)
            IN (${chunk.map(() => "(?, ?)").join(", ")})`,
      args: chunk.flat(),
    });
  }
  for (let i = 0; i < toWrite.length; i += MATCH_INSERT_CHUNK) {
    const chunk = toWrite.slice(i, i + MATCH_INSERT_CHUNK);
    statements.push({
      sql: `INSERT INTO listing_matches (listing_id, matched_listing_id, score)
            VALUES ${chunk.map(() => "(?, ?, ?)").join(", ")}
            ON CONFLICT (listing_id, matched_listing_id) DO UPDATE SET score = excluded.score`,
      args: chunk.flatMap((p) => [p.listingId, p.matchedListingId, p.score]),
    });
  }
  if (statements.length === 0) return { written: 0, deleted: 0 };

  // 全部放在同一個交易：網站不會讀到寫到一半的中間狀態
  await database.transaction((tx) => tx.batch(statements));
  return { written: toWrite.length, deleted: toDelete.length };
}

// 回報分類：issue＝問題回報、partnership＝合作邀約（兩種在後台以不同格式顯示）
export type FeedbackCategory = "issue" | "partnership";

export interface FeedbackEntry {
  id: number;
  message: string;
  contact: string | null;
  category: FeedbackCategory;
  createdAt: string;
}

export async function insertFeedback(
  database: Db,
  message: string,
  contact: string | null,
  category: FeedbackCategory = "issue",
): Promise<void> {
  await database.execute({
    sql: `INSERT INTO feedback (message, contact, category, created_at)
          VALUES (:message, :contact, :category, :createdAt)`,
    args: { message, contact, category, createdAt: new Date().toISOString() },
  });
}

export async function listFeedback(database: Db): Promise<FeedbackEntry[]> {
  const result = await database.execute(
    `SELECT id, message, contact, category, created_at AS "createdAt" FROM feedback ORDER BY id DESC`,
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    message: String(row.message),
    contact: row.contact === null ? null : String(row.contact),
    category: row.category === "partnership" ? "partnership" : "issue",
    createdAt: String(row.createdAt),
  }));
}

// 「可比價」組合：同款商品在兩家代理商各一筆，一組只回傳一次（listing_id < matched_listing_id）
export interface ComparablePair {
  a: StoredListing;
  b: StoredListing;
  score: number;
}

export async function getComparablePairs(
  database: Db,
  limit = 24,
): Promise<ComparablePair[]> {
  // 單一 JOIN 一次取齊兩邊商品：先前是每組各查 2 次，跨區往返各 ~110ms，
  // 13 組就要 2.9 秒，是首頁最大的延遲來源
  const result = await database.execute(
    `SELECT m.score AS score, ${selectList(SUMMARY_FIELDS, "a", "a_")}, ${selectList(SUMMARY_FIELDS, "b", "b_")}
     FROM listing_matches m
     JOIN listings a ON a.id = m.listing_id
     JOIN listings b ON b.id = m.matched_listing_id
     WHERE m.listing_id < m.matched_listing_id
       AND a.review_status = 'approved' AND b.review_status = 'approved'
       AND a.content_rating = 'general' AND b.content_rating = 'general'
       -- 只比全款：任一邊只有訂金（全款未知）就不列入可比價
       AND a.full_price IS NOT NULL AND b.full_price IS NOT NULL
       -- 只取同一組的：首頁寫的省多少，點進商品頁要對得起來
       AND COALESCE(a.group_lead_id, a.id) = COALESCE(b.group_lead_id, b.id)
     -- 首頁只放買得到、而且真的有價差的（pickSavingsPairs），所以先取這些；
     -- 只照分數排的話，前幾百名全是價格一模一樣的，挑不出有得省的
     ORDER BY (${["a", "b"].map((t) => `${t}.stock_status <> 'sold_out' AND ${t}.name !~ '${UNAVAILABLE_PATTERN}'`).join(" AND ")}) DESC,
              (GREATEST(a.full_price, b.full_price) <= 1.6 * LEAST(a.full_price, b.full_price)) DESC,
              ABS(a.full_price - b.full_price) DESC, m.score DESC
     LIMIT ${Math.max(1, Math.floor(limit))}`,
  );

  return result.rows.map((raw) => {
    const row = raw as unknown as Record<string, unknown>;
    const side = (prefix: string) => {
      const picked: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(row)) {
        if (key.startsWith(`${prefix}_`)) picked[key.slice(prefix.length + 1)] = value;
      }
      return rowToListing({ ...picked, description: null });
    };
    return { a: side("a"), b: side("b"), score: Number(row.score) };
  });
}

// 價格快照：首次見到或價格/庫存變動時記一筆（走勢圖資料來源）
export interface PriceSnapshot {
  price: number;
  stockStatus: StockStatus;
  recordedAt: string;
}

// 只記全款價（basis='full'）：全款未知的商品不記，舊的 legacy 快照不參與「是否變動」的比較
export async function recordPriceSnapshots(database: Db): Promise<number> {
  const result = await database.execute({
    sql: `INSERT INTO price_history (listing_id, price, stock_status, recorded_at, basis)
          SELECT l.id, l.full_price, l.stock_status, :now, 'full'
          FROM listings l
          LEFT JOIN (
            SELECT h1.listing_id, h1.price, h1.stock_status
            FROM price_history h1
            WHERE h1.id = (SELECT MAX(h2.id) FROM price_history h2
                           WHERE h2.listing_id = h1.listing_id AND h2.basis = 'full')
          ) last ON last.listing_id = l.id
          WHERE l.review_status != 'hidden'
            AND l.full_price IS NOT NULL
            AND (last.listing_id IS NULL
                 OR last.price != l.full_price
                 OR last.stock_status != l.stock_status)`,
    args: { now: new Date().toISOString() },
  });
  return Number(result.rowsAffected ?? 0);
}

export async function getPriceHistory(
  database: Db,
  listingId: number,
): Promise<PriceSnapshot[]> {
  const result = await database.execute({
    sql: `SELECT price, stock_status AS "stockStatus", recorded_at AS "recordedAt"
          FROM price_history WHERE listing_id = :listingId AND basis = 'full' ORDER BY id`,
    args: { listingId },
  });
  return result.rows.map((row) => ({
    price: Number(row.price),
    stockStatus: row.stockStatus as StockStatus,
    recordedAt: String(row.recordedAt),
  }));
}

// 全目錄回填進度：各代理商「全站商品總數」（回填腳本每晚更新），
// 搭配 listings 的實際入庫數就能算完成率
export interface BackfillProgress {
  distributor: string;
  siteTotal: number;
  updatedAt: string;
}

// 補抓時判定不收錄的網址。90 天後失效，店家把賣場改成一般商品時會再被看一次。
export async function getBackfillSkippedUrls(database: Db): Promise<Set<string>> {
  const cutoff = new Date(Date.now() - 90 * 86400_000).toISOString();
  const result = await database.execute({
    sql: "SELECT source_url FROM backfill_skipped WHERE skipped_at >= :cutoff",
    args: { cutoff },
  });
  return new Set(result.rows.map((row) => normalizeSourceUrl(String(row.source_url))));
}

export async function markBackfillSkipped(
  database: Db,
  distributor: string,
  sourceUrl: string,
): Promise<void> {
  await database.execute({
    sql: `INSERT INTO backfill_skipped (source_url, distributor, skipped_at)
          VALUES (:sourceUrl, :distributor, :skippedAt)
          ON CONFLICT(source_url) DO UPDATE SET skipped_at = excluded.skipped_at`,
    args: { sourceUrl: normalizeSourceUrl(sourceUrl), distributor, skippedAt: new Date().toISOString() },
  });
}

export async function upsertBackfillProgress(
  database: Db,
  distributor: string,
  siteTotal: number,
): Promise<void> {
  await database.execute({
    sql: `INSERT INTO backfill_progress (distributor, site_total, updated_at)
          VALUES (:distributor, :siteTotal, :updatedAt)
          ON CONFLICT(distributor) DO UPDATE SET
            site_total = excluded.site_total,
            updated_at = excluded.updated_at`,
    args: { distributor, siteTotal, updatedAt: new Date().toISOString() },
  });
}

export async function listBackfillProgress(database: Db): Promise<BackfillProgress[]> {
  const result = await database.execute(
    `SELECT distributor, site_total AS "siteTotal", updated_at AS "updatedAt" FROM backfill_progress ORDER BY distributor`,
  );
  return result.rows.map((row) => ({
    distributor: String(row.distributor),
    siteTotal: Number(row.siteTotal),
    updatedAt: String(row.updatedAt),
  }));
}

// ── 訪客統計 ──────────────────────────────────────────────
// 日期一律用台北時間的 YYYY-MM-DD
export function taipeiDay(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// 最近 N 天每件商品的瀏覽數（熱門分數用）
export async function getRecentViews(database: Db, days = 30, now: Date = new Date()): Promise<Map<number, number>> {
  const since = taipeiDay(new Date(now.getTime() - days * 24 * 60 * 60 * 1000));
  const result = await database.execute({
    sql: "SELECT listing_id, SUM(views) AS n FROM item_views WHERE day >= ? GROUP BY listing_id",
    args: [since],
  });
  return new Map(result.rows.map((row) => [Number(row.listing_id), Number(row.n)]));
}

export interface ViewStats {
  today: number;
  last7: number;
  last30: number;
  daily: { day: string; views: number }[];
  top: { id: number; name: string; views: number }[];
}

export async function getViewStats(database: Db, now: Date = new Date()): Promise<ViewStats> {
  const dayOffset = (n: number) => taipeiDay(new Date(now.getTime() - n * 24 * 60 * 60 * 1000));
  const [daily, top] = await database.batch([
    { sql: "SELECT day, SUM(views) AS n FROM item_views WHERE day >= ? GROUP BY day ORDER BY day DESC", args: [dayOffset(29)] },
    {
      sql: `SELECT l.id, l.name, SUM(v.views) AS n FROM item_views v JOIN listings l ON l.id = v.listing_id
            WHERE v.day >= ? GROUP BY l.id, l.name ORDER BY n DESC, l.id LIMIT 10`,
      args: [dayOffset(6)],
    },
  ]);
  const days = daily.rows.map((row) => ({ day: String(row.day), views: Number(row.n) }));
  const sum = (since: string) => days.filter((d) => d.day >= since).reduce((s, d) => s + d.views, 0);
  return {
    today: sum(dayOffset(0)),
    last7: sum(dayOffset(6)),
    last30: sum(dayOffset(29)),
    daily: days.slice(0, 14),
    top: top.rows.map((row) => ({ id: Number(row.id), name: String(row.name), views: Number(row.n) })),
  };
}

// 收藏清單：依 id 取公開商品（未公開或已不存在的 id 直接略過）
export async function getListingsByIds(database: Db, ids: number[]): Promise<ListingSummary[]> {
  if (ids.length === 0) return [];
  const result = await database.execute({
    sql: `SELECT ${SUMMARY_COLUMNS} FROM listings
          WHERE review_status = 'approved' AND id IN (${ids.map(() => "?").join(", ")})`,
    args: ids,
  });
  const byId = new Map(result.rows.map(rowToSummary).map((l) => [l.id, l]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export interface ListingCounts {
  total: number;
  pending: number;
  home: number; // 已審核一般分級＝首頁看得到
  zones: number; // 已審核性感系／18+
}

// 後台統計專用：在資料庫裡分組計數。
// 全量回填後約 4 萬件，整表載入再計數要 40 秒以上，會超過 Vercel 執行時限而崩潰。
export async function getListingCounts(database: Db): Promise<Map<string, ListingCounts>> {
  const result = await database.execute(
    `SELECT distributor,
            COUNT(*) AS total,
            COUNT(*) FILTER (WHERE review_status = 'pending') AS pending,
            COUNT(*) FILTER (WHERE review_status = 'approved' AND content_rating = 'general') AS home,
            COUNT(*) FILTER (WHERE review_status = 'approved' AND content_rating != 'general') AS zones
     FROM listings
     GROUP BY distributor`,
  );
  return new Map(
    result.rows.map((row) => [
      String(row.distributor),
      {
        total: Number(row.total),
        pending: Number(row.pending ?? 0),
        home: Number(row.home ?? 0),
        zones: Number(row.zones ?? 0),
      },
    ]),
  );
}

// ── 看圖審核（scripts/review-images.ts）──────────────────────────────

export interface ImageReviewTarget {
  id: number;
  // 品名：判斷是不是兒童角色、名稱有沒有寫明 R18（lib/rerate.ts）
  name: string;
  imageUrl: string;
  reviewStatus: ReviewStatus;
}

// 同一張圖連續看不了這麼多次就先放棄（每晚一次，約等於連壞五天）
export const IMAGE_REVIEW_MAX_FAILURES = 5;
// 放棄之後隔這麼多天再給一次機會：圖床修好了會自己恢復，不需要人工去撈
const IMAGE_REVIEW_RETRY_DAYS = 30;

// 從沒看成過這張圖（新商品、店家換了圖、上次失敗）
const NEEDS_REVIEW = `(image_reviewed_at IS NULL OR image_review_url IS DISTINCT FROM image_url)`;
// 上次看失敗：有嘗試時間、沒有看過的網址
const LAST_TRY_FAILED = `(image_reviewed_at IS NOT NULL AND image_review_url IS NULL)`;
// 失敗次數記在 image_scores 的 JSON 裡（fail＝次數、failUrl＝哪張圖），不必為此加欄位；換了圖就重新計算。
// CASE 保證只有失敗過的列才會解析 JSON
const GAVE_UP = `(CASE WHEN ${LAST_TRY_FAILED} AND image_scores LIKE '%"fail"%'
                       THEN (image_scores::jsonb->>'fail')::int >= ${IMAGE_REVIEW_MAX_FAILURES}
                            AND image_scores::jsonb->>'failUrl' = image_url
                       ELSE FALSE END)`;
// 分數是舊版（少了後來才加的標籤），要用同一張圖重看一次。版本寫在 JSON 裡（lib/image-review.ts 的 SCORES_VERSION）
const OUTDATED = `(image_review_url = image_url AND image_scores IS NOT NULL
                   AND image_scores !~ '"v": ?${SCORES_VERSION}[,}]')`;

function retryCutoff(now: string): string {
  return new Date(Date.parse(now) - IMAGE_REVIEW_RETRY_DAYS * 86_400_000).toISOString();
}

// 要看圖的商品，依急迫程度：
//   1. 沒看過的（待審的最前面——訪客還看不到；其次是熱門的公開商品）
//   2. 店家換了圖的
//   3. 上次看失敗的（排在後面，免得每次都卡在同一批壞圖）
//   4. 分數是舊版的既有商品：18+ 與性感系優先，其次是一般區風險較高的。
//      永遠排在新商品之後，而且只有 includeOutdated 才會拿出來（每晚的上限由呼叫端控制）
// 隱藏的不看：本來就不公開
// shard：同時開好幾個審核程式時各看各的（id 除以 of 的餘數等於 index），不會重複看同一張
// startedAt：這次執行的開始時間；這之後才失敗的不會再拿出來，免得同一批壞圖佔滿佇列
export async function selectImageReviewQueue(
  database: Db,
  limit: number,
  shard: { index: number; of: number } = { index: 0, of: 1 },
  options: { includeOutdated?: boolean; startedAt?: string } = {},
): Promise<ImageReviewTarget[]> {
  const startedAt = options.startedAt ?? new Date().toISOString();
  const wanted = options.includeOutdated ? `(${NEEDS_REVIEW} OR ${OUTDATED})` : NEEDS_REVIEW;
  const result = await database.execute({
    sql: `SELECT id, name, "imageUrl", "reviewStatus" FROM (
            SELECT id, name, image_url AS "imageUrl", review_status AS "reviewStatus", popularity, content_rating,
                   CASE WHEN image_reviewed_at IS NULL THEN 0
                        WHEN ${OUTDATED} THEN 3
                        WHEN ${LAST_TRY_FAILED} THEN 2
                        ELSE 1 END AS tier,
                   CASE WHEN ${OUTDATED} AND image_scores LIKE '%"r"%'
                        THEN (image_scores::jsonb->'r'->>2)::float8 + (image_scores::jsonb->'r'->>3)::float8
                        ELSE 0 END AS risk
            FROM listings
            WHERE image_url IS NOT NULL AND review_status <> 'hidden'
              AND id % ${Math.max(1, Math.floor(shard.of))} = ${Math.max(0, Math.floor(shard.index))}
              AND ${wanted}
              AND NOT (${LAST_TRY_FAILED} AND image_reviewed_at >= :startedAt)
              AND NOT (${GAVE_UP} AND image_reviewed_at >= :cutoff)
          ) q
          ORDER BY tier,
                   ("reviewStatus" = 'pending') DESC,
                   CASE WHEN tier = 3 AND content_rating <> 'general' THEN 0 ELSE 1 END,
                   risk DESC, popularity DESC, id
          LIMIT :limit`,
    args: { startedAt, cutoff: retryCutoff(startedAt), limit },
  });
  return result.rows.map((row) => ({
    id: Number(row.id),
    name: String(row.name),
    imageUrl: String(row.imageUrl),
    reviewStatus: String(row.reviewStatus) as ReviewStatus,
  }));
}

/** 還沒看成的商品數（新商品、換圖、失敗待重試；已放棄的不算） */
export async function countImageReviewQueue(database: Db): Promise<number> {
  const result = await database.execute({
    sql: `SELECT COUNT(*) AS n FROM listings
          WHERE image_url IS NOT NULL AND review_status <> 'hidden'
            AND ${NEEDS_REVIEW}
            AND NOT (${GAVE_UP} AND image_reviewed_at >= :cutoff)`,
    args: { cutoff: retryCutoff(new Date().toISOString()) },
  });
  return Number(result.rows[0].n);
}

/** 分數是舊版、等著補新標籤的既有商品數 */
export async function countOutdatedImageScores(database: Db): Promise<number> {
  const result = await database.execute(
    `SELECT COUNT(*) AS n FROM listings
     WHERE image_url IS NOT NULL AND review_status <> 'hidden' AND ${OUTDATED}`,
  );
  return Number(result.rows[0].n);
}

// 寫入一件商品的看圖結果，並據此定案：
// - 分級＝目前分級與看圖結果取較嚴格者。人工標過的也一樣：只會被升級，永遠不會被降級
// - 待審的放行；人工下架的（rating_source=manual 而且不是公開中）分級與狀態都不動
// - imageRating 是 blocked（兒童外觀的成人圖）→ 直接隱藏，不收錄。站長人工放行過的不自動隱藏，改放 18+
// - 分級變了或被隱藏的話退出原本的同款分組（同組必須同分級），下次整理會重新分組
// imageRating 傳 null＝圖片已經不存在（404），沒有東西可看，照名稱分級放行；
// 但同一張圖以前看過的話保留當時的結果——圖床一時 404 不該讓 18+ 商品掉回一般區
export async function applyImageReview(
  database: Db,
  review: { id: number; imageUrl: string; imageRating: ImageRating | null; scores: string | null; now: string },
): Promise<void> {
  const next = `(CASE WHEN rating_source = 'manual' AND review_status <> 'approved' THEN content_rating
                      ELSE ${stricterRatingSql("content_rating", ":imageRating")} END)`;
  const blocked = `(rating_source <> 'manual' AND :imageRating IS NOT DISTINCT FROM 'blocked')`;
  const leaves = `(${blocked} OR ${next} <> content_rating)`;
  const keepsOld = `(:imageRating::text IS NULL AND image_review_url = :imageUrl AND image_scores IS NOT NULL)`;
  await database.execute({
    sql: `UPDATE listings SET
            group_lead_id = CASE WHEN ${leaves} THEN NULL ELSE group_lead_id END,
            group_sellers = CASE WHEN ${leaves} THEN 1 ELSE group_sellers END,
            group_min_price = CASE WHEN ${leaves} THEN NULL ELSE group_min_price END,
            content_rating = ${next},
            review_status = CASE WHEN ${blocked} THEN 'hidden'
                                 WHEN review_status = 'pending' AND rating_source <> 'manual' THEN 'approved'
                                 ELSE review_status END,
            image_rating = CASE WHEN ${keepsOld} THEN image_rating ELSE :imageRating END,
            image_reviewed_at = :now,
            image_review_url = :imageUrl,
            -- 保留舊結果時也標成目前版本，否則會每晚重試一張不存在的圖
            image_scores = CASE WHEN ${keepsOld}
                                THEN (image_scores::jsonb || '{"v":${SCORES_VERSION},"gone":1}'::jsonb)::text
                                ELSE :scores END
          WHERE id = :id`,
    args: { id: review.id, imageRating: review.imageRating, now: review.now, imageUrl: review.imageUrl, scores: review.scores },
  });
  await releaseGroupMembers(database, [review.id]);
}

// 這些商品原本是某組的代表、現在分級變了或被隱藏：組員也要退出，否則會指向一個不同分級（或看不到）的代表
async function releaseGroupMembers(database: Queryable, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await database.execute({
    sql: `UPDATE listings AS m SET group_lead_id = NULL, group_sellers = 1, group_min_price = NULL
          FROM listings AS lead
          WHERE m.group_lead_id = lead.id AND m.id <> lead.id AND lead.id IN (${ids.map(() => "?").join(", ")})
            AND (m.content_rating <> lead.content_rating OR lead.review_status = 'hidden')`,
    args: ids,
  });
}

// ── 重算分級（scripts/rerate.ts 與每晚整理）──────────────────────────

const RERATE_COLUMNS = `id, name, content_rating AS "contentRating", rating_source AS "ratingSource",
  review_status AS "reviewStatus", image_rating AS "imageRating", image_scores AS "imageScores"`;

function toRerateRow(row: Record<string, unknown>): RerateRow {
  return {
    id: Number(row.id),
    name: String(row.name),
    contentRating: String(row.contentRating) as ContentRating,
    ratingSource: String(row.ratingSource),
    reviewStatus: String(row.reviewStatus),
    imageRating: row.imageRating === null ? null : (String(row.imageRating) as ImageRating),
    imageScores: row.imageScores === null ? null : String(row.imageScores),
  };
}

function toPair(row: Record<string, unknown>): RatingPair {
  return { a: Number(row.a), b: Number(row.b) };
}

/** 重算分級需要的全部資料。分批讀，免得一次回應太大 */
export async function getRerateInput(database: Db): Promise<{ rows: RerateRow[]; pairs: RatingPair[] }> {
  const rows: RerateRow[] = [];
  for (let after = 0; ; ) {
    const chunk = (
      await database.execute({
        sql: `SELECT ${RERATE_COLUMNS} FROM listings WHERE id > ? ORDER BY id LIMIT 10000`,
        args: [after],
      })
    ).rows.map(toRerateRow);
    if (chunk.length === 0) break;
    rows.push(...chunk);
    after = chunk[chunk.length - 1].id;
  }
  const pairs = await database.execute({
    sql: `SELECT listing_id AS a, matched_listing_id AS b FROM listing_matches WHERE score >= ?`,
    args: [SAME_ITEM_SCORE],
  });
  return { rows, pairs: pairs.rows.map(toPair) };
}

/** 寫入重算結果。分級變了或被隱藏的退出原本的同款分組，下次整理會重新分組 */
export async function applyRerates(database: Db, changes: RerateChange[]): Promise<number> {
  for (let i = 0; i < changes.length; i += 500) {
    const chunk = changes.slice(i, i + 500);
    await database.transaction(async (tx) => {
      await tx.execute({
        sql: `UPDATE listings AS l SET
                group_lead_id = CASE WHEN c.leaves = 1 THEN NULL ELSE l.group_lead_id END,
                group_sellers = CASE WHEN c.leaves = 1 THEN 1 ELSE l.group_sellers END,
                group_min_price = CASE WHEN c.leaves = 1 THEN NULL ELSE l.group_min_price END,
                content_rating = c.rating,
                image_rating = c.image_rating,
                review_status = CASE WHEN c.hide = 1 THEN 'hidden' ELSE l.review_status END
              FROM (VALUES ${chunk.map(() => "(?::int, ?::text, ?::text, ?::int, ?::int)").join(", ")})
                AS c(id, rating, image_rating, hide, leaves)
              WHERE l.id = c.id`,
        args: chunk.flatMap((c) => [
          c.id, c.rating, c.imageRating, c.hide ? 1 : 0, c.hide || c.rating !== c.previousRating ? 1 : 0,
        ]),
      });
      await releaseGroupMembers(tx, chunk.map((c) => c.id));
    });
  }
  return changes.length;
}

// 每晚整理時呼叫：配對表重建之後、同款分組之前。
// 同一隻公仔在不同店的圖，分數常落在門檻兩側，結果一家在性感系、一家在首頁。這裡取最嚴格者（只升不降、只傳一層）。
// 只讀「配對兩邊分級不同」的商品，平常幾百件，不會每晚把全部分數從資料庫搬出來。
// 順便確保不收錄的（blocked）仍是隱藏：重抓商品時狀態可能被改回來
export async function propagateMatchedRatings(database: Db): Promise<{ raised: number; hidden: number }> {
  const rehidden = await hideBlockedListings(database);
  const pairs = (
    await database.execute({
      sql: `SELECT m.listing_id AS a, m.matched_listing_id AS b
            FROM listing_matches m
            JOIN listings x ON x.id = m.listing_id
            JOIN listings y ON y.id = m.matched_listing_id
            WHERE m.score >= ?
              AND (x.content_rating <> y.content_rating
                   OR (COALESCE(x.image_rating, '') = 'blocked') <> (COALESCE(y.image_rating, '') = 'blocked'))`,
      args: [SAME_ITEM_SCORE],
    })
  ).rows.map(toPair);
  const ids = [...new Set(pairs.flatMap((p) => [p.a, p.b]))];
  const rows: RerateRow[] = [];
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    const result = await database.execute({
      sql: `SELECT ${RERATE_COLUMNS} FROM listings WHERE id IN (${chunk.map(() => "?").join(", ")})`,
      args: chunk,
    });
    rows.push(...result.rows.map(toRerateRow));
  }
  const changes = computeRerates(rows, pairs, { raiseOnly: true });
  await applyRerates(database, changes);
  return { raised: changes.length, hidden: rehidden + changes.filter((c) => c.hide).length };
}

/** 把這些商品標成不收錄並隱藏（品名寫明是兒童角色的成人向商品）；站長人工處理過的不動。回傳實際隱藏了幾件 */
export async function blockListings(database: Db, ids: number[]): Promise<number> {
  let blocked = 0;
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    const result = await database.execute({
      sql: `UPDATE listings SET image_rating = 'blocked', content_rating = 'adult', review_status = 'hidden',
              group_lead_id = NULL, group_sellers = 1, group_min_price = NULL
            WHERE rating_source <> 'manual' AND id IN (${chunk.map(() => "?").join(", ")})
            RETURNING id`,
      args: chunk,
    });
    await releaseGroupMembers(database, result.rows.map((r) => Number(r.id)));
    blocked += result.rows.length;
  }
  return blocked;
}

/** 判定為不收錄（blocked）的一律隱藏；站長人工放行過的除外 */
export async function hideBlockedListings(database: Db): Promise<number> {
  const result = await database.execute(
    `UPDATE listings SET review_status = 'hidden'
     WHERE image_rating = 'blocked' AND review_status <> 'hidden' AND rating_source <> 'manual'
     RETURNING id`,
  );
  await releaseGroupMembers(database, result.rows.map((r) => Number(r.id)));
  return result.rows.length;
}

// 沒有圖片的待審商品：頁面上不會顯示任何圖，沒有東西需要看，照名稱分級直接放行
export async function approveImagelessPending(database: Db): Promise<number> {
  const result = await database.execute(
    `UPDATE listings SET review_status = 'approved'
     WHERE review_status = 'pending' AND rating_source <> 'manual' AND image_url IS NULL
     RETURNING id`,
  );
  return result.rows.length;
}

// 這次沒看成（圖床逾時、格式讀不了）：記下嘗試時間與失敗次數，讓它排到佇列後面、下次再試；
// 同一張圖失敗滿 IMAGE_REVIEW_MAX_FAILURES 次就不再每晚重試。原本的分數留著（重算分級時還用得到）
export async function markImageReviewFailed(database: Db, id: number, now: string): Promise<void> {
  await database.execute({
    sql: `UPDATE listings SET
            image_reviewed_at = :now,
            image_review_url = NULL,
            image_scores = (COALESCE(image_scores, '{}')::jsonb || jsonb_build_object(
              'fail', CASE WHEN COALESCE(image_scores, '{}')::jsonb->>'failUrl' = image_url
                           THEN COALESCE((COALESCE(image_scores, '{}')::jsonb->>'fail')::int, 0) + 1
                           ELSE 1 END,
              'failUrl', image_url))::text
          WHERE id = :id`,
    args: { id, now },
  });
}
