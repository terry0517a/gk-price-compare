// 既有商品的輪替重抓：每家挑一批最久沒看的商品頁，更新品名、價格、庫存、圖片，最後重新整理全庫。
// 用法：npx tsx scripts/rescrape-prices.ts [--distributor=ID] [--batch=6000] [--minutes=240]
// 各家並行（各自節流）；挑選規則與失敗處理在 lib/price-reparse.ts，中斷後重跑從斷點續做。
import { getDb, isWriteBlocked } from "../lib/db/client";
import { enrichAndMatch, PRODUCT_PARSERS } from "../lib/scrape-runner";
import { rescrapeShop } from "../lib/price-reparse";
import { newShopStats, reportShops } from "../lib/scrapers/report";
import { ShopSession } from "../lib/scrapers/session";
import { briefProblems, exitJob, settleShops } from "../lib/job-finish";

// 看門狗認這個名字（lib/watchdog.ts 的 JOB_MAX_HOURS）
const JOB = "price-rescrape";

const THROTTLE_MS = 800;

function arg(name: string): string | undefined {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
}

async function main() {
  const only = arg("distributor");
  const batch = Number(arg("batch") ?? 6000);
  // 要早於 workflow 的時限結束，留時間給結尾整理
  const budgetMs = Number(arg("minutes") ?? 240) * 60_000;
  const ids = only ? [only] : Object.keys(PRODUCT_PARSERS);
  if (only && !PRODUCT_PARSERS[only]) throw new Error(`未知的代理商：${only}`);
  const db = await getDb();
  if (isWriteBlocked(db)) throw new Error("資料庫是唯讀狀態，重抓不會存進任何資料，直接以失敗結束。");

  const shops = await Promise.all(
    ids.map(async (id) => {
      const session = new ShopSession(id, { throttleMs: THROTTLE_MS, budgetMs });
      try {
        return await rescrapeShop(db, session, PRODUCT_PARSERS[id], batch);
      } catch (err) {
        // 連待抓清單都讀不出來：是資料庫的問題，其他家照常跑完
        return { ...newShopStats(id), dbErrors: 1, errors: [err instanceof Error ? err.message : String(err)] };
      }
    }),
  );

  // 價格與庫存變了，同款分組的家數、最低價、代表，以及價格快照都要跟著重算
  let enrichNote: string;
  let enrichError: string | null = null;
  try {
    enrichNote = `整理：${JSON.stringify(await enrichAndMatch(db))}`;
  } catch (err) {
    enrichError = `整理步驟失敗：${err instanceof Error ? err.message : err}`;
    enrichNote = enrichError;
  }

  reportShops("輪替重抓", shops, { notes: [enrichNote] });
  const { fatal } = await settleShops(db, JOB, shops);
  if (enrichError) fatal.push(enrichError);
  if (fatal.length > 0) {
    console.error(`本次重抓有問題，以失敗結束：\n  ${fatal.join("\n  ")}`);
    await exitJob(JOB, false, briefProblems(fatal));
  }
  const total = (pick: (s: (typeof shops)[number]) => number) => shops.reduce((sum, s) => sum + pick(s), 0);
  await exitJob(JOB, true, `更新 ${total((s) => s.ok)} 件、已下架 ${total((s) => s.gone)} 件`);
}

main().catch(async (err) => {
  console.error(err);
  await exitJob(JOB, false, err instanceof Error ? err.message : String(err));
});
