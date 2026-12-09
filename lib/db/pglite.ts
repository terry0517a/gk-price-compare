import { PGlite } from "@electric-sql/pglite";
import type { RawConnection, ResultSet, SqlValue } from "./driver";

// 內嵌在程式裡的 PostgreSQL（不需要另外安裝或連線），只給測試與本機沒設定資料庫時使用。
// dataDir 不給就是放在記憶體，程式結束資料就消失。
export function connectPglite(dataDir?: string): RawConnection {
  const db = new PGlite(dataDir);
  const toResult = (r: { rows: unknown[]; affectedRows?: number }): ResultSet => ({
    rows: r.rows as Record<string, unknown>[],
    rowsAffected: r.affectedRows ?? 0,
  });
  return {
    query: async (text: string, params: SqlValue[]) => toResult(await db.query(text, params)),
    exec: async (text: string) => {
      await db.exec(text);
    },
    begin: (fn) =>
      db.transaction((tx) =>
        fn({
          query: async (text: string, params: SqlValue[]) =>
            toResult(await tx.query(text, params)),
        }),
      ) as Promise<never>,
    close: () => db.close(),
  };
}
