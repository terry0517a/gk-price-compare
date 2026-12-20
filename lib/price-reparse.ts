import type { Db } from "./db/driver";
import { toListingPrices } from "./pricing";
import type { ScrapedProduct } from "./scrapers/types";

// 既有商品補上全款／訂金（2026-11-06）：有存版本的直接重算；沒有版本資料的重抓頁面。
// price_parsed_at 是進度標記：NULL＝尚未用新規則解析，重跑時從斷點續做

export interface RescrapeTarget {
  id: number;
  sourceUrl: string;
}

export async function selectRescrapeBatch(
  db: Db,
  distributor: string,
  limit: number,
): Promise<RescrapeTarget[]> {
  const result = await db.execute({
    sql: `SELECT id, source_url FROM listings
          WHERE distributor = ? AND price_parsed_at IS NULL
          ORDER BY id LIMIT ?`,
    args: [distributor, Math.max(1, Math.floor(limit))],
  });
  return result.rows.map((row) => ({ id: Number(row.id), sourceUrl: String(row.source_url) }));
}

export async function applyReparsedPrices(
  db: Db,
  id: number,
  product: Pick<ScrapedProduct, "name" | "price" | "variants" | "description">,
  now: string,
): Promise<void> {
  const prices = toListingPrices(product);
  await db.execute({
    sql: `UPDATE listings SET price = ?, full_price = ?, deposit_price = ?, variants_json = ?, price_parsed_at = ?
          WHERE id = ?`,
    args: [
      prices.price,
      prices.fullPrice,
      prices.depositPrice,
      product.variants ? JSON.stringify(product.variants) : null,
      now,
      id,
    ],
  });
}

// 商品頁已不存在（404/410）：標記為已處理，不再每晚重抓；價格維持原樣、全款仍未知
export async function markPriceParsed(db: Db, id: number, now: string): Promise<void> {
  await db.execute({ sql: "UPDATE listings SET price_parsed_at = ? WHERE id = ?", args: [now, id] });
}

export interface RecomputeCounts {
  full: number;
  depositOnly: number;
  unknown: number;
}

const WRITE_CHUNK = 500;

export async function recomputeStoredPrices(
  db: Db,
  // all＝連已解析過的也重算（規則修正後補救）；版本資料都還在，重算是安全的
  options: { apply: boolean; now: string; all?: boolean },
): Promise<{ stats: Record<string, RecomputeCounts>; updated: number }> {
  const result = await db.execute(
    `SELECT id, distributor, name, price, variants_json FROM listings
     WHERE ${options.all ? "" : "price_parsed_at IS NULL AND "}variants_json IS NOT NULL
     ORDER BY id`,
  );
  const stats: Record<string, RecomputeCounts> = {};
  const writes: { id: number; price: number; fullPrice: number | null; depositPrice: number | null }[] = [];
  for (const row of result.rows) {
    let variants;
    try {
      variants = JSON.parse(String(row.variants_json));
    } catch {
      continue; // 壞掉的版本資料留給重抓
    }
    if (!Array.isArray(variants) || variants.length === 0) continue;
    const price = Number(row.price);
    const { fullPrice, depositPrice } = toListingPrices({
      name: String(row.name),
      price,
      variants,
      description: null,
    });
    const s = (stats[String(row.distributor)] ??= { full: 0, depositOnly: 0, unknown: 0 });
    if (fullPrice !== null) s.full++;
    else if (depositPrice !== null) s.depositOnly++;
    else s.unknown++;
    writes.push({ id: Number(row.id), price: fullPrice ?? price, fullPrice, depositPrice });
  }

  if (!options.apply) return { stats, updated: 0 };
  // 一批一句 UPDATE：逐列更新要四萬多次往返，連雲端資料庫要跑半小時
  for (let i = 0; i < writes.length; i += WRITE_CHUNK) {
    const chunk = writes.slice(i, i + WRITE_CHUNK);
    await db.execute({
      sql: `UPDATE listings AS l
            SET price = v.price, full_price = v.full_price, deposit_price = v.deposit_price, price_parsed_at = ?
            FROM (VALUES ${chunk.map(() => "(?::int, ?::float8, ?::float8, ?::float8)").join(", ")})
              AS v(id, price, full_price, deposit_price)
            WHERE l.id = v.id`,
      args: [options.now, ...chunk.flatMap((w) => [w.id, w.price, w.fullPrice, w.depositPrice])],
    });
  }
  return { stats, updated: writes.length };
}
