// 把舊的 Turso（SQLite）資料整份複製到新的 PostgreSQL（Supabase）。
// 可以重複執行：已經搬過的列會略過，所以中途斷線重跑一次即可。
import type { Client } from "@libsql/client";
import type { Db, SqlValue } from "../../lib/db/driver";

interface TableSpec {
  name: string;
  columns: string[];
  // 每次搬幾列（PostgreSQL 一條語句最多 65535 個參數，欄位多的表要搬少一點）
  chunk: number;
  // 有自動編號的表：搬完要把編號接續到最大值之後，否則下一筆新資料會撞號
  hasIdentity: boolean;
}

export const TABLES: TableSpec[] = [
  {
    name: "listings",
    columns: [
      "id", "distributor", "name", "price", "currency", "stock_status", "source_url",
      "image_url", "scraped_at", "series", "content_rating", "rating_source",
      "description", "is_featured", "variants_json", "review_status",
    ],
    chunk: 500,
    hasIdentity: true,
  },
  { name: "listing_matches", columns: ["listing_id", "matched_listing_id", "score"], chunk: 5000, hasIdentity: false },
  { name: "feedback", columns: ["id", "message", "contact", "category", "created_at"], chunk: 500, hasIdentity: true },
  { name: "price_history", columns: ["id", "listing_id", "price", "stock_status", "recorded_at"], chunk: 5000, hasIdentity: true },
  { name: "backfill_progress", columns: ["distributor", "site_total", "updated_at"], chunk: 500, hasIdentity: false },
];

export interface CopyReport {
  table: string;
  source: number;
  target: number;
}

// PostgreSQL 的文字欄位不能含 NUL 字元（SQLite 可以）
function clean(value: unknown): SqlValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.includes("\u0000") ? value.replaceAll("\u0000", "") : value;
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  throw new Error(`無法搬移的資料型別：${typeof value}`);
}

async function count(run: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>, table: string) {
  return Number((await run(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);
}

export async function copyAll(
  source: Client,
  target: Db,
  log: (message: string) => void = () => {},
): Promise<CopyReport[]> {
  const report: CopyReport[] = [];
  for (const table of TABLES) {
    const total = await count((sql) => source.execute(sql) as never, table.name);
    let copied = 0;
    let lastRowid = 0;
    for (;;) {
      // 用 rowid 接續往下讀：每張表都有，也不會因為資料多而越讀越慢
      const page = await source.execute({
        sql: `SELECT rowid AS _rowid, ${table.columns.join(", ")} FROM ${table.name}
              WHERE rowid > ? ORDER BY rowid LIMIT ?`,
        args: [lastRowid, table.chunk],
      });
      if (page.rows.length === 0) break;
      lastRowid = Number(page.rows[page.rows.length - 1]._rowid);

      const placeholders = `(${table.columns.map(() => "?").join(", ")})`;
      await target.execute({
        sql: `INSERT INTO ${table.name} (${table.columns.join(", ")})
              VALUES ${page.rows.map(() => placeholders).join(", ")}
              ON CONFLICT DO NOTHING`,
        args: page.rows.flatMap((row) => table.columns.map((column) => clean(row[column]))),
      });
      copied += page.rows.length;
      log(`  ${table.name}: ${copied} / ${total}`);
    }

    if (table.hasIdentity) {
      await target.execute(
        `SELECT setval(pg_get_serial_sequence('${table.name}', 'id'),
                       COALESCE((SELECT MAX(id) FROM ${table.name}), 1),
                       (SELECT MAX(id) FROM ${table.name}) IS NOT NULL)`,
      );
    }
    report.push({
      table: table.name,
      source: total,
      target: await count((sql) => target.execute(sql), table.name),
    });
  }
  return report;
}
