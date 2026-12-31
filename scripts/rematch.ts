// 用目前的規則重算全部同款配對與分組（2026-12-30 配對規則重寫後要跑一次）。
// 用法：npx tsx scripts/rematch.ts                 ← 只印統計，不寫入
//       npx tsx scripts/rematch.ts --apply         ← 寫入 listing_matches 與三個 group_ 欄位
//       npx tsx scripts/rematch.ts --groups-only   ← 不重算配對，只依目前價格／庫存重算分組（可加 --apply）
import { getDb } from "../lib/db/client";
import { regroupListings, rematchListings } from "../lib/regroup";

async function main() {
  const apply = process.argv.includes("--apply");
  const db = await getDb();
  if (!process.argv.includes("--groups-only")) {
    const r = await rematchListings(db, { apply });
    console.log(`配對（兩個方向各算一筆）：${r.pairsBefore} → ${r.pairs}`);
    print(r);
  } else {
    print(await regroupListings(db, { apply }));
  }
  console.log(apply ? "已寫入" : "（未寫入；加 --apply 才會寫入）");
}

function print(r: { groups: number; members: number; changed: number }) {
  console.log(`「N 家在賣」的卡片：${r.groups}；有同款的商品：${r.members} 件；分組欄位有變動：${r.changed} 列`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
