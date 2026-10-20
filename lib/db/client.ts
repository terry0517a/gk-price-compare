import { createClient, type Client } from "@libsql/client";
import fs from "node:fs";
import path from "node:path";
import type { ContentRating } from "../matching";
import type { ProductVariant } from "../scrapers/types";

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
}

export async function createDb(url: string, authToken?: string): Promise<Client> {
  if (url.startsWith("file:")) {
    const filePath = url.slice("file:".length);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }

  const client = createClient({ url, authToken });
  const schema = fs.readFileSync(
    path.join(process.cwd(), "lib", "db", "schema.sql"),
    "utf-8",
  );
  await client.executeMultiple(schema);
  await migrate(client);
  return client;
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
  variants_json AS variantsJson`;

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
  };
}

export async function upsertListing(database: Client, listing: Listing): Promise<void> {
  await database.execute({
    sql: `INSERT INTO listings (distributor, name, price, currency, stock_status, source_url, image_url, scraped_at, series, content_rating, rating_source, description, is_featured, variants_json)
          VALUES (:distributor, :name, :price, :currency, :stockStatus, :sourceUrl, :imageUrl, :scrapedAt, :series, :contentRating, :ratingSource, :description, :isFeatured, :variantsJson)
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
                                 ELSE excluded.rating_source END`,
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
    },
  });
}

export async function getAllListings(database: Client): Promise<StoredListing[]> {
  const result = await database.execute(
    `SELECT ${LISTING_COLUMNS} FROM listings ORDER BY scraped_at DESC`,
  );
  return result.rows.map((row) => rowToListing(row as unknown as Record<string, unknown>));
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
            is_featured AS isFeatured, variants_json AS variantsJson, m.score AS score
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
  await database.execute({
    sql: "UPDATE listings SET content_rating = :contentRating, rating_source = 'manual' WHERE id = :id",
    args: { id, contentRating },
  });
}

// 每個 INSERT 塞多列，避免幾千組配對變成幾千條語句（遠端 Turso 會非常慢）
const MATCH_INSERT_CHUNK = 100;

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

export async function replaceAllMatches(
  database: Client,
  pairs: { listingId: number; matchedListingId: number; score: number }[],
): Promise<void> {
  const statements: { sql: string; args: (number | string)[] }[] = [
    { sql: "DELETE FROM listing_matches", args: [] },
  ];
  for (let i = 0; i < pairs.length; i += MATCH_INSERT_CHUNK) {
    const chunk = pairs.slice(i, i + MATCH_INSERT_CHUNK);
    statements.push({
      sql: `INSERT OR REPLACE INTO listing_matches (listing_id, matched_listing_id, score)
            VALUES ${chunk.map(() => "(?, ?, ?)").join(", ")}`,
      args: chunk.flatMap((p) => [p.listingId, p.matchedListingId, p.score]),
    });
  }
  await database.batch(statements, "write");
}

export interface FeedbackEntry {
  id: number;
  message: string;
  contact: string | null;
  createdAt: string;
}

export async function insertFeedback(
  database: Client,
  message: string,
  contact: string | null,
): Promise<void> {
  await database.execute({
    sql: `INSERT INTO feedback (message, contact, created_at)
          VALUES (:message, :contact, :createdAt)`,
    args: { message, contact, createdAt: new Date().toISOString() },
  });
}

export async function listFeedback(database: Client): Promise<FeedbackEntry[]> {
  const result = await database.execute(
    "SELECT id, message, contact, created_at AS createdAt FROM feedback ORDER BY id DESC",
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    message: String(row.message),
    contact: row.contact === null ? null : String(row.contact),
    createdAt: String(row.createdAt),
  }));
}

// 「可比價」組合：同款商品在兩家代理商各一筆，一組只回傳一次（listing_id < matched_listing_id）
export interface ComparablePair {
  a: StoredListing;
  b: StoredListing;
  score: number;
}

export async function getComparablePairs(database: Client): Promise<ComparablePair[]> {
  const result = await database.execute(
    `SELECT m.listing_id AS aId, m.matched_listing_id AS bId, m.score AS score
     FROM listing_matches m
     WHERE m.listing_id < m.matched_listing_id
     ORDER BY m.score DESC`,
  );
  const pairs: ComparablePair[] = [];
  for (const row of result.rows) {
    const a = await getListingById(database, Number(row.aId));
    const b = await getListingById(database, Number(row.bId));
    if (a && b) pairs.push({ a, b, score: Number(row.score) });
  }
  return pairs;
}
