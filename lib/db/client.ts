import { createClient, type Client } from "@libsql/client";
import fs from "node:fs";
import path from "node:path";
import { seriesRankSql, type ContentRating } from "../matching";
import { PLACEHOLDER_PRICES, type ProductVariant } from "../scrapers/types";
import { SCHEMA_SQL } from "./schema";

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
}

export interface StoredListing extends Listing {
  id: number;
}

// 既有資料庫補欄位（SQLite 沒有 ADD COLUMN IF NOT EXISTS）
async function migrate(client: Client): Promise<void> {
  const info = await client.execute("PRAGMA table_info(listings)");
  const columns = new Set(info.rows.map((row) => String(row.name)));
  if (!columns.has("series")) {
    await client.execute("ALTER TABLE listings ADD COLUMN series TEXT");
  }
  if (!columns.has("content_rating")) {
    await client.execute(
      "ALTER TABLE listings ADD COLUMN content_rating TEXT NOT NULL DEFAULT 'general'",
    );
    // 舊版用 is_adult 布林欄位：升級當下把既有成人標記搬過來（舊欄位留著不再使用）
    if (columns.has("is_adult")) {
      await client.execute(
        "UPDATE listings SET content_rating = 'adult' WHERE is_adult = 1",
      );
    }
  }
  if (!columns.has("rating_source")) {
    await client.execute(
      "ALTER TABLE listings ADD COLUMN rating_source TEXT NOT NULL DEFAULT 'auto'",
    );
  }
  if (!columns.has("description")) {
    await client.execute("ALTER TABLE listings ADD COLUMN description TEXT");
  }
  if (!columns.has("is_featured")) {
    await client.execute(
      "ALTER TABLE listings ADD COLUMN is_featured INTEGER NOT NULL DEFAULT 0",
    );
  }
  if (!columns.has("variants_json")) {
    await client.execute("ALTER TABLE listings ADD COLUMN variants_json TEXT");
  }
  const fb = await client.execute("PRAGMA table_info(feedback)");
  const fbCols = new Set(fb.rows.map((row) => String(row.name)));
  if (fbCols.size > 0 && !fbCols.has("category")) {
    await client.execute(
      "ALTER TABLE feedback ADD COLUMN category TEXT NOT NULL DEFAULT 'issue'",
    );
  }
  if (!columns.has("review_status")) {
    // 既有商品都已人工看圖過 → approved
    await client.execute(
      "ALTER TABLE listings ADD COLUMN review_status TEXT NOT NULL DEFAULT 'approved'",
    );
  }
  // 公開列表一律以「已審核＋分級」篩選：沒有這個索引，每次查詢都要掃過整張表（含待審數萬列）。
  // 放在補欄位之後而不是 SCHEMA_SQL：舊資料庫要先補上 review_status 等欄位才能建索引
  await client.execute(
    "CREATE INDEX IF NOT EXISTS idx_listings_visible ON listings (review_status, content_rating, scraped_at)",
  );
}

export async function createDb(url: string, authToken?: string): Promise<Client> {
  if (url.startsWith("file:")) {
    const filePath = url.slice("file:".length);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }

  const client = createClient({ url, authToken });
  await ensureSchema(client);
  return client;
}

// Turso 免費額度用完時一切寫入都被擋，連 CREATE TABLE IF NOT EXISTS 也是（2026-11-08 實測）：
// 資料表已存在就略過建表、照常提供讀取，否則網站每次冷啟動都直接失敗
const writeBlockedClients = new WeakSet<Client>();

/** 這個連線在建表時就被 Turso 擋下寫入（額度用完）：爬蟲腳本據此直接失敗，不白跑 */
export function isWriteBlocked(client: Client): boolean {
  return writeBlockedClients.has(client);
}

export async function ensureSchema(client: Client): Promise<void> {
  try {
    await client.executeMultiple(SCHEMA_SQL);
    await migrate(client);
  } catch (err) {
    if ((err as { code?: string } | null)?.code !== "BLOCKED") throw err;
    const existing = await client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'listings'",
    );
    if (existing.rows.length === 0) throw err;
    writeBlockedClients.add(client);
    console.warn("資料庫寫入被擋（額度用完），略過建表與升級，以唯讀模式繼續");
  }
}

let defaultDb: Promise<Client> | null = null;

