// 抓取流程寫資料庫的共用包裝：資料庫的錯誤要跟「店家抓不到」分開算（兩種的處理完全不同），
// 連續寫不進去就停手，繼續抓只是白白打擾店家。
import { retryOnStaleSocket } from "../db/client";
import { noteError, type ShopStats } from "./report";
import type { ShopSession } from "./session";

const MAX_CONSECUTIVE_DB_ERRORS = 5;

export type DbWrite = (run: () => Promise<void>) => Promise<boolean>;

export function createDbWrite(stats: ShopStats, session: ShopSession): DbWrite {
  let inRow = 0;
  return async (run) => {
    try {
      await retryOnStaleSocket(run);
      inRow = 0;
      return true;
    } catch (err) {
      stats.dbErrors++;
      noteError(stats, `資料庫寫入失敗：${err instanceof Error ? err.message : err}`);
      if (++inRow >= MAX_CONSECUTIVE_DB_ERRORS) session.stop("database", "資料庫連續寫入失敗，停手");
      return false;
    }
  };
}
