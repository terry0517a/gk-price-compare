// 既有商品依「已存的版本資料」重算全款／訂金（2026-11-06）。
// 用法：npx tsx scripts/recompute-prices.ts          ← 只印統計，不寫入
//       npx tsx scripts/recompute-prices.ts --apply  ← 寫入（price 改存全款價）
//       加 --all：連已解析過的也依目前規則重算（規則修正後補救）
// 只處理 price_parsed_at 為 NULL 且有版本資料者；沒有版本資料的交給 rescrape-prices.ts 重抓
import { getDb } from "../lib/db/client";
import { recomputeStoredPrices } from "../lib/price-reparse";

async function main() {
  const apply = process.argv.includes("--apply");
  const db = await getDb();
  const all = process.argv.includes("--all");
  const { stats, updated } = await recomputeStoredPrices(db, { apply, all, now: new Date().toISOString() });
  console.log("代理商\t全款已知\t只有訂金\t無法判斷");
  for (const [d, s] of Object.entries(stats)) console.log(`${d}\t${s.full}\t${s.depositOnly}\t${s.unknown}`);
  console.log(apply ? `已寫入 ${updated} 筆` : "（未寫入；加 --apply 才會寫入）");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