export function getDb(): Promise<Client> {
  if (!defaultDb) {
    // 環境變數值可能在貼上時夾帶換行/空白（URL 和 JWT token 本身不含空白），一律清除
    const url = process.env.TURSO_DATABASE_URL?.replace(/\s+/g, "") || "file:data/gk.db";
    const authToken = process.env.TURSO_AUTH_TOKEN?.replace(/\s+/g, "") || undefined;
    defaultDb = createDb(url, authToken);
    // 失敗的 Promise 不能快取，否則一次暫時性斷線會讓之後每個請求都永久失敗
    defaultDb.catch(() => {
      defaultDb = null;
    });
  }
  return defaultDb;
}

const LISTING_COLUMNS = `id, distributor, name, price, currency,
  stock_status AS stockStatus, source_url AS sourceUrl, image_url AS imageUrl,
  scraped_at AS scrapedAt, series, content_rating AS contentRating,
  rating_source AS ratingSource, description, is_featured AS isFeatured,
  variants_json AS variantsJson, review_status AS reviewStatus`;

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
  };
}

export async function upsertListing(database: Client, listing: Listing): Promise<void> {
  await database.execute({
    sql: `INSERT INTO listings (distributor, name, price, currency, stock_status, source_url, image_url, scraped_at, series, content_rating, rating_source, description, is_featured, variants_json, review_status)
          VALUES (:distributor, :name, :price, :currency, :stockStatus, :sourceUrl, :imageUrl, :scrapedAt, :series, :contentRating, :ratingSource, :description, :isFeatured, :variantsJson, :reviewStatus)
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
            content_rating = CASE WHEN listings.rating_source = 'manual'
                                  THEN listings.content_rating
                                  ELSE excluded.content_rating END,
            rating_source = CASE WHEN listings.rating_source = 'manual'
                                 THEN 'manual'
                                 ELSE excluded.rating_source END,
            -- 審核結果重抓時不動，只有「有沒有真實售價」會改變狀態：
            -- 變成佔位價 → 隱藏；隱藏中的商品抓到真實價格 → 照新商品的規則重新待審
            review_status = CASE WHEN excluded.review_status = 'hidden' THEN 'hidden'
                                 WHEN listings.review_status = 'hidden' THEN excluded.review_status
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
    },
  });
}

export async function getAllListings(database: Client): Promise<StoredListing[]> {
  const result = await database.execute(
    `SELECT ${LISTING_COLUMNS} FROM listings ORDER BY scraped_at DESC`,
  );
  return result.rows.map((row) => rowToListing(row as unknown as Record<string, unknown>));
}

// 列表頁專用：省略 description（單筆可達 600 字，整站列表會多傳數十 MB）
export type ListingSummary = Omit<StoredListing, "description">;

const SUMMARY_COLUMNS = `id, distributor, name, price, currency,
  stock_status AS stockStatus, source_url AS sourceUrl, image_url AS imageUrl,
  scraped_at AS scrapedAt, series, content_rating AS contentRating,
  rating_source AS ratingSource, is_featured AS isFeatured,
  variants_json AS variantsJson, review_status AS reviewStatus`;

export async function getListingsSummary(database: Client): Promise<ListingSummary[]> {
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
  database: Client,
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

// 「熱門優先」＝精選置頂 → 熱門作品 → 高價；最後補 id 讓同分商品順序固定，翻頁才不會重複或漏掉
function popularOrder(): { sql: string; args: string[] } {
  const rank = seriesRankSql();
  return { sql: `is_featured DESC, ${rank.sql} ASC, price DESC, id DESC`, args: rank.args };
}

export type ListingSort = "popular" | "newest";

export interface ListingsQuery {
  contentRating: ContentRating;
  q: string;
  distributor: string;
  stock: StockStatus | "";
  series: string;
  sort: ListingSort;
  offset: number;
  limit: number;
}

// 搜尋字裡的 % _ \ 要當字面比對（例如「1/4 100%」），不能變成萬用字元
function likeContains(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// 列表分頁：篩選、排序、分頁都交給資料庫，瀏覽器每次只拿一頁
// （原本整包送出全部商品，4 萬件時約 27 MB）
// countTotal＝false：「載入更多」不需要總數（第一頁已經給過），少掃一次整張表
export async function queryListingsPage(
  database: Client,
  query: ListingsQuery,
  countTotal?: true,
): Promise<{ items: ListingSummary[]; total: number }>;
export async function queryListingsPage(
  database: Client,
  query: ListingsQuery,
  countTotal: boolean,
): Promise<{ items: ListingSummary[]; total: number | null }>;
export async function queryListingsPage(
  database: Client,
  query: ListingsQuery,
  countTotal = true,
): Promise<{ items: ListingSummary[]; total: number | null }> {
  const where = ["review_status = 'approved'", "content_rating = ?"];
  const whereArgs: (string | number)[] = [query.contentRating];
  if (query.q) {
    where.push("name LIKE ? ESCAPE '\\'");
    whereArgs.push(likeContains(query.q));
  }
  if (query.distributor) {
    where.push("distributor = ?");
    whereArgs.push(query.distributor);
  }
  if (query.stock) {
    where.push("stock_status = ?");
    whereArgs.push(query.stock);
  }
  if (query.series) {
    where.push("series = ?");
    whereArgs.push(query.series);
  }
  const whereSql = where.join(" AND ");
  const order =
    query.sort === "newest"
      ? { sql: "scraped_at DESC, id DESC", args: [] as string[] }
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
    "read",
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
  database: Client,
  contentRating: ContentRating,
): Promise<ListingFacets> {
  const visible = "review_status = 'approved' AND content_rating = ?";
  const [summary, distributors, stock, series] = await database.batch(
    [
      { sql: `SELECT COUNT(*) AS n, MAX(scraped_at) AS last FROM listings WHERE ${visible}`, args: [contentRating] },
      { sql: `SELECT distributor AS k, COUNT(*) AS n FROM listings WHERE ${visible} GROUP BY distributor ORDER BY distributor`, args: [contentRating] },
      { sql: `SELECT stock_status AS k, COUNT(*) AS n FROM listings WHERE ${visible} GROUP BY stock_status`, args: [contentRating] },
      { sql: `SELECT series AS k, COUNT(*) AS n FROM listings WHERE ${visible} AND series IS NOT NULL GROUP BY series ORDER BY n DESC, series`, args: [contentRating] },
    ],
    "read",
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

// 首頁區塊（精選、最新、背景圖）：各自只取幾件，不再為了這幾件載入全部商品
export interface HomeSections {
  featured: ListingSummary[];
  newest: ListingSummary[];
  backdropImages: string[];
}

const HOME_SECTION_SIZE = 12;
const BACKDROP_COUNT = 2;

export async function getHomeSections(
  database: Client,
  iconicCharacters: string[],
): Promise<HomeSections> {
  const visible = "review_status = 'approved' AND content_rating = 'general'";
  const order = popularOrder();
  const [featured, newest, ...candidates] = await database.batch(
    [
      {
        sql: `SELECT ${SUMMARY_COLUMNS} FROM listings WHERE ${visible} AND is_featured = 1
              ORDER BY ${order.sql} LIMIT ${HOME_SECTION_SIZE}`,
        args: order.args,
      },
      {
        sql: `SELECT ${SUMMARY_COLUMNS} FROM listings WHERE ${visible}
              ORDER BY scraped_at DESC, id DESC LIMIT ${HOME_SECTION_SIZE}`,
        args: [],
      },
      // 每個角色多取幾件備用：同一件商品名稱含兩個角色時，不能重複當背景
      ...iconicCharacters.map((character) => ({
        sql: `SELECT id, image_url AS imageUrl FROM listings
              WHERE ${visible} AND image_url IS NOT NULL AND name LIKE ? ESCAPE '\\'
              ORDER BY ${order.sql} LIMIT ${BACKDROP_COUNT + 1}`,
        args: [likeContains(character), ...order.args],
      })),
    ],
    "read",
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

  return {
    featured: featured.rows.map(rowToSummary),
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
  database: Client,
  limit = 2000,
): Promise<PendingReviewItem[]> {
  const result = await database.execute({
    sql: `SELECT id, name, distributor, price, image_url AS imageUrl,
                 content_rating AS contentRating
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
  database: Client,
  ids: number[],
  action: ReviewAction,
): Promise<number> {
  if (ids.length === 0) return 0;
  const placeholders = ids.map(() => "?").join(", ");
  const sqlByAction: Record<ReviewAction, string> = {
    approve: `UPDATE listings SET review_status = 'approved' WHERE id IN (${placeholders})`,
    hide: `UPDATE listings SET review_status = 'pending' WHERE id IN (${placeholders})`,
    suggestive: `UPDATE listings SET content_rating = 'suggestive', rating_source = 'manual',
                 review_status = 'approved' WHERE id IN (${placeholders})`,
    adult: `UPDATE listings SET content_rating = 'adult', rating_source = 'manual',
            review_status = 'approved' WHERE id IN (${placeholders})`,
    feature: `UPDATE listings SET is_featured = 1, review_status = 'approved'
              WHERE id IN (${placeholders})`,
    unfeature: `UPDATE listings SET is_featured = 0 WHERE id IN (${placeholders})`,
  };
  const result = await database.execute({ sql: sqlByAction[action], args: ids });
  return Number(result.rowsAffected ?? 0);
}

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
    sql: `SELECT listings.id AS id, distributor, name, price, currency,
            stock_status AS stockStatus, source_url AS sourceUrl, image_url AS imageUrl,
            scraped_at AS scrapedAt, series, content_rating AS contentRating,
            rating_source AS ratingSource, description,
            is_featured AS isFeatured, variants_json AS variantsJson,
            review_status AS reviewStatus, m.score AS score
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
  contentRating: ContentRating,
): Promise<void> {
  await database.execute({
    // 人工分級的列只更新作品欄位，分級不動
    sql: `UPDATE listings SET
            series = :series,
            content_rating = CASE WHEN rating_source = 'manual'
                                  THEN content_rating ELSE :contentRating END
          WHERE id = :id`,
    args: { id, series, contentRating },
  });
}

export async function setManualRating(
  database: Client,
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
  database: Client,
  id: number,
  price: number,
  variants: ProductVariant[] | null,
): Promise<void> {
  await database.execute({
    sql: "UPDATE listings SET price = :price, variants_json = :variantsJson WHERE id = :id",
    args: { id, price, variantsJson: variants ? JSON.stringify(variants) : null },
  });
}

// 把還掛著佔位價的商品全部隱藏；回傳這次新隱藏了幾件
export async function hidePlaceholderPrices(database: Client): Promise<number> {
  const result = await database.execute({
    sql: `UPDATE listings SET review_status = 'hidden'
          WHERE review_status != 'hidden'
            AND (NOT (price > 1) OR price IN (${PLACEHOLDER_PRICES.map(() => "?").join(", ")}))`,
    args: PLACEHOLDER_PRICES,
  });
  return Number(result.rowsAffected ?? 0);
}

export async function setReviewStatus(
  database: Client,
  id: number,
  reviewStatus: ReviewStatus,
): Promise<void> {
  await database.execute({
    sql: "UPDATE listings SET review_status = :reviewStatus WHERE id = :id",
    args: { id, reviewStatus },
  });
}

// 每個 INSERT 塞多列，避免幾千組配對變成幾千條語句（遠端 Turso 會非常慢）
const MATCH_INSERT_CHUNK = 100;
// 每次請求最多帶幾條 INSERT（100 條＝1 萬組配對，約 30 萬個參數）
const MATCH_STATEMENTS_PER_REQUEST = 100;

export async function setFeatured(
  database: Client,
  id: number,
  featured: boolean,
): Promise<void> {
  await database.execute({
    sql: "UPDATE listings SET is_featured = :featured WHERE id = :id",
    args: { id, featured: featured ? 1 : 0 },
  });
}

// 長時間純運算（全目錄配對約 20 秒）期間，連線池裡的閒置連線會被 Turso 關掉，
// 之後第一個請求以 UND_ERR_SOCKET 失敗、第二個就正常（2026-11-04 實測）。
// 只包整表重建這類可重複執行的寫入。
export async function retryOnStaleSocket<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    // 同一種「連線已死」也可能以 EPIPE／ECONNRESET 出現（2026-11-09 實測）
    const code = (err as { cause?: { code?: string } } | null)?.cause?.code;
    if (!["UND_ERR_SOCKET", "EPIPE", "ECONNRESET"].includes(code ?? "")) throw err;
    return await run();
  }
}

export async function replaceAllMatches(
  database: Client,
  pairs: { listingId: number; matchedListingId: number; score: number }[],
): Promise<{ written: number; deleted: number }> {
  // 只寫差異：每次全刪再全寫 22 萬組＝每天約 88 萬列寫入，2026-11-08 把 Turso 免費額度用完。
  // 讀取額度大得多，先整表讀回來比對
  const key = (a: number, b: number) => `${a}:${b}`;
  const existing = new Map<string, number>();
  const current = await database.execute(
    "SELECT listing_id, matched_listing_id, score FROM listing_matches",
  );
  for (const row of current.rows) {
    existing.set(key(Number(row.listing_id), Number(row.matched_listing_id)), Number(row.score));
  }

  // 同一組重複出現時以最後一筆為準（與舊的 INSERT OR REPLACE 行為相同）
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
            IN (VALUES ${chunk.map(() => "(?, ?)").join(", ")})`,
      args: chunk.flat(),
    });
  }
  for (let i = 0; i < toWrite.length; i += MATCH_INSERT_CHUNK) {
    const chunk = toWrite.slice(i, i + MATCH_INSERT_CHUNK);
    statements.push({
      sql: `INSERT OR REPLACE INTO listing_matches (listing_id, matched_listing_id, score)
            VALUES ${chunk.map(() => "(?, ?, ?)").join(", ")}`,
      args: chunk.flatMap((p) => [p.listingId, p.matchedListingId, p.score]),
    });
  }
  if (statements.length === 0) return { written: 0, deleted: 0 };

  // 同一個交易裡分多次送出：網站不會讀到寫到一半的中間狀態，
  // 單次請求也不會大到被 Turso 斷線（首次建立全目錄 21.5 萬組＝2000 多條 INSERT）
  const tx = await database.transaction("write");
  try {
    for (let i = 0; i < statements.length; i += MATCH_STATEMENTS_PER_REQUEST) {
      await tx.batch(statements.slice(i, i + MATCH_STATEMENTS_PER_REQUEST));
    }
    await tx.commit();
  } finally {
    tx.close();
  }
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
  database: Client,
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

