// 記錄「這台伺服器最近一次真的去查資料庫」的時間（lib/db/client.ts 每次送出查詢時更新）。
// Neon 免費方案閒置 5 分鐘就休眠，每月能醒著的時數有限；知道它現在醒著，
// 就可以把累積的瀏覽計數順便寫進去，不必另外把它叫醒一次

const AWAKE_WINDOW_MS = 4 * 60 * 1000;
/** 資料庫用量以 5 分鐘為一格來記（對應 Neon「閒置 5 分鐘休眠」） */
export const DB_SLOT_MS = 5 * 60 * 1000;

const state = globalThis as typeof globalThis & { __gkDbAwakeAt?: number };

export function markDbAwake(now: number = Date.now()): void {
  state.__gkDbAwakeAt = now;
}

export function dbLikelyAwake(now: number = Date.now()): boolean {
  const at = state.__gkDbAwakeAt;
  return at !== undefined && now >= at && now - at < AWAKE_WINDOW_MS;
}

/** 目前記下的時間（給「這次查詢不算數」的呼叫端先存起來、事後還原） */
export function dbAwakeAt(): number | undefined {
  return state.__gkDbAwakeAt;
}

export function restoreDbAwakeAt(at: number | undefined): void {
  state.__gkDbAwakeAt = at;
}

export function resetDbActivity(): void {
  state.__gkDbAwakeAt = undefined;
}
