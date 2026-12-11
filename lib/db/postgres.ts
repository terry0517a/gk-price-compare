import postgres from "postgres";
import type { RawConnection, ResultSet, SqlValue } from "./driver";

// 連 Neon（或任何 PostgreSQL）。
// prepare: false —— 連線池（Neon 的 -pooler 主機是 PgBouncer transaction 模式）不支援預備語句
export function connectPostgres(url: string): RawConnection {
  const host = new URL(url).hostname;
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1";
  const sql = postgres(url, {
    prepare: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 15,
    ssl: local ? false : "require",
    // CREATE TABLE IF NOT EXISTS 每次都會回「已存在」的提示，不需要印出來
    onnotice: () => {},
  });

  const toResult = (rows: postgres.RowList<postgres.Row[]>): ResultSet => ({
    rows: [...rows] as Record<string, unknown>[],
    rowsAffected: rows.count ?? 0,
  });

  return {
    query: async (text: string, params: SqlValue[]) => toResult(await sql.unsafe(text, params)),
    exec: async (text: string) => {
      await sql.unsafe(text);
    },
    begin: (fn) =>
      sql.begin((tx) =>
        fn({
          query: async (text: string, params: SqlValue[]) =>
            toResult(await tx.unsafe(text, params)),
        }),
      ) as Promise<never>,
    close: () => sql.end({ timeout: 5 }),
  };
}
