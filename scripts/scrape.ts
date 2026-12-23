import { runScrape } from "../lib/scrape-runner";
import { getDb, isWriteBlocked } from "../lib/db/client";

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
  console.log(`Found ${summary.totalFound} product URLs`);

  for (const item of summary.items) {
    if (item.ok) {
      console.log(`  OK: ${item.name} - NT$${item.price} - ${item.stockStatus}`);
    } else {
      console.error(`  FAILED: ${item.url}`, item.error);
    }
  }

  console.log(
    `Done. ${summary.success} succeeded, ${summary.failed} failed, ${summary.skipped} skipped (補款賣場).`,
  );
  // 一筆都沒存進去卻有失敗：讓 GitHub Actions 亮紅燈，不再假裝成功
  // 整理步驟（分級、同款配對、分組、熱門分數、自動放行）失敗要讓排程亮紅燈，
  // 否則這些資料會悄悄停止更新而沒人知道
  if (summary.enrichment && "error" in summary.enrichment) {
    console.error("抓取後的整理步驟失敗：", summary.enrichment.error);
    process.exit(1);
  }
  if (summary.success === 0 && summary.failed > 0) {
    console.error("本次抓取沒有任何一筆成功寫入，以失敗結束。");
    process.exit(1);
  }
  // 資料庫連線還開著，不主動結束的話程式會多等二十秒才收工
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
