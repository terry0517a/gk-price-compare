// 每家一行的統計：印在 log，也寫進 GitHub Actions 的執行摘要頁；並決定要不要亮紅燈。
import { appendFileSync } from "node:fs";
import type { ShopSession, StopKind } from "./session";

export interface ShopStats {
  distributor: string;
  // 列表找到幾個商品網址；重抓不看列表，為 null
  found: number | null;
  ok: number;
  failed: number;
  // 刻意不收錄（補款賣場、客人專屬頁）
  skipped: number;
  // 商品頁已下架
  gone: number;
  // robots.txt 不允許
  disallowed: number;
  dbErrors: number;
  listError: string | null;
  stopKind: StopKind | null;
  stopReason: string | null;
  // 前幾個錯誤訊息，方便查原因
  errors: string[];
}

export function newShopStats(distributor: string, found: number | null = null): ShopStats {
  return {
    distributor, found, ok: 0, failed: 0, skipped: 0, gone: 0, disallowed: 0, dbErrors: 0,
    listError: null, stopKind: null, stopReason: null, errors: [],
  };
}

const MAX_ERRORS_KEPT = 3;

export function noteError(stats: ShopStats, message: string): void {
  if (stats.errors.length < MAX_ERRORS_KEPT) stats.errors.push(message);
}

export function noteStop(stats: ShopStats, session: ShopSession): void {
  stats.stopKind = session.stopKind;
  stats.stopReason = session.stopReason;
}

export const MAX_FAILURE_RATE = 0.3;
// 件數太少時不看比例：補抓常常一晚只剩一兩件，其中一件壞掉不代表整家壞掉
const MIN_SAMPLE = 5;

export function failureRateTooHigh(failed: number, attempted: number): boolean {
  return attempted >= MIN_SAMPLE && failed / attempted > MAX_FAILURE_RATE;
}

export function attempted(s: ShopStats): number {
  return s.ok + s.failed + s.skipped + s.gone;
}

// 這一家需要人注意的問題；空陣列＝正常。要不要因此讓整支排程算失敗，看 jobBroken
export function shopProblems(s: ShopStats, options: { budgetIsProblem?: boolean } = {}): string[] {
  const problems: string[] = [];
  if (s.listError) problems.push(`列表抓取失敗：${s.listError}`);
  else if (s.found === 0) problems.push("列表 0 筆（店家可能改版）");
  if (failureRateTooHigh(s.failed, attempted(s))) {
    problems.push(`失敗率 ${Math.round((s.failed / attempted(s)) * 100)}%`);
  }
  if (s.dbErrors > 0) problems.push(`資料庫寫入錯誤 ${s.dbErrors} 次`);
  if (s.stopKind === "blocked") problems.push(s.stopReason ?? "被店家擋下");
  if (s.stopKind === "budget" && options.budgetIsProblem) problems.push(s.stopReason ?? "時間預算用完");
  return problems;
}

// 整支排程算不算失敗（失敗時 GitHub 會寄信給站長）：資料庫連續寫不進去、或過半店家同時出問題，
// 多半是我們自己這邊壞了，才算。個別店家一時連不上或改版很常見，每次都寄信的話，真的出事時反而沒人看；
// 那些交給看門狗：同一家連續好幾天都不行才寄一封（lib/watchdog.ts 的 SHOP_MAX_HOURS）
export function jobBroken(shops: ShopStats[], options: { budgetIsProblem?: boolean } = {}): boolean {
  const bad = shops.filter((s) => shopProblems(s, options).length > 0).length;
  return shops.some((s) => s.stopKind === "database") || bad > shops.length / 2;
}

export function formatShopLine(s: ShopStats): string {
  const parts = [
    s.found === null ? null : `找到 ${s.found}`,
    `成功 ${s.ok}`, `失敗 ${s.failed}`, `跳過 ${s.skipped}`, `已下架 ${s.gone}`,
    s.disallowed ? `robots 不允許 ${s.disallowed}` : null,
    s.dbErrors ? `資料庫錯誤 ${s.dbErrors}` : null,
    s.stopReason ? `提前結束：${s.stopReason}` : null,
    s.listError ? `列表失敗：${s.listError}` : null,
  ];
  return `${s.distributor}：${parts.filter(Boolean).join("、")}`;
}

function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\s+/g, " ");
}

export function summaryMarkdown(title: string, shops: ShopStats[], notes: string[], budgetIsProblem = false): string {
  const rows = shops.map((s) => {
    const problems = shopProblems(s, { budgetIsProblem });
    const remark = problems.length > 0 ? `❌ ${problems.join("；")}` : (s.stopReason ?? "✅");
    return `| ${s.distributor} | ${s.found ?? "—"} | ${s.ok} | ${s.failed} | ${s.skipped} | ${s.gone} | ${s.disallowed} | ${cell(remark)} |`;
  });
  return [
    `## ${title}`, "",
    "| 店家 | 找到 | 成功 | 失敗 | 跳過 | 已下架 | robots 不允許 | 狀態 |",
    "|---|---|---|---|---|---|---|---|",
    ...rows, "", ...notes.map((n) => `- ${cell(n)}`), "",
  ].join("\n");
}

// 印出每家一行、寫進執行摘要頁（只有在 GitHub Actions 裡才有），回傳所有問題
export function reportShops(
  title: string,
  shops: ShopStats[],
  options: { notes?: string[]; budgetIsProblem?: boolean; summaryPath?: string } = {},
): string[] {
  for (const s of shops) {
    console.log(formatShopLine(s));
    for (const e of s.errors) console.log(`    ${e}`);
  }
  const path = options.summaryPath ?? process.env.GITHUB_STEP_SUMMARY;
  if (path) appendFileSync(path, summaryMarkdown(title, shops, options.notes ?? [], options.budgetIsProblem) + "\n");
  return shops.flatMap((s) => shopProblems(s, options).map((p) => `${s.distributor}：${p}`));
}
