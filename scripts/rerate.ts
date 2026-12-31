// 依目前的規則重算所有商品的分級（2026-12-30）：品名關鍵字＋已存的看圖分數＋人工分級，再與同款取最嚴格者。
// 不重新下載圖片。規則在 lib/image-review.ts 與 lib/rerate.ts。
// 用法：npx tsx scripts/rerate.ts          ← 只印出會改什麼，不寫入
//       npx tsx scripts/rerate.ts --apply  ← 寫入
// 人工標過的只會升級、不會降級，也不會被自動隱藏；人工下架的完全不動。
// 兒童外觀的成人圖改成隱藏（image_rating='blocked'），不刪除資料。
import { applyRerates, getDb, getRerateInput, isWriteBlocked } from "../lib/db/client";
import { computeRerates, type RerateChange } from "../lib/rerate";

const LABEL: Record<string, string> = { general: "一般", suggestive: "性感系", adult: "18+" };

function count(items: string[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const item of items) result.set(item, (result.get(item) ?? 0) + 1);
  return result;
}

const examples = (changes: RerateChange[]) => changes.slice(0, 10).map((c) => c.id).join(", ");

async function main() {
  const apply = process.argv.includes("--apply");
  const db = await getDb();
  if (apply && isWriteBlocked(db)) {
    console.error("資料庫是唯讀狀態，無法寫入。");
    process.exit(1);
  }
  const { rows, pairs } = await getRerateInput(db);
  const changes = computeRerates(rows, pairs);
  const status = new Map(rows.map((r) => [r.id, r]));
  const manual = changes.filter((c) => status.get(c.id)!.ratingSource === "manual");

  console.log(`商品 ${rows.length} 件、同款配對 ${pairs.length} 筆；有變動 ${changes.length} 件（其中人工分級 ${manual.length} 件）`);
  const hidden = changes.filter((c) => c.hide);
  console.log(`\n改成隱藏（不收錄）：${hidden.length} 件　例：${examples(hidden)}`);
  console.log("\n分級轉移（不含隱藏的）");
  const moved = changes.filter((c) => !c.hide && c.rating !== c.previousRating);
  const key = (c: RerateChange) => `${LABEL[c.previousRating]} → ${LABEL[c.rating]}`;
  for (const [k, n] of [...count(moved.map(key))].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${k}\t${n} 件　例：${examples(moved.filter((c) => key(c) === k))}`);
  }
  const noted = changes.filter((c) => !c.hide && c.rating === c.previousRating);
  console.log(`\n只更新看圖結果欄位、所在專區不變：${noted.length} 件`);
  const kept = rows.filter((r) => r.ratingSource === "manual" && r.reviewStatus === "approved");
  const change = new Map(changes.map((c) => [c.id, c]));
  const exempt = kept.filter((r) => (change.get(r.id)?.imageRating ?? r.imageRating) === "blocked");
  console.log(`符合不收錄、但站長人工放行過所以只放 18+：${exempt.length} 件　id：${exempt.map((r) => r.id).join(", ")}`);
  // 不收錄的規則若日後放寬，已隱藏的不會自動恢復（分不清是因為這個、還是因為佔位價或重複而隱藏）
  const stale = changes.filter((c) => c.previousImageRating === "blocked" && c.imageRating !== "blocked");
  if (stale.length > 0) console.log(`原本不收錄、依新規則不再符合（仍維持隱藏）：${stale.length} 件　例：${examples(stale)}`);

  if (apply) console.log(`\n已寫入 ${await applyRerates(db, changes)} 件`);
  else console.log("\n（未寫入；加 --apply 才會寫入）");
  await db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
