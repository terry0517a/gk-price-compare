// 每週備份（.github/workflows/weekly-backup.yml 會跑）：把商品資料寫成一個加密檔。
// 用法：npx tsx scripts/backup.ts --out=backup/gk-backup.bin
//       npx tsx scripts/backup.ts --check=backup/gk-backup.bin   ← 只檢查一個備份檔完不完整、解不解得開
// 存什麼、不存什麼、怎麼加密：見 lib/backup.ts。還原用 scripts/restore-backup.ts
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { inspectBackup, writeBackup, type BackupCounts } from "../lib/backup";
import { getDb } from "../lib/db/client";
import { exitJob } from "../lib/job-finish";
import { hasSiteSecret, siteSecret } from "../lib/site-secret";

const JOB = "weekly-backup";
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
const describe = (counts: BackupCounts) =>
  Object.entries(counts)
    .map(([table, n]) => `${table} ${n} 筆`)
    .join("、");

async function main() {
  const secret = siteSecret("backup");
  const check = arg("check");
  if (check) {
    const { header, counts } = await inspectBackup(check, secret);
    console.log(`備份檔完好：${header.createdAt} 建立；${describe(counts)}`);
    return;
  }

  const out = arg("out");
  if (!out) {
    console.error("請用 --out=檔名 指定備份檔要寫到哪裡。");
    process.exit(1);
  }
  if (!hasSiteSecret()) {
    console.warn("沒有設定資料庫連線網址：這份備份是用寫死在程式裡的固定金鑰加密的，只能拿來在本機測試。");
  }
  const db = await getDb();
  let summary: string;
  try {
    await mkdir(dirname(out), { recursive: true });
    const written = await writeBackup(db, out, secret);
    // 寫完馬上整份讀回來驗一次：解不開、筆數對不上的備份等於沒有備份
    const verified = await inspectBackup(out, secret);
    if (!verified.counts.listings) throw new Error("備份裡沒有任何商品，資料庫可能是空的");
    summary = `${describe(written.counts)}；檔案 ${megabytes(written.bytes)} MB`;
    console.log(`備份完成：${summary}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`備份失敗：${message}`);
    await exitJob(JOB, false, message.slice(0, 200));
    return;
  }
  await exitJob(JOB, true, summary);
}

main().catch((error) => {
  console.error("備份失敗：", error instanceof Error ? error.message : error);
  process.exit(1);
});
