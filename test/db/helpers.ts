import { createDb, type Db } from "../../lib/db/client";

// 內嵌 PostgreSQL 啟動要一兩秒：整個測試檔共用一個，每個測試前清空資料表
let shared: Promise<Db> | null = null;

export async function freshDb(): Promise<Db> {
  // 設定 TEST_DATABASE_URL 可改對真正的 PostgreSQL 跑同一批測試（驗證正式環境用的連線程式）
  shared ??= createDb(process.env.TEST_DATABASE_URL ?? "pglite:memory");
  const db = await shared;
  await db.executeMultiple(
    "TRUNCATE listings, listing_matches, feedback, price_history, backfill_progress, backfill_skipped, backfill_failures, item_views, rate_limits, view_hits, job_runs, site_state, db_slots RESTART IDENTITY",
  );
  return db;
}
