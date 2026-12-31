import { createHash, createHmac } from "node:crypto";
import type { Db } from "./driver";
import type { FeedbackCategory } from "./client";
import { DB_SLOT_MS } from "../db-activity";
import { siteSecret } from "../site-secret";
import type { ViewHit } from "../view-buffer";

// 限流與去重。全部做成「一條語句就完成」或包在交易裡：
// 先查再寫的做法，同時進來的請求會一起通過檢查

/**
 * 把訪客的 IP 變成一把當天有效的鑰匙：用站台機密做 HMAC，資料庫裡看不出原本的 IP，
 * 而且每天的鑰匙都不同，無法跨日追蹤同一個人
 */
export function visitorKey(ip: string, day: string): string {
  return createHmac("sha256", siteSecret("visitor"))
    .update(`${day}|${ip}`)
    .digest("base64url")
    .slice(0, 22);
}

/** 這個桶／鑰匙／時段的計數加一，回傳加完之後的值 */
export async function bumpRateLimit(
  database: Pick<Db, "execute">,
  bucket: string,
  key: string,
  windowStart: string,
): Promise<number> {
  const result = await database.execute({
    sql: `INSERT INTO rate_limits (bucket, key, window_start, count) VALUES (?, ?, ?, 1)
          ON CONFLICT (bucket, key, window_start) DO UPDATE SET count = rate_limits.count + 1
          RETURNING count`,
    args: [bucket, key, windowStart],
  });
  return Number(result.rows[0].count);
}

function windowStart(now: Date, windowMs: number): string {
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs).toISOString();
}

// ── 商品瀏覽 ──────────────────────────────────────────────
/**
 * 一次寫入一批瀏覽。同一位訪客同一天看同一件商品只算一次；只記公開商品。
 * 回傳實際計入的次數
 */
export async function recordItemViews(database: Db, hits: ViewHit[]): Promise<number> {
  if (hits.length === 0) return 0;
  const payload = JSON.stringify(
    hits.map((h) => ({ day: h.day, listing_id: h.listingId, visitor: h.visitor })),
  );
  const result = await database.execute({
    sql: `WITH incoming AS (
            SELECT DISTINCT day, listing_id, visitor
            FROM json_to_recordset(?::json) AS t(day text, listing_id integer, visitor text)
          ), fresh AS (
            INSERT INTO view_hits (day, listing_id, visitor)
            SELECT i.day, i.listing_id, i.visitor
            FROM incoming i JOIN listings l ON l.id = i.listing_id AND l.review_status = 'approved'
            ON CONFLICT DO NOTHING
            RETURNING day, listing_id
          ), counted AS (
            INSERT INTO item_views (listing_id, day, views)
            SELECT listing_id, day, COUNT(*) FROM fresh GROUP BY listing_id, day
            ON CONFLICT (listing_id, day) DO UPDATE SET views = item_views.views + EXCLUDED.views
            RETURNING 1
          )
          SELECT (SELECT COUNT(*) FROM fresh) AS n, (SELECT COUNT(*) FROM counted) AS rows`,
    args: [payload],
  });
  return Number(result.rows[0].n);
}

// ── 回報表單 ──────────────────────────────────────────────
export const FEEDBACK_PER_VISITOR = 3; // 每位訪客每 10 分鐘
const FEEDBACK_VISITOR_WINDOW_MS = 10 * 60 * 1000;
const FEEDBACK_PER_VISITOR_DAY = 12;
export const FEEDBACK_PER_HOUR = 30; // 全站：寄信服務的免費額度一天只有幾百封
const FEEDBACK_PER_DAY = 150;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type FeedbackResult = "saved" | "duplicate" | "throttled";

export interface FeedbackInput {
  message: string;
  contact: string | null;
  category: FeedbackCategory;
  /** visitorKey() 的結果 */
  visitor: string;
}

/**
 * 存一則回報。整個檢查與寫入包在一個交易裡：
 * - 每位訪客、以及全站，各有短時間與每日的上限（超過回 throttled）
 * - 同一段內容一天內只存一次（回 duplicate，呼叫端當作成功但不重複寄信）
 * 被擋下的請求不會留下「內容已收過」的紀錄，之後重送仍然存得進去
 */
export async function submitFeedback(
  database: Db,
  input: FeedbackInput,
  now: Date = new Date(),
): Promise<FeedbackResult> {
  const contentHash = createHash("sha256").update(input.message).digest("hex").slice(0, 32);
  return database.transaction(async (tx) => {
    const limits: [bucket: string, key: string, windowMs: number, max: number][] = [
      ["fb-visitor", input.visitor, FEEDBACK_VISITOR_WINDOW_MS, FEEDBACK_PER_VISITOR],
      ["fb-visitor-day", input.visitor, DAY_MS, FEEDBACK_PER_VISITOR_DAY],
      ["fb-all", "all", HOUR_MS, FEEDBACK_PER_HOUR],
      ["fb-all-day", "all", DAY_MS, FEEDBACK_PER_DAY],
    ];
    let throttled = false;
    for (const [bucket, key, windowMs, max] of limits) {
      // 四個都要加（不提早跳出）：被擋下的嘗試也要算進去，不然灌水的人可以無限重試
      if ((await bumpRateLimit(tx, bucket, key, windowStart(now, windowMs))) > max) throttled = true;
    }
    if (throttled) return "throttled";

    if ((await bumpRateLimit(tx, "fb-dup", contentHash, windowStart(now, DAY_MS))) > 1) {
      return "duplicate";
    }
    await tx.execute({
      sql: `INSERT INTO feedback (message, contact, category, created_at) VALUES (?, ?, ?, ?)`,
      args: [input.message, input.contact, input.category, now.toISOString()],
    });
    return "saved";
  });
}

// ── 清理 ─────────────────────────────────────────────────
const KEEP_MS = 2 * DAY_MS;

/**
 * 刪掉兩天前的限流與瀏覽去重紀錄（瀏覽次數本身在 item_views，不受影響），
 * 以及兩個月前的資料庫用量紀錄。回傳刪除的列數
 */
export async function purgeExpiredCounters(database: Db, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - KEEP_MS);
  const cutoffDay = new Date(cutoff.getTime() + 8 * HOUR_MS).toISOString().slice(0, 10);
  const slotCutoff = Math.floor((now.getTime() - 62 * 24 * HOUR_MS) / DB_SLOT_MS);
  const [limits, hits, slots] = await database.batch([
    { sql: "DELETE FROM rate_limits WHERE window_start < ?", args: [cutoff.toISOString()] },
    { sql: "DELETE FROM view_hits WHERE day < ?", args: [cutoffDay] },
    { sql: "DELETE FROM db_slots WHERE slot < ?", args: [slotCutoff] },
  ]);
  return limits.rowsAffected + hits.rowsAffected + slots.rowsAffected;
}
