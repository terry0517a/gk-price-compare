import type { Db } from "./driver";
import { DB_SLOT_MS } from "../db-activity";
import { decorSql } from "../product-kind";
import { UNAVAILABLE_PATTERN } from "../popularity";

// 排程的心跳、零散的全站狀態、資料庫用量。
// 看門狗（lib/watchdog.ts）與排程收尾（lib/job-finish.ts）用

export interface JobRun {
  job: string;
  lastRunAt: string;
  lastSuccessAt: string | null;
  lastOk: boolean;
  summary: string | null;
}

/**
 * 排程跑完記一筆。失敗時不動 last_success_at，所以看得出「上次成功是什麼時候」。
 * startClock：第一次記錄就失敗的話，把現在當成起算點，而不是「從來沒成功過」（每家店各自的紀錄用）
 */
export async function recordJobRun(
  database: Db,
  job: string,
  ok: boolean,
  summary: string | null,
  now: Date = new Date(),
  options: { startClock?: boolean } = {},
): Promise<void> {
  const at = now.toISOString();
  await database.execute({
    sql: `INSERT INTO job_runs (job, last_run_at, last_success_at, last_ok, summary)
          VALUES (:job, :at, :success, :ok, :summary)
          ON CONFLICT (job) DO UPDATE SET
            last_run_at = EXCLUDED.last_run_at,
            last_success_at = CASE WHEN EXCLUDED.last_ok = 1 THEN EXCLUDED.last_success_at
                                   ELSE job_runs.last_success_at END,
            last_ok = EXCLUDED.last_ok,
            summary = EXCLUDED.summary`,
    args: {
      job, at, success: ok || options.startClock ? at : null, ok: ok ? 1 : 0, summary: summary?.slice(0, 500) ?? null,
    },
  });
}

export async function listJobRuns(database: Db): Promise<JobRun[]> {
  const result = await database.execute(
    "SELECT job, last_run_at, last_success_at, last_ok, summary FROM job_runs ORDER BY job",
  );
  return result.rows.map((row) => ({
    job: String(row.job),
    lastRunAt: String(row.last_run_at),
    lastSuccessAt: row.last_success_at === null ? null : String(row.last_success_at),
    lastOk: Number(row.last_ok) === 1,
    summary: row.summary === null ? null : String(row.summary),
  }));
}

export async function getSiteState(database: Db, key: string): Promise<string | null> {
  const result = await database.execute({ sql: "SELECT value FROM site_state WHERE key = ?", args: [key] });
  return result.rows.length > 0 ? String(result.rows[0].value) : null;
}