export async function listFeedback(database: Client): Promise<FeedbackEntry[]> {
  const result = await database.execute(
    "SELECT id, message, contact, category, created_at AS createdAt FROM feedback ORDER BY id DESC",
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
  database: Client,
  limit = 24,
): Promise<ComparablePair[]> {
  // 單一 JOIN 一次取齊兩邊商品：先前是每組各查 2 次，跨區往返各 ~110ms，
  // 13 組就要 2.9 秒，是首頁最大的延遲來源
  const prefixed = (alias: string, suffix: string) =>
    SUMMARY_COLUMNS.split(",")
      .map((col) => {
        const trimmed = col.trim();
        const [expr, , named] = trimmed.split(/\s+AS\s+/i).length > 1
          ? [trimmed.split(/\s+AS\s+/i)[0], null, trimmed.split(/\s+AS\s+/i)[1]]
          : [trimmed, null, trimmed];
        return `${alias}.${expr} AS ${suffix}_${named}`;
      })
      .join(", ");

  const result = await database.execute(
    `SELECT m.score AS score, ${prefixed("a", "a")}, ${prefixed("b", "b")}
     FROM listing_matches m
     JOIN listings a ON a.id = m.listing_id
     JOIN listings b ON b.id = m.matched_listing_id
     WHERE m.listing_id < m.matched_listing_id
       AND a.review_status = 'approved' AND b.review_status = 'approved'
       AND a.content_rating = 'general' AND b.content_rating = 'general'
     ORDER BY m.score DESC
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

export async function recordPriceSnapshots(database: Client): Promise<number> {
  const result = await database.execute({
    sql: `INSERT INTO price_history (listing_id, price, stock_status, recorded_at)
          SELECT l.id, l.price, l.stock_status, :now
          FROM listings l
          LEFT JOIN (
            SELECT h1.listing_id, h1.price, h1.stock_status
            FROM price_history h1
            WHERE h1.id = (SELECT MAX(h2.id) FROM price_history h2 WHERE h2.listing_id = h1.listing_id)
          ) last ON last.listing_id = l.id
          WHERE l.review_status != 'hidden'
            AND (last.listing_id IS NULL
                 OR last.price != l.price
                 OR last.stock_status != l.stock_status)`,
    args: { now: new Date().toISOString() },
  });
  return Number(result.rowsAffected ?? 0);
}

export async function getPriceHistory(
  database: Client,
  listingId: number,
): Promise<PriceSnapshot[]> {
  const result = await database.execute({
    sql: `SELECT price, stock_status AS stockStatus, recorded_at AS recordedAt
          FROM price_history WHERE listing_id = :listingId ORDER BY id`,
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

export async function upsertBackfillProgress(
  database: Client,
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

export async function listBackfillProgress(database: Client): Promise<BackfillProgress[]> {
  const result = await database.execute(
    "SELECT distributor, site_total AS siteTotal, updated_at AS updatedAt FROM backfill_progress ORDER BY distributor",
  );
  return result.rows.map((row) => ({
    distributor: String(row.distributor),
    siteTotal: Number(row.siteTotal),
    updatedAt: String(row.updatedAt),
  }));
}

export interface ListingCounts {
  total: number;
  pending: number;
  home: number; // 已審核一般分級＝首頁看得到
  zones: number; // 已審核性感系／18+
}

// 後台統計專用：在資料庫裡分組計數。
// 全量回填後約 4 萬件，整表載入再計數要 40 秒以上，會超過 Vercel 執行時限而崩潰。
export async function getListingCounts(database: Client): Promise<Map<string, ListingCounts>> {
  const result = await database.execute(
    `SELECT distributor,
            COUNT(*) AS total,
            SUM(review_status = 'pending') AS pending,
            SUM(review_status = 'approved' AND content_rating = 'general') AS home,
            SUM(review_status = 'approved' AND content_rating != 'general') AS zones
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
