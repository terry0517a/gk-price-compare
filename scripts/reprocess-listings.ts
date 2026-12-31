// 用目前的規則把既有商品重新整理一次：清掉客人專屬的版本、重算價格、隱藏不是商品的頁面、重判作品。
// 用法：npx tsx scripts/reprocess-listings.ts          ← 只印出會改什麼（不寫入）
//       npx tsx scripts/reprocess-listings.ts --apply  ← 寫入
// 只改得到的欄位，不刪任何資料；重跑不會再有變化。跑完要接著跑一次每日整理，重新分組
import { getDb } from "../lib/db/client";
import type { Db } from "../lib/db/driver";
import { detectSeries } from "../lib/matching";
import { cleanVariants, isUnlistable, toListingPrices, variantsToStore } from "../lib/pricing";
import { isPlaceholderPrice, type ProductVariant } from "../lib/scrapers/types";

interface Row {
  id: number;
  name: string;
  price: number;
  fullPrice: number | null;
  depositPrice: number | null;
  variantsJson: string | null;
  series: string | null;
  reviewStatus: string;
  ratingSource: string | null;
}

interface Change {
  id: number;
  name: string;
  before: Row;
  after: Pick<Row, "price" | "fullPrice" | "depositPrice" | "variantsJson" | "series" | "reviewStatus">;
}

function parseVariants(json: string | null): ProductVariant[] | null {
  if (!json) return null;
  try {
    const value = JSON.parse(json);
    return Array.isArray(value) && value.length ? value : null;
  } catch {
    return null; // 壞掉的版本資料留給重抓
  }
}

export function reprocessRow(row: Row): Change["after"] {
  const after = {
    price: row.price,
    fullPrice: row.fullPrice,
    depositPrice: row.depositPrice,
    variantsJson: row.variantsJson,
    series: detectSeries(row.name),
    reviewStatus: row.reviewStatus,
  };
  // 站長親自審核通過的商品不因品名規則下架
  const approvedByOwner = row.ratingSource === "manual" && row.reviewStatus === "approved";
  if (isUnlistable(row.name) && !approvedByOwner) after.reviewStatus = "hidden";

  const variants = parseVariants(row.variantsJson);
  // 價格一律用清掉客人專屬項目之後的清單算：存回去的就是這份，重跑才會得到同樣結果
  const cleaned = cleanVariants(variants);
  // 沒有版本資料的商品，只處理填錯的離譜價格；其他保留原本（可能來自描述）的判斷
  const insane = row.price < 50 || row.price > 3_000_000;
  if (variants || insane) {
    const prices = toListingPrices({ name: row.name, price: row.price, variants: cleaned, description: null });
    if (!isPlaceholderPrice(prices.price)) Object.assign(after, prices);
    else Object.assign(after, { fullPrice: prices.fullPrice, depositPrice: prices.depositPrice });
  }
  if (variants && cleaned && cleaned.length !== variants.length) {
    // 和爬蟲寫入時用同一個函式：只剩一個一般版本就不必存版本清單
    const stored = variantsToStore(variants);
    after.variantsJson = stored ? JSON.stringify(stored) : null;
  }
  return after;
}

const FIELDS = {
  versions: (c: Change) => c.before.variantsJson !== c.after.variantsJson,
  price: (c: Change) => c.before.price !== c.after.price,
  fullPrice: (c: Change) => c.before.fullPrice !== c.after.fullPrice,
  depositPrice: (c: Change) => c.before.depositPrice !== c.after.depositPrice,
  hidden: (c: Change) => c.before.reviewStatus !== c.after.reviewStatus,
  series: (c: Change) => c.before.series !== c.after.series,
};

const WRITE_CHUNK = 500;

export async function reprocessListings(db: Db, options: { apply: boolean }): Promise<Change[]> {
  const result = await db.execute(
    `SELECT id, name, price, full_price, deposit_price, variants_json, series, review_status, rating_source
     FROM listings ORDER BY id`,
  );
  const changes: Change[] = [];
  for (const r of result.rows) {
    const before: Row = {
      id: Number(r.id),
      name: String(r.name),
      price: Number(r.price),
      fullPrice: r.full_price === null ? null : Number(r.full_price),
      depositPrice: r.deposit_price === null ? null : Number(r.deposit_price),
      variantsJson: r.variants_json === null ? null : String(r.variants_json),
      series: r.series === null ? null : String(r.series),
      reviewStatus: String(r.review_status),
      ratingSource: r.rating_source === null ? null : String(r.rating_source),
    };
    const change = { id: before.id, name: before.name, before, after: reprocessRow(before) };
    if (Object.values(FIELDS).some((changed) => changed(change))) changes.push(change);
  }
  if (!options.apply) return changes;

  // 一批一句 UPDATE：逐列更新連雲端資料庫要跑很久
  for (let i = 0; i < changes.length; i += WRITE_CHUNK) {
    const chunk = changes.slice(i, i + WRITE_CHUNK);
    await db.execute({
      sql: `UPDATE listings AS l
            SET price = v.price, full_price = v.full_price, deposit_price = v.deposit_price,
                variants_json = v.variants_json, series = v.series, review_status = v.review_status
            FROM (VALUES ${chunk.map(() => "(?::int, ?::float8, ?::float8, ?::float8, ?::text, ?::text, ?::text)").join(", ")})
              AS v(id, price, full_price, deposit_price, variants_json, series, review_status)
            WHERE l.id = v.id`,
      args: chunk.flatMap(({ id, after: a }) => [
        id,
        a.price,
        a.fullPrice,
        a.depositPrice,
        a.variantsJson,
        a.series,
        a.reviewStatus,
      ]),
    });
  }
  // 代表商品被下架時，同組的其他家要各自獨立顯示，否則會跟著從列表消失
  const hidden = changes.filter(FIELDS.hidden).map((c) => c.id);
  for (let i = 0; i < hidden.length; i += WRITE_CHUNK) {
    const ids = hidden.slice(i, i + WRITE_CHUNK);
    const marks = ids.map(() => "?").join(", ");
    await db.execute({
      sql: `UPDATE listings SET group_lead_id = NULL, group_sellers = 1, group_min_price = NULL
            WHERE id IN (${marks}) OR group_lead_id IN (${marks})`,
      args: [...ids, ...ids],
    });
  }
  return changes;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const db = await getDb();
  const changes = await reprocessListings(db, { apply });
  const titles = {
    versions: "清掉客人專屬版本",
    price: "標價改變",
    fullPrice: "全款價改變",
    depositPrice: "訂金改變",
    hidden: "不是商品，改為隱藏",
    series: "作品分類改變",
  };
  for (const [key, title] of Object.entries(titles)) {
    const hit = changes.filter(FIELDS[key as keyof typeof FIELDS]);
    console.log(`\n${title}：${hit.length} 件`);
    for (const { id, name, before, after } of hit.slice(0, 8)) {
      // 版本名稱裡有客人姓名，不印出內容
      const detail =
        key === "versions" || key === "hidden"
          ? ""
          : `　${before[key as "price"]} → ${after[key as "price"]}`;
      console.log(`  #${id} ${name.slice(0, 50)}${detail}`);
    }
  }
  console.log(apply ? `\n已寫入 ${changes.length} 件` : `\n共 ${changes.length} 件會改變（未寫入；加 --apply 才會寫入）`);
}

if (process.argv[1]?.endsWith("reprocess-listings.ts")) {
  main().then(
    () => process.exit(0),
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
