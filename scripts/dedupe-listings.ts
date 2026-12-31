// 合併被收錄兩次的商品（同一家店、同一個商品頁、不同的網址寫法），並把所有網址改成統一寫法。
// 保留編號最小的那筆（收藏與價格歷史掛在它身上），新資料併過去；其餘改成隱藏，不刪除。
// 用法：npx tsx scripts/dedupe-listings.ts          只印出會改什麼
//       npx tsx scripts/dedupe-listings.ts --apply  真的寫入（可以重複執行）
import { getDb } from "../lib/db/client";
import { applyDedupe, readDedupePlan } from "../lib/listing-maintenance";

function countBy(rows: { distributor: string }[]): string {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.distributor, (counts.get(r.distributor) ?? 0) + 1);
  return [...counts].map(([d, n]) => `${d} ${n}`).join("、") || "無";
}

async function main() {
  const apply = process.argv.includes("--apply");
  const db = await getDb();
  const plan = await readDedupePlan(db);
  const hidden = plan.groups.reduce((n, g) => n + g.ids.length - 1, 0);
  console.log(`重複收錄：${plan.groups.length} 組（${countBy(plan.groups)}），會隱藏 ${hidden} 筆`);
  console.log(`只需要改網址寫法：${plan.renames.length} 筆（${countBy(plan.renames)}）`);
  for (const g of plan.groups.slice(0, 5)) console.log(`  例：保留 ${g.ids[0]}，隱藏 ${g.ids.slice(1).join("、")}  ${g.url}`);

  if (!apply) {
    console.log("以上只是預覽，沒有寫入。確認後加 --apply 執行。");
    process.exit(0);
  }
  await applyDedupe(db, plan, (done) => console.log(`  已合併 ${done}/${plan.groups.length} 組`));
  const left = await readDedupePlan(db);
  console.log(`完成。再檢查一次：剩下重複 ${left.groups.length} 組、待改網址 ${left.renames.length} 筆`);
  process.exit(left.groups.length + left.renames.length > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
