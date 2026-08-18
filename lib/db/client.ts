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
