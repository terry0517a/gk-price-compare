// 資料庫結構。放在 TypeScript 模組而不是獨立的 .sql 檔：
// Vercel 的 serverless 函式只打包程式有 import 的檔案，用 fs 讀 .sql 會在線上找不到檔案。
export const SCHEMA_SQL = `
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
  content_rating TEXT NOT NULL DEFAULT 'general',
  rating_source TEXT NOT NULL DEFAULT 'auto',
  description TEXT,
  is_featured INTEGER NOT NULL DEFAULT 0,
  variants_json TEXT,
  review_status TEXT NOT NULL DEFAULT 'approved',
  full_price REAL,
  deposit_price REAL,
  price_parsed_at TEXT,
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

CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message TEXT NOT NULL,
  contact TEXT,
  category TEXT NOT NULL DEFAULT 'issue',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL,
  price REAL NOT NULL,
  stock_status TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  basis TEXT NOT NULL DEFAULT 'legacy'
);

CREATE INDEX IF NOT EXISTS idx_price_history_listing
  ON price_history (listing_id);

CREATE TABLE IF NOT EXISTS backfill_progress (
  distributor TEXT PRIMARY KEY,
  site_total INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
`;
