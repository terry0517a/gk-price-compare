import { runScrape } from "../lib/scrape-runner";
import { getDb, isWriteBlocked } from "../lib/db/client";
import { reportShops } from "../lib/scrapers/report";
import { briefProblems, exitJob, settleShops } from "../lib/job-finish";

// 看門狗認這個名字（lib/watchdog.ts 的 JOB_MAX_HOURS）
const JOB = "daily-scrape";

const BLOCKED_MESSAGE =
  "資料庫是唯讀狀態，本次抓取不會存進任何資料，直接以失敗結束。";

async function main() {
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.split("=")[1]) : undefined;

  if (isWriteBlocked(await getDb())) {
    console.error(BLOCKED_MESSAGE);
    process.exit(1);
  }

  console.log("Starting scrape...");
  const summary = await runScrape({ limit });

  for (const item of summary.items) {
    if (item.ok) {
      console.log(`  OK: ${item.name} - NT$${item.price} - ${item.stockStatus}`);
    } else {
      console.error(`  FAILED: ${item.url}`, item.error);
    }
  }

  const enrichError =
    summary.enrichment && "error" in summary.enrichment ? summary.enrichment.error : null;
  const rules = { budgetIsProblem: true };
  reportShops("每日抓取", summary.shops, {
    ...rules,
    notes: [
      `合計：找到 ${summary.totalFound}、成功 ${summary.success}、失敗 ${summary.failed}、跳過 ${summary.skipped}（補款賣場）`,
      enrichError ? `整理步驟失敗：${enrichError}` : `整理：${JSON.stringify(summary.enrichment)}`,
      `清掉過期的瀏覽數 ${summary.purgedViews ?? 0} 列`,
    ],
  });
  // 哪一家出問題會各自記下來（連續好幾天才寄信）；整支排程只有自己壞了才亮紅燈
  const { fatal } = await settleShops(await getDb(), JOB, summary.shops, rules);
  // 整理步驟（分級、同款配對、分組、熱門分數、自動放行）失敗要讓排程亮紅燈，
  // 否則這些資料會悄悄停止更新而沒人知道
  if (enrichError) fatal.push(`整理步驟失敗：${enrichError}`);
  if (fatal.length > 0) {
    console.error(`本次抓取有問題，以失敗結束：\n  ${fatal.join("\n  ")}`);
    await exitJob(JOB, false, briefProblems(fatal));
  }
  // 資料庫連線還開著，不主動結束的話程式會多等二十秒才收工
  await exitJob(JOB, true, `成功 ${summary.success} 件、跳過 ${summary.skipped} 件`);
}

main().catch(async (err) => {
  console.error(err);
  await exitJob(JOB, false, err instanceof Error ? err.message : String(err));
});
