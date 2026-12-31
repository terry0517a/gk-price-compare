// 把「品名寫明買不到、狀態卻是可購買」的既有商品改成售完；品名寫預購卻標現貨的改成預購。
// 規則與新抓時相同（lib/popularity.ts 的 settleStockStatus）。
// 用法：npx tsx scripts/fix-stock-status.ts          只印出會改什麼
//       npx tsx scripts/fix-stock-status.ts --apply  真的寫入，最後重新整理配對與分組（可以重複執行）
import { getDb } from "../lib/db/client";
import { enrichAndMatch } from "../lib/scrape-runner";
import { applyStockFixes, readStockFixes } from "../lib/listing-maintenance";

async function main() {
  const apply = process.argv.includes("--apply");
  const db = await getDb();
  const fixes = await readStockFixes(db);
  const counts = new Map<string, number>();
  for (const f of fixes) {
    const key = `${f.distributor}  ${f.from} → ${f.to}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  console.log(`需要修正 ${fixes.length} 件`);
  for (const [key, n] of [...counts].sort()) console.log(`  ${key}  ${n}`);
  if (!apply) {
    console.log("以上只是預覽，沒有寫入。確認後加 --apply 執行。");
    process.exit(0);
  }
  await applyStockFixes(db, fixes);
  console.log(`完成。再檢查一次：剩下 ${(await readStockFixes(db)).length} 件`);
  // 代表變成售完的同款分組，要重新挑代表，否則整組會從列表消失
  console.log("重新整理配對與分組（約一兩分鐘）…");
  console.log(JSON.stringify(await enrichAndMatch(db)));
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
