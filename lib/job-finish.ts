import { getDb } from "./db/client";
import type { Db } from "./db/driver";
import { getDataMark, getLandingSeries, getSiteState, recordJobRun, setSiteState } from "./db/jobs";
import { purgeExpiredCounters } from "./db/limits";
import { jobBroken, shopProblems, type ShopStats } from "./scrapers/report";
import { notifySite, type NotifyResult } from "./site-notify";
import { parseNotifyState, shopJob, type NotifyState } from "./watchdog";

export const NOTIFY_STATE_KEY = "notify";
// 開放給搜尋引擎、並且每晚預先建立快取的作品頁數量
export const LANDING_SERIES = 60;

const warn = (label: string, error: unknown) =>
  console.warn(`收尾「${label}」失敗：`, error instanceof Error ? error.message : error);

/**
 * 每支排程腳本結束前呼叫一次：記下這次有沒有成功。
 * 看門狗（/api/cron/watchdog）靠這個知道「該跑的有沒有跑」。失敗只印警告，不影響排程本身的成敗
 */
export async function finishJob(
  database: Db,
  job: string,
  ok: boolean,
  summary: string | null,
): Promise<void> {
  try {
    await recordJobRun(database, job, ok, summary);
  } catch (error) {
    warn("記錄執行結果", error);
  }
}

/** 幾個問題濃縮成一句（寫進執行紀錄，看門狗寄信時會原樣附上） */
export function briefProblems(problems: string[]): string {
  const shown = problems.slice(0, 3).join("；");
  return problems.length > 3 ? `${shown}…等 ${problems.length} 項` : shown;
}

/**
 * 三支抓取排程共用：每家店各記一筆這次成不成功，並分出輕重。
 * fatal＝整支排程要算失敗；minor＝個別店家的狀況，只在 GitHub 的執行頁留一行警告，連續好幾天才由看門狗寄信
 */
export async function settleShops(
  database: Db,
  job: string,
  shops: ShopStats[],
  options: { budgetIsProblem?: boolean } = {},
  now: Date = new Date(),
): Promise<{ fatal: string[]; minor: string[] }> {
  const all: string[] = [];
  for (const s of shops) {
    const problems = shopProblems(s, options);
    all.push(...problems.map((p) => `${s.distributor}：${p}`));
    try {
      const summary = problems.length > 0 ? problems.join("；") : null;
      await recordJobRun(database, shopJob(job, s.distributor), summary === null, summary, now, { startClock: true });
    } catch (error) {
      warn("記錄各店結果", error);
    }
  }
  if (jobBroken(shops, options)) return { fatal: all, minor: [] };
  // ::warning:: 是 GitHub Actions 的格式，會顯示在執行頁最上面，但不算失敗、不寄信
  if (all.length > 0) console.log(`::warning title=個別店家有狀況::${briefProblems(all)}`);
  return { fatal: [], minor: all };
}

/** 排程腳本的最後一步：記下結果，然後結束程式（成功 0、失敗 1）。記錄不了也照樣結束 */
export async function exitJob(job: string, ok: boolean, summary: string | null): Promise<never> {
  try {
    await finishJob(await getDb(), job, ok, summary);
  } catch (error) {
    warn("記錄執行結果", error);
  }
  process.exit(ok ? 0 : 1);
}

/**
 * 通知網站資料更新了（scripts/notify-site.ts，看圖審核中途也會呼叫一次），並清掉過期的限流紀錄。
 * 訪客看得到的資料和上次通知時一樣就不通知；force＝不管有沒有變都通知（手動跑過資料修正腳本之後用）。
 * 通知的結果會記下來，連續失敗時看門狗會寄信
 */
export async function refreshSite(
  database: Db,
  options: { force?: boolean; notify?: (series: string[]) => Promise<NotifyResult> } = {},
): Promise<string> {
  try {
    await purgeExpiredCounters(database);
  } catch (error) {
    warn("清理過期紀錄", error);
  }
  try {
    const mark = await getDataMark(database);
    const last = parseNotifyState(await getSiteState(database, NOTIFY_STATE_KEY));
    if (!options.force && last?.ok && last.mark === mark) return "資料和上次通知時一樣，不必再通知網站";
    const result = await (options.notify ?? notifySite)(await getLandingSeries(database, LANDING_SERIES));
    if (result.status !== "skipped") {
      const state: NotifyState = { at: new Date().toISOString(), ok: result.status === "ok", detail: result.detail, mark };
      await setSiteState(database, NOTIFY_STATE_KEY, JSON.stringify(state));
    }
    return result.detail;
  } catch (error) {
    warn("通知網站", error);
    return "通知網站時發生錯誤";
  }
}
