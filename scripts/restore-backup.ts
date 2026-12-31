// 把每週備份倒回資料庫（資料庫整個壞掉、要搬到新資料庫時用）。
// 只能倒進全新的空資料庫，不會覆蓋既有資料。備份檔是 GitHub 上「Weekly backup」那支排程每次執行附的檔案。
//
// 用法：
//   DATABASE_URL=<要倒進去的新資料庫> BACKUP_KEY_URL=<備份當時用的資料庫連線網址> \
//     npx tsx scripts/restore-backup.ts --file=gk-backup.bin            ← 只檢查備份檔、列出筆數，不寫入
//   …同上… npx tsx scripts/restore-backup.ts --file=gk-backup.bin --apply  ← 寫入
//
// 為什麼要給兩個網址：備份是用「備份當時」那個資料庫的帳密加密的；新資料庫的帳密不同，解不開。
// 所以換資料庫或換資料庫密碼之前，舊的那條連線網址要留著（或換完之後手動跑一次備份排程）。
// 兩個是同一個資料庫時（例如只是把資料清空重倒）可以不給 BACKUP_KEY_URL。
//
// 還原之後要做的事（備份不含這些，要重新算／重新抓）：
//   npx tsx scripts/rematch.ts --apply    ← 重算同款配對與合併卡片
//   商品介紹會由每晚的輪替更新陸續抓回來；回報表單的內容不在備份裡（當初已寄到站長信箱）
import { BACKUP_TABLES, inspectBackup, restoreBackup } from "../lib/backup";
import { getDb, isWriteBlocked } from "../lib/db/client";
import { siteSecret, siteSecretFor } from "../lib/site-secret";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

async function main() {
  const file = arg("file");
  if (!file) {
    console.error("請用 --file=檔名 指定備份檔。");
    process.exit(1);
  }
  const keyUrl = process.env.BACKUP_KEY_URL?.trim();
  const secret = keyUrl ? siteSecretFor(keyUrl, "backup") : siteSecret("backup");
  const { header, counts } = await inspectBackup(file, secret);
  console.log(`備份檔完好：${header.createdAt} 建立`);
  for (const table of header.tables) console.log(`  ${table}\t${counts[table] ?? 0} 筆`);

  if (!process.argv.includes("--apply")) {
    console.log("\n以上只是檢查，沒有寫入任何資料。確定要倒進 DATABASE_URL 指的資料庫，再加上 --apply。");
    return;
  }
  const db = await getDb();
  try {
    if (isWriteBlocked(db)) {
      console.error("資料庫是唯讀狀態，無法寫入。");
      process.exit(1);
    }
    const restored = await restoreBackup(db, file, secret);
    console.log(`\n已還原：${BACKUP_TABLES.map((t) => `${t.name} ${restored[t.name] ?? 0} 筆`).join("、")}`);
    console.log("接著請執行：npx tsx scripts/rematch.ts --apply（重算同款配對），再執行 npx tsx scripts/notify-site.ts --force");
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error("還原失敗：", error instanceof Error ? error.message : error);
  process.exit(1);
});
