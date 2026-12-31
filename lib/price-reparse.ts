import { usableImageUrl } from "./db/client";
import type { Db } from "./db/driver";
import { stricterRatingSql } from "./image-review";
import { isUnlistable, toListingPrices } from "./pricing";
import { isExplicitChildName } from "./rerate";
import { createDbWrite } from "./scrapers/db-write";
import { HttpError } from "./scrapers/fetch";
import { toProductFields } from "./scrapers/product-fields";
import { attempted, failureRateTooHigh, newShopStats, noteError, noteStop, type ShopStats } from "./scrapers/report";
import { isRedirectedHome, RobotsDisallowedError, ShopStoppedError, type ShopSession } from "./scrapers/session";
import { isPlaceholderPrice, NoProductDataError, type ScrapedProduct } from "./scrapers/types";

// 既有商品的輪替重抓。原本（2026-11-06）只補全款／訂金，補完後改成常態工作：
// 輪流重抓已收錄的商品頁，更新品名、價格、庫存、圖片。
// price_parsed_at 是第一階段的進度標記：NULL＝尚未用新規則解析，重跑時從斷點續做

export interface RescrapeTarget {
  id: number;
  sourceUrl: string;
}

// 每家每晚最多輪替更新幾件（約 0.8 秒一件，2500 件約 35 分鐘；最大的一家約兩週輪完一圈）
export const REFRESH_PER_RUN = 2500;
// 已售完的很少再開賣：30 天看一次就好，最多占五分之一的名額，買得到的優先
export const SOLD_OUT_REFRESH_DAYS = 30;
const SOLD_OUT_SHARE = 0.2;
// 剛看過的不重複看：手動觸發與排程同一天各跑一次時，不會把同一批頁面抓兩遍
const MIN_RECHECK_HOURS = 18;
// 連續失敗幾次就當作買不到
export const MAX_FAILS = 3;

// 最後一次嘗試（成功或失敗）的時間；失敗的因此會排到隊尾，不會每晚卡在最前面
const LAST_TRIED = "GREATEST(scraped_at, COALESCE(last_checked_at, ''))";

export async function selectRescrapeBatch(
  db: Db,
  distributor: string,
  limit: number,
  now: Date = new Date(),
): Promise<RescrapeTarget[]> {
  const size = Math.max(1, Math.floor(limit));
  const ago = (hours: number) => new Date(now.getTime() - hours * 3600_000).toISOString();
  const toTargets = (rows: Record<string, unknown>[]) =>
    rows.map((row) => ({ id: Number(row.id), sourceUrl: String(row.source_url) }));

  const unparsed = await db.execute({
    sql: `SELECT id, source_url FROM listings
          WHERE distributor = ? AND price_parsed_at IS NULL AND duplicate_of IS NULL
            AND (last_checked_at IS NULL OR last_checked_at < ?)
          ORDER BY last_checked_at NULLS FIRST, id LIMIT ?`,
    args: [distributor, ago(MIN_RECHECK_HOURS), size],
  });
  const targets = toTargets(unparsed.rows);
  if (targets.length >= size) return targets;

  // 輪流更新最久沒看的商品。每日抓取只抓各店最新的幾十件、目錄補抓會跳過已收錄的網址，
  // 所以既有商品的價格與庫存原本入庫後就不會再更新（2026-12-20 檢查：93% 的商品 3–8 週沒更新過）
  const room = Math.min(REFRESH_PER_RUN, size - targets.length);
  const oldest = async (condition: string, before: string) =>
    toTargets(
      (
        await db.execute({
          sql: `SELECT id, source_url FROM listings
                WHERE distributor = ? AND price_parsed_at IS NOT NULL AND review_status <> 'hidden'
                  AND duplicate_of IS NULL AND ${condition} AND ${LAST_TRIED} < ?
                ORDER BY ${LAST_TRIED}, id LIMIT ?`,
          args: [distributor, before, room],
        })
      ).rows,
    );
  const buyable = await oldest("stock_status <> 'sold_out'", ago(MIN_RECHECK_HOURS));
  const soldOut = await oldest("stock_status = 'sold_out'", ago(SOLD_OUT_REFRESH_DAYS * 24));
  const soldOutRoom = Math.max(Math.floor(room * SOLD_OUT_SHARE), room - buyable.length);
  const soldOutPicked = soldOut.slice(0, soldOutRoom);
  return [...targets, ...buyable.slice(0, room - soldOutPicked.length), ...soldOutPicked];
}

