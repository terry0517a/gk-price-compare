// 目錄補抓的核心（scripts/backfill-catalog.ts 呼叫）：列出一家店的全部商品網址，抓一批還沒收錄的。
import {
  markBackfillSkipped,
  recordBackfillFailures,
  upsertBackfillProgress,
  upsertListing,
} from "./db/client";
import type { Db } from "./db/driver";
import { toNewListing } from "./scrape-runner";
import { createDbWrite } from "./scrapers/db-write";
import { newShopStats, noteError, noteStop, type ShopStats } from "./scrapers/report";
import { RobotsDisallowedError, ShopStoppedError, type ShopSession } from "./scrapers/session";
import { isUnlistable, type ScrapedProduct } from "./scrapers/types";
import { normalizeSourceUrl } from "./source-url";

export interface CatalogSource {
  id: string;
  allUrls: (get: (url: string) => Promise<string>) => Promise<string[]>;
  parse: (html: string) => ScrapedProduct;
  shouldSkip?: (p: ScrapedProduct) => boolean;
}

export interface BackfillResult {
  stats: ShopStats;
  // 開始前還有幾件沒收錄；列表讀不到時是 null（不能當成「收完了」）
  missing: number | null;
}

// known＝已入庫、已判定不收錄、已放棄的網址（統一寫法）
export async function backfillShop(
  db: Db,
  session: ShopSession,
  source: CatalogSource,
  known: Set<string>,
  batch: number,
): Promise<BackfillResult> {
  const stats = newShopStats(source.id, 0);
  let todo: string[];
  let missing: number;
  try {
    const all = [...new Set((await source.allUrls(session.list)).map(normalizeSourceUrl))];
    stats.found = all.length;
    const fresh = all.filter((url) => !known.has(url));
    missing = fresh.length;
    todo = fresh.slice(0, batch);
  } catch (err) {
    stats.found = null;
    stats.listError = err instanceof Error ? err.message : String(err);
    noteStop(stats, session);
    return { stats, missing: null };
  }

  const write = createDbWrite(stats, session);
  // 列表 0 筆是店家改版，不能把「全站總數」寫成 0
  if (stats.found > 0) await write(() => upsertBackfillProgress(db, source.id, stats.found!));

  const failures: string[] = [];
  for (const url of todo) {
    let product: ScrapedProduct;
    try {
      product = source.parse((await session.page(url)).html);
    } catch (err) {
      if (err instanceof ShopStoppedError) break;
      if (err instanceof RobotsDisallowedError) {
        stats.disallowed++;
        continue;
      }
      stats.failed++;
      failures.push(url);
      noteError(stats, `${url.slice(-40)} ${err instanceof Error ? err.message : err}`);
      continue;
    }
    if (isUnlistable(product.name) || source.shouldSkip?.(product)) {
      if (await write(() => markBackfillSkipped(db, source.id, url))) stats.skipped++;
    } else if (await write(() => upsertListing(db, toNewListing(source.id, url, product)))) {
      stats.ok++;
    }
  }

  // 失敗滿 3 次的網址以後跳過（30 天後再試一次）。被擋到停手時不記：那不是個別商品的問題。
  // 失敗率很高時照樣記：剩下沒收的常常全是壞頁面，不記的話會每晚重抓同一批、每晚亮紅燈
  if (session.stopKind !== "blocked" && failures.length > 0) {
    await write(() => recordBackfillFailures(db, source.id, failures));
  }
  noteStop(stats, session);
  return { stats, missing };
}