export async function setSiteState(
  database: Db,
  key: string,
  value: string,
  now: Date = new Date(),
): Promise<void> {
  await database.execute({
    sql: `INSERT INTO site_state (key, value, updated_at) VALUES (?, ?, ?)
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
    args: [key, value, now.toISOString()],
  });
}

/**
 * 「入口頁」的作品清單：一般分級、買得到的公仔件數最多的前幾個作品。
 * 這幾個作品的頁面會放進網站地圖、開放搜尋引擎抓取，排程每晚也會把它們預先開一次（先放進快取）
 */
export async function getLandingSeries(database: Db, limit: number, minItems = 12): Promise<string[]> {
  const result = await database.execute({
    sql: `SELECT series FROM listings
          WHERE review_status = 'approved' AND content_rating = 'general' AND series IS NOT NULL
            AND NOT (${decorSql()})
            AND stock_status <> 'sold_out' AND name !~ '${UNAVAILABLE_PATTERN}'
          GROUP BY series HAVING COUNT(*) >= ?
          ORDER BY COUNT(*) DESC, series LIMIT ?`,
    args: [minItems, limit],
  });
  return result.rows.map((row) => String(row.series));
}

/**
 * 「訪客看得到的資料」的記號：公開件數、各分級有哪些商品、最近一次更新的時間。
 * 和上次通知網站時一樣，就代表入口頁的快取還是對的，不必再作廢重建
 * （每作廢一次要重建六十幾頁，會用掉 Vercel 免費方案有限的快取寫入額度）
 */
export async function getDataMark(database: Db): Promise<string> {
  const result = await database.execute(
    `SELECT COUNT(*) FILTER (WHERE review_status = 'approved') AS approved,
            COALESCE(SUM(id::bigint) FILTER (WHERE review_status = 'approved' AND content_rating = 'general'), 0) AS general_ids,
            COALESCE(SUM(id::bigint) FILTER (WHERE review_status = 'approved' AND content_rating = 'suggestive'), 0) AS suggestive_ids,
            MAX(scraped_at) AS scraped
     FROM listings`,
  );
  const row = result.rows[0];
  return [row.approved, row.general_ids, row.suggestive_ids, row.scraped ?? ""].map(String).join("|");
}

export interface HealthSnapshot {
  newestScrapedAt: string | null;
  newestFirstSeenAt: string | null;
  approved: number;
  pending: number;
  newThisWeek: number;
  refreshedLastDay: number;
  staleOver30Days: number;
  databaseBytes: number;
  viewsLast7Days: number;
  feedbackLast7Days: number;
  /** 本月（UTC）資料庫大約醒著幾分鐘；由 db_slots 估算，偏高估 */
  dbAwakeMinutes: number;
  /** 這個估算是從哪一天開始有紀錄的（這個月才開始記的話，月初那幾天沒算到） */
  dbMeasuredSince: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 看門狗與每週摘要用的全站數字。一次往返 */
export async function getHealthSnapshot(database: Db, now: Date = new Date()): Promise<HealthSnapshot> {
  const iso = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();
  const taipeiDay = (msAgo: number) =>
    new Date(now.getTime() - msAgo + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const [listings, size, views, feedback, slots] = await database.batch([
    {
      sql: `SELECT MAX(scraped_at) AS newest_scraped,
                   MAX(first_seen_at) AS newest_seen,
                   COUNT(*) FILTER (WHERE review_status = 'approved') AS approved,
                   COUNT(*) FILTER (WHERE review_status = 'pending') AS pending,
                   COUNT(*) FILTER (WHERE first_seen_at >= :week) AS new_week,
                   COUNT(*) FILTER (WHERE scraped_at >= :day) AS refreshed_day,
                   COUNT(*) FILTER (WHERE review_status = 'approved' AND scraped_at < :month) AS stale
            FROM listings`,
      args: { week: iso(7 * DAY_MS), day: iso(DAY_MS), month: iso(30 * DAY_MS) },
    },
    "SELECT pg_database_size(current_database()) AS bytes",
    { sql: "SELECT COALESCE(SUM(views), 0) AS n FROM item_views WHERE day >= ?", args: [taipeiDay(6 * DAY_MS)] },
    { sql: "SELECT COUNT(*) AS n FROM feedback WHERE created_at >= ?", args: [iso(7 * DAY_MS)] },
    {
      // 連續的區間算一段；每一段醒著的時間 ≈ 區間數 × 5 分鐘，再加上最後一次查詢之後等休眠的 5 分鐘
      sql: `SELECT COUNT(*) AS slots,
                   COUNT(*) FILTER (WHERE prev IS NULL OR prev <> slot - 1) AS runs,
                   MIN(slot) AS first_slot
            FROM (SELECT slot, LAG(slot) OVER (ORDER BY slot) AS prev FROM db_slots WHERE slot >= ?) s`,
      args: [Math.floor(monthStart / DB_SLOT_MS)],
    },
  ]);
  const slotMinutes = DB_SLOT_MS / 60000;
  const firstSlot = slots.rows[0].first_slot;
  const row = listings.rows[0];
  return {
    newestScrapedAt: row.newest_scraped === null ? null : String(row.newest_scraped),
    newestFirstSeenAt: row.newest_seen === null ? null : String(row.newest_seen),
    approved: Number(row.approved),
    pending: Number(row.pending),
    newThisWeek: Number(row.new_week),
    refreshedLastDay: Number(row.refreshed_day),
    staleOver30Days: Number(row.stale),
    databaseBytes: Number(size.rows[0].bytes),
    viewsLast7Days: Number(views.rows[0].n),
    feedbackLast7Days: Number(feedback.rows[0].n),
    dbAwakeMinutes: (Number(slots.rows[0].slots) + Number(slots.rows[0].runs)) * slotMinutes,
    dbMeasuredSince:
      firstSlot === null || firstSlot === undefined
        ? null
        : new Date(Number(firstSlot) * DB_SLOT_MS).toISOString(),
  };
}
