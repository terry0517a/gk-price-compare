import { getDb } from "../lib/db/client";
import { refreshSite } from "../lib/job-finish";

// 排程的最後一步：通知網站「資料更新了」，並預先把入口頁的快取建好。
// 用法：npx tsx scripts/notify-site.ts           資料和上次通知時一樣就略過
//       npx tsx scripts/notify-site.ts --force   一定通知（手動跑過資料修正腳本之後用）
// 失敗不讓整個流程變紅（資料已經寫進資料庫了）；連續失敗時由看門狗寄信通知
async function main() {
  const db = await getDb();
  try {
    console.log(await refreshSite(db, { force: process.argv.includes("--force") }));
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.warn("通知網站失敗：", error instanceof Error ? error.message : error);
});
