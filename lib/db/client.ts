import { createClient, type Client } from "@libsql/client";
import fs from "node:fs";
import path from "node:path";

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
  await client.execute(schema);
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

export async function upsertListing(database: Client, listing: Listing): Promise<void> {
  await database.execute({
    sql: `INSERT INTO listings (distributor, name, price, currency, stock_status, source_url, image_url, scraped_at)
          VALUES (:distributor, :name, :price, :currency, :stockStatus, :sourceUrl, :imageUrl, :scrapedAt)
          ON CONFLICT(distributor, source_url) DO UPDATE SET
            name = excluded.name,
            price = excluded.price,
            currency = excluded.currency,
            stock_status = excluded.stock_status,
            image_url = excluded.image_url,
            scraped_at = excluded.scraped_at`,
    args: {
      distributor: listing.distributor,
      name: listing.name,
      price: listing.price,
      currency: listing.currency,
      stockStatus: listing.stockStatus,
      sourceUrl: listing.sourceUrl,
      imageUrl: listing.imageUrl,
      scrapedAt: listing.scrapedAt,
    },
  });
}

export async function getAllListings(database: Client): Promise<StoredListing[]> {
  const result = await database.execute(
    `SELECT id, distributor, name, price, currency, stock_status AS stockStatus,
            source_url AS sourceUrl, image_url AS imageUrl, scraped_at AS scrapedAt
     FROM listings
     ORDER BY scraped_at DESC`,
  );

  return result.rows.map((row) => ({
    id: Number(row.id),
    distributor: String(row.distributor),
    name: String(row.name),
    price: Number(row.price),
    currency: String(row.currency),
    stockStatus: row.stockStatus as StockStatus,
    sourceUrl: String(row.sourceUrl),
    imageUrl: row.imageUrl === null ? null : String(row.imageUrl),
    scrapedAt: String(row.scrapedAt),
  }));
}