export async function applyReparsedPrices(
  db: Db,
  id: number,
  product: Pick<ScrapedProduct, "name" | "price" | "variants" | "description"> &
    Partial<Pick<ScrapedProduct, "stockStatus" | "imageUrl">>,
  now: string,
): Promise<void> {
  const fields = toProductFields({ stockStatus: "preorder", imageUrl: null, ...product });
  // 重抓後變成佔位價（店家改標 99999 等）：價格欄位不動，其餘照常更新
  const keepPrice = isPlaceholderPrice(fields.price);
  const rating = stricterRatingSql(":contentRating", "image_rating");
  await db.execute({
    sql: `UPDATE listings SET
            name = :name,
            series = :series,
            -- 與新抓時（upsertListing）同一條規則：人工分級不動，其餘取名稱與看圖結果較嚴格者
            content_rating = CASE WHEN rating_source = 'manual' THEN content_rating ELSE ${rating} END,
            -- 圖片與描述這次沒抓到就留著原本的；圖片網址變了，看圖審核會自己重新排隊
            image_url = COALESCE(:imageUrl, image_url),
            description = COALESCE(:description, description),
            ${keepPrice ? "" : "price = :price, full_price = :fullPrice, deposit_price = :depositPrice, variants_json = :variantsJson,"}
            stock_status = COALESCE(:stockStatus, stock_status),
            image_rating = CASE WHEN :nameBlocked = 1 THEN 'blocked' ELSE image_rating END,
            -- 改名成補款賣場或客人專屬頁：新抓時不收錄，既有的就隱藏。
            -- 品名寫明是兒童角色的成人向商品也不收錄（站長人工放行過的除外）
            review_status = CASE WHEN :unlistable = 1 THEN 'hidden'
                                 WHEN :nameBlocked = 1 AND rating_source <> 'manual' THEN 'hidden'
                                 ELSE review_status END,
            fail_count = 0, last_checked_at = :now, price_parsed_at = :now, scraped_at = :now
          WHERE id = :id`,
    args: {
      id,
      now,
      name: fields.name,
      series: fields.series,
      contentRating: fields.contentRating,
      imageUrl: usableImageUrl(fields.imageUrl),
      description: fields.description,
      price: fields.price,
      fullPrice: fields.fullPrice,
      depositPrice: fields.depositPrice,
      variantsJson: fields.variants ? JSON.stringify(fields.variants) : null,
      stockStatus: product.stockStatus ? fields.stockStatus : null,
      unlistable: isUnlistable(fields.name) ? 1 : 0,
      nameBlocked: isExplicitChildName(fields.name) ? 1 : 0,
    },
  });
}

// 頁面沒了＝買不到了：一併標成售完，並更新時間讓它排到輪替的最後面
export async function markPriceParsed(db: Db, id: number, now: string): Promise<void> {
  await db.execute({
    sql: `UPDATE listings SET price_parsed_at = ?, scraped_at = ?, last_checked_at = ?, stock_status = 'sold_out' WHERE id = ?`,
    args: [now, now, now, id],
  });
}

// 這次沒抓成功：排到隊尾；countFail 時連續失敗加一，滿 3 次標售完
export async function recordRescrapeFailure(db: Db, id: number, now: string, countFail: boolean): Promise<void> {
  if (!countFail) {
    await db.execute({ sql: "UPDATE listings SET last_checked_at = ? WHERE id = ?", args: [now, id] });
    return;
  }
  await db.execute({
    sql: `UPDATE listings SET fail_count = fail_count + 1, last_checked_at = :now,
            stock_status = CASE WHEN fail_count + 1 >= ${MAX_FAILS} THEN 'sold_out' ELSE stock_status END,
            price_parsed_at = CASE WHEN fail_count + 1 >= ${MAX_FAILS} THEN COALESCE(price_parsed_at, :now) ELSE price_parsed_at END
          WHERE id = :id`,
    args: { id, now },
  });
}

// 重抓一家店的一批商品
export async function rescrapeShop(
  db: Db,
  session: ShopSession,
  parse: (html: string) => ScrapedProduct,
  batch: number,
): Promise<ShopStats> {
  const stats = newShopStats(session.shop);
  const write = createDbWrite(stats, session);

  // 這兩種先記著，整批跑完再決定：店家改版或整站轉址時，每一頁都會長得像「已下架」
  const looksGone: number[] = [];
  const failures: number[] = [];

  for (const target of await selectRescrapeBatch(db, session.shop, batch)) {
    const now = () => new Date().toISOString();
    let product: ScrapedProduct;
    try {
      const page = await session.page(target.sourceUrl);
      if (isRedirectedHome(target.sourceUrl, page.finalUrl)) throw new NoProductDataError("商品頁被轉回首頁");
      product = parse(page.html);
    } catch (err) {
      if (err instanceof ShopStoppedError) break;
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof RobotsDisallowedError) {
        stats.disallowed++;
        await write(() => recordRescrapeFailure(db, target.id, now(), false));
      } else if (err instanceof HttpError && (err.status === 404 || err.status === 410)) {
        if (await write(() => markPriceParsed(db, target.id, now()))) stats.gone++;
      } else {
        const gone = err instanceof NoProductDataError;
        (gone ? looksGone : failures).push(target.id);
        if (!gone) stats.failed++;
        noteError(stats, `${target.sourceUrl.slice(-40)} ${message}`);
        // 先排到隊尾：就算這一輪中途被取消，下一輪也不會又從同一批開始
        await write(() => recordRescrapeFailure(db, target.id, now(), false));
      }
      continue;
    }
    if (await write(() => applyReparsedPrices(db, target.id, product, now()))) stats.ok++;
  }

  // 整家都怪怪的（失敗加疑似下架超過三成），或被擋到停手：問題在店家或解析器，不能算到個別商品頭上，
  // 否則店家一改版，三天內整家商品都會被標成售完
  const shopWide =
    session.stopKind === "blocked" ||
    failureRateTooHigh(stats.failed + looksGone.length, attempted(stats) + looksGone.length);
  const now = new Date().toISOString();
  if (shopWide) {
    stats.failed += looksGone.length;
  } else {
    for (const id of looksGone) if (await write(() => markPriceParsed(db, id, now))) stats.gone++;
    for (const id of failures) await write(() => recordRescrapeFailure(db, id, now, true));
  }
  noteStop(stats, session);
  return stats;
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
    const stored = Number(row.price);
    const { price: derived, fullPrice, depositPrice } = toListingPrices({
      name: String(row.name),
      price: stored,
      variants,
      description: null,
    });
    // 全款不明時標價放訂金（和新抓時一致）；算出來是佔位價就留著原本的
    const price = isPlaceholderPrice(derived) ? stored : derived;
    const s = (stats[String(row.distributor)] ??= { full: 0, depositOnly: 0, unknown: 0 });
    if (fullPrice !== null) s.full++;
    else if (depositPrice !== null) s.depositOnly++;
    else s.unknown++;
    writes.push({ id: Number(row.id), price, fullPrice, depositPrice });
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
