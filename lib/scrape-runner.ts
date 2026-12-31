import type { Db } from "./db/driver";
import * as kytoyscollection from "./scrapers/kytoyscollection";
import * as toyer from "./scrapers/toyer";
import * as toystation from "./scrapers/toystation";
import * as uninhabitedisland from "./scrapers/uninhabitedisland";
import * as notwogk from "./scrapers/notwogk";
import * as gknation from "./scrapers/gknation";
import * as onegotoys from "./scrapers/onegotoys";
import * as scctoys from "./scrapers/scctoys";
import * as jigk from "./scrapers/jigk";
import { newestByLastmod, parseSitemapEntries, parseSitemapIndex } from "./scrapers/sitemap";
import {
  isUnlistable,
  isPlaceholderPrice,
  normalizeVariants,
  resolvePrice,
  type ScrapedProduct,
} from "./scrapers/types";
import { createDbWrite } from "./scrapers/db-write";
import { toProductFields } from "./scrapers/product-fields";
import { newShopStats, noteError, noteStop, type ShopStats } from "./scrapers/report";
import { RobotsDisallowedError, ShopSession, ShopStoppedError, type SessionOptions } from "./scrapers/session";
import { normalizeSourceUrl } from "./source-url";
import { withEnrichLock } from "./pipeline-lock";
import {
  getDb,
  blockListings,
  getDuplicateListingIds,
  propagateMatchedRatings,
  purgeOldItemViews,
  upsertListing,
  getListingsForEnrichment,
  setPopularity,
  getRecentViews,
  approvePending,
  getPlaceholderPriceCandidates,
  updateListingEnrichment,
  replaceAllMatches,
  retryOnStaleSocket,
  recordPriceSnapshots,
  setPriceAndVariants,
  hidePlaceholderPrices,
  type Listing,
  type ReviewStatus,
} from "./db/client";
import {
  detectSeries,
  detectRating,
  computeMatches,
  type ContentRating,
} from "./matching";
import { derivePrices } from "./pricing";
import { popularityScore } from "./popularity";
import { regroupListings } from "./regroup";
import { stricterRating } from "./image-review";
import { isExplicitChildName } from "./rerate";

// toyer 的 sitemap 有兩萬六千多筆商品，一次只抓最新的一批
const TOYER_SITEMAP_CAP = 40;

// 列表與商品頁都透過 ShopSession 抓：間隔、robots.txt、被擋停手都在那裡處理
type Get = (url: string) => Promise<string>;

interface Distributor {
  id: string;
  listProductUrls: (get: Get) => Promise<string[]>;
  parseProductPage: (html: string) => ScrapedProduct;
  // 回傳 true 代表此商品不入庫（例如無人島的【補款】尾款賣場）
  shouldSkip?: (product: ScrapedProduct) => boolean;
}

const DISTRIBUTORS: Distributor[] = [
  {
    id: "kytoyscollection",
    listProductUrls: async (get) => {
      const html = await get(
        "https://kytoyscollection.easy.co/collections/%E7%8F%BE%E8%B2%A8%E5%B0%88%E5%8D%80",
      );
      return kytoyscollection.extractProductUrls(html);
    },
    parseProductPage: kytoyscollection.parseProductPage,
  },
  {
    id: "toyer",
    listProductUrls: async (get) => {
      const xml = await get("https://www.toyer-gk.com/sitemap.xml");
      return toyer.extractProductUrlsFromSitemap(xml, TOYER_SITEMAP_CAP);
    },
    parseProductPage: toyer.parseProductPage,
  },
  {
    id: "uninhabitedisland",
    listProductUrls: async (get) => {
      // sitemap 是索引（27 份）：第 1 份最新、最後幾份是 2025 年的舊補款頁。
      // 以前取「最後兩份」，每天抓到的全是補款賣場（全部被 shouldSkip 跳過），
      // 無人島實際上一整季沒抓到新品。改取最前面兩份，再依 slug 日期取最新一批。
      const index = await get(
        "https://theuninhabitedisland.com/sitemap_products.xml?page=1&limit=500",
      );
      const sheets = uninhabitedisland.newestSheetUrls(index, 2);
      const urls: string[] = [];
      for (const sheet of sheets) {
        const xml = await get(sheet);
        for (const m of xml.matchAll(/<loc>([^<]*\/products\/[^<]+)<\/loc>/g)) {
          urls.push(m[1]);
        }
      }
      return uninhabitedisland.pickLatestByDateSlug(urls, 60);
    },
    parseProductPage: uninhabitedisland.parseProductPage,
    shouldSkip: (product) => uninhabitedisland.isBalancePaymentListing(product.name),
  },
  {
    id: "toystation",
    listProductUrls: async (get) => {
      const html = await get(
        "https://www.toystation.com.tw/categories/%E7%8F%BE%E8%B2%A8%E5%B0%88%E5%8D%80",
      );
      return toystation.extractProductUrls(html);
    },
    parseProductPage: toystation.parseProductPage,
  },
  // ── 2026-10-29 新增五家 ──
  {
    id: "notwogk",
    // EasyStore 沒有可靠的「最新」分類頁：掃全部 sitemap 分頁、依 lastmod 取最新一批
    listProductUrls: (get) => easystoreNewestByLastmod(get, notwogk.ORIGIN, 60),
    parseProductPage: notwogk.parseProductPage,
  },
  {
    id: "gknation",
    listProductUrls: (get) => easystoreNewestByLastmod(get, gknation.ORIGIN, 60),
    parseProductPage: gknation.parseProductPage,
  },
  {
    id: "onegotoys",
    listProductUrls: async (get) =>
      onegotoys.extractProductUrls(await get(onegotoys.DAILY_COLLECTION_URL)),
    parseProductPage: onegotoys.parseProductPage,
  },
  {
    id: "scctoys",
    // Shopline 分類頁是前端渲染；sitemap 兩萬八千筆含 lastmod，取最近異動的一批
    listProductUrls: async (get) =>
      scctoys.extractProductUrlsFromSitemap(await scctoys.fetchProductSitemap(get), 60),
    parseProductPage: scctoys.parseProductPage,
  },
  {
    id: "jigk",
    // 全站不到三百件、sitemap 沒有先後資訊：每天把清單前幾十筆走一遍即可
    listProductUrls: async (get) =>
      jigk.extractItemUrlsFromSitemap(await get("https://jigk.com.tw/sitemap.xml")),
    parseProductPage: jigk.parseProductPage,
  },
];

// 各家商品頁解析器（重抓價格腳本用：已知網址、只需解析）
export const PRODUCT_PARSERS: Record<string, (html: string) => ScrapedProduct> = Object.fromEntries(
  DISTRIBUTORS.map((d) => [d.id, d.parseProductPage]),
);

// EasyStore 系：sitemap_products 索引 → 各分頁 → 依 lastmod 取最新 limit 筆商品
async function easystoreNewestByLastmod(get: Get, origin: string, limit: number): Promise<string[]> {
  const index = await get(`${origin}/sitemap_products.xml?page=1&limit=500`);
  const sheets = parseSitemapIndex(index);
  const entries = [];
  for (const sheet of sheets) {
    entries.push(...parseSitemapEntries(await get(sheet)));
  }
  return newestByLastmod(entries, limit, (u) => u.includes("/products/"));
}

export interface ScrapeItemResult {
  distributor: string;
  url: string;
  ok: boolean;
  name?: string;
  price?: number;
  stockStatus?: string;
  error?: string;
}

export interface ScrapeSummary {
  totalFound: number;
  success: number;
  failed: number;
  // 抓到但刻意不入庫的頁數（補款賣場）。success=0 時用它分辨「沒新品」與「抓錯地方」
  skipped: number;
  items: ScrapeItemResult[];
  // 每家各自的統計：某一家壞掉不能被其他家的成功蓋過去
  shops: ShopStats[];
  // 清掉幾列過期的瀏覽數
  purgedViews?: number;
  enrichment?: { enriched: number; matchPairs: number } | { error: string };
}

// 新商品的審核狀態：
//   general    → 待審（人工看圖才上首頁）
//   suggestive → 待審（關鍵字可能低估：實際全裸卻只判擦邊，會落在較寬鬆的閘門後）
//   adult      → 直接進最嚴格的專區，沒有低估風險
//   沒有真實售價（佔位價 99999 等）→ 隱藏：不公開，也不佔審核佇列
export function reviewStatusFor(rating: ContentRating, price?: number): ReviewStatus {
  if (price !== undefined && isPlaceholderPrice(price)) return "hidden";
  return rating === "adult" ? "approved" : "pending";
}

// 新抓到的商品要寫入的整列資料（每日抓取與目錄補抓共用）。
// 作品與分級在寫入時就帶好，避免 enrichAndMatch 失敗時成人商品短暫（或長期）出現在首頁
export function toNewListing(distributor: string, sourceUrl: string, product: ScrapedProduct): Listing {
  const fields = toProductFields(product);
  return {
    ...fields,
    distributor,
    sourceUrl,
    currency: "TWD",
    scrapedAt: new Date().toISOString(),
    ratingSource: "auto",
    isFeatured: false,
    // 隔離待審：新商品先隱藏，看圖審核放行才公開（重抓不會把 approved 退回）
    reviewStatus: reviewStatusFor(fields.contentRating, fields.price),
  };
}

// 既有資料的價格修正：清掉版本清單裡的佔位價，主價格是佔位價時改用最低的真實版本價。
// 只寫入真的有變動的列；修完仍沒有真實價格的商品一律隱藏
export async function repairPlaceholderPrices(
  db: Db,
  listings: { id: number; name?: string; price: number; variants: ScrapedProduct["variants"] }[],
): Promise<{ repaired: number; hidden: number }> {
  let repaired = 0;
  for (const l of listings) {
    const variants = l.variants ? normalizeVariants(l.variants) : null;
    const price = resolvePrice(l.price, variants);
    const variantsChanged = JSON.stringify(variants) !== JSON.stringify(l.variants);
    if (price === l.price && !variantsChanged) continue;
    // 版本變了，全款／訂金也要跟著重算（佔位價不算全款）。
    // 品名要一起給：哪些版本是加購品要看品名，少了它會和爬蟲寫入時算出不同的價格
    const derived = derivePrices(price, variants, l.name);
    const fullPrice = derived.fullPrice !== null && isPlaceholderPrice(derived.fullPrice) ? null : derived.fullPrice;
    await setPriceAndVariants(db, l.id, fullPrice ?? price, variants, fullPrice, derived.depositPrice);
    repaired++;
  }
  return { repaired, hidden: await hidePlaceholderPrices(db) };
}

// 對全部 listings 回填作品/分級標記（只寫入有變動的列），並全量重建跨代理商配對表。
// 新抓的商品在 upsert 時就帶好標記，這裡主要處理字典更新後的舊資料。
// 全庫同時只允許一個在跑（lib/pipeline-lock.ts）。
export function enrichAndMatch(db: Db): Promise<EnrichmentResult> {
  return withEnrichLock(db, () => runEnrichment(db));
}

export interface EnrichmentResult {
  enriched: number;
  matchPairs: number;
  priceSnapshots: number;
  pricesRepaired: number;
  pricesHidden: number;
  autoApproved: number;
  groupedListings: number;
  // 因為同款在別家的分級較嚴而跟著調高的件數
  ratingsRaised: number;
  // 這次新隱藏的「不收錄」商品（兒童外觀的成人向商品）
  blockedHidden: number;
}

async function runEnrichment(db: Db): Promise<EnrichmentResult> {
  // 先修價格再記快照：佔位價不該被記進價格歷史
  const prices = await repairPlaceholderPrices(db, await getPlaceholderPriceCandidates(db));
  const priceSnapshots = await recordPriceSnapshots(db);
  // 只讀配對與分級需要的欄位（不含描述、圖片、版本），節省資料庫的對外傳輸量
  // 被標成重複收錄的列不參與：否則同一家會被當成兩件在比
  const duplicates = await getDuplicateListingIds(db);
  const all = (await getListingsForEnrichment(db)).filter((l) => !duplicates.has(l.id));

  // 品名就寫明是兒童角色的成人向商品：不收錄。新商品在寫入時就擋掉了，這裡處理規則上線前就在庫裡的
  const nameBlocked = new Set(
    all
      .filter((l) => l.ratingSource !== "manual" && !(l.reviewStatus === "hidden" && l.imageRating === "blocked"))
      .filter((l) => isExplicitChildName(l.name))
      .map((l) => l.id),
  );
  const blockedByName = await blockListings(db, [...nameBlocked]);
  const listings = all.map((l) =>
    nameBlocked.has(l.id)
      ? { ...l, imageRating: "blocked" as const, contentRating: "adult" as const, reviewStatus: "hidden" as const }
      : l,
  );

  const changed = listings
    // 分級＝名稱關鍵字與看圖審核結果取較嚴格者
    .map((l) => ({
      id: l.id,
      series: detectSeries(l.name),
      rating: stricterRating(detectRating(l.name), l.imageRating),
      prev: l,
    }))
    .filter(
      (u) =>
        u.series !== u.prev.series ||
        (u.prev.ratingSource !== "manual" && u.rating !== u.prev.contentRating),
    );
  for (const u of changed) {
    await updateListingEnrichment(db, u.id, u.series, u.rating);
  }

  const pairs = computeMatches(
    listings.map((l) => ({ id: l.id, distributor: l.distributor, name: l.name, fullPrice: l.fullPrice })),
  );
  // 配對是約 20 秒的純運算，算完時閒置連線可能已斷；整表重建可安全重試
  await retryOnStaleSocket(() => replaceAllMatches(db, pairs));
  // 同一件商品在不同店的分級要一致（取最嚴格的）；要在配對表重建之後、同款分組之前做
  const shared = await retryOnStaleSocket(() => propagateMatchedRatings(db));

  // 熱門分數：幾家在賣要等配對算完才知道；作品用這次剛判定的結果
  const sellers = new Map<number, Set<number>>();
  for (const p of pairs) {
    if (!sellers.has(p.listingId)) sellers.set(p.listingId, new Set());
    if (!sellers.has(p.matchedListingId)) sellers.set(p.matchedListingId, new Set());
    sellers.get(p.listingId)!.add(p.matchedListingId);
    sellers.get(p.matchedListingId)!.add(p.listingId);
  }
  const recentViews = await retryOnStaleSocket(() => getRecentViews(db));
  const rescored = listings
    .map((l) => {
      const popularity = popularityScore({
        name: l.name,
        series: detectSeries(l.name),
        stockStatus: l.stockStatus,
        hasImage: l.hasImage,
        fullPrice: l.fullPrice,
        otherSellers: sellers.get(l.id)?.size ?? 0,
        recentViews: recentViews.get(l.id) ?? 0,
      });
      return { id: l.id, before: l.popularity, popularity };
    })
    .filter((s) => s.popularity !== s.before);
  await retryOnStaleSocket(() => setPopularity(db, rescored));

  // 放行由獨立的看圖審核程式負責（scripts/review-images.ts）：這裡不再用「工作室信譽」猜，
  // 沒看過圖的商品一律留在待審。人工分級過的（ratingSource=manual）不碰
  const ratingOf = new Map(listings.map((l) => [l.id, l.contentRating]));
  for (const u of changed) ratingOf.set(u.id, u.prev.ratingSource === "manual" ? u.prev.contentRating : u.rating);
  const autoApproved: number[] = [];
  // 判為 18+ 的直接進 18+ 專區（與新商品入庫時的規則一致：reviewStatusFor）。
  // 既有商品是後來才被改判成 18+ 的話，狀態還停在待審，要在這裡補放行
  const adultReleased = listings
    .filter((l) => l.reviewStatus === "pending" && l.ratingSource !== "manual" && ratingOf.get(l.id) === "adult")
    .map((l) => l.id);
  await retryOnStaleSocket(() => approvePending(db, [...autoApproved, ...adultReleased]));

  // 同款合併：只在公開商品之間合併（分級、熱門分數、放行都已寫入，重新讀最新的）
  const grouped = await regroupListings(db, { pairs });

  return {
    enriched: changed.length,
    matchPairs: pairs.length,
    priceSnapshots,
    pricesRepaired: prices.repaired,
    pricesHidden: prices.hidden,
    autoApproved: autoApproved.length,
    groupedListings: grouped.groups,
    ratingsRaised: shared.raised,
    blockedHidden: blockedByName + shared.hidden,
  };
}

export interface ScrapeOptions {
  limit?: number;
  // 只抓某一家（Render 免費方案閘道約 100 秒會切斷長請求，排程分家呼叫）
  distributor?: string;
  // 跳過結尾的配對計算（分家抓完後再用 mode=enrich 跑一次）
  skipEnrich?: boolean;
  // 測試用：換掉實際連線
  session?: Partial<SessionOptions>;
}

const DAILY_THROTTLE_MS = 500;
// 一家最多花 15 分鐘（正常 1–3 分鐘）：卡住的那家不能吃掉整個工作的時間
const DAILY_BUDGET_MS = 15 * 60_000;

async function scrapeShop(
  db: Db,
  distributor: Distributor,
  options: ScrapeOptions,
): Promise<{ stats: ShopStats; items: ScrapeItemResult[] }> {
  const session = new ShopSession(distributor.id, {
    throttleMs: DAILY_THROTTLE_MS,
    budgetMs: DAILY_BUDGET_MS,
    ...options.session,
  });
  const stats = newShopStats(distributor.id, 0);
  const items: ScrapeItemResult[] = [];
  const write = createDbWrite(stats, session);
  const fail = (url: string, err: unknown): string => {
    const error = err instanceof Error ? err.message : String(err);
    items.push({ distributor: distributor.id, url, ok: false, error });
    return error;
  };

  let productUrls: string[];
  try {
    // 同一頁的不同寫法先統一再去重
    productUrls = [...new Set((await distributor.listProductUrls(session.list)).map(normalizeSourceUrl))];
  } catch (err) {
    stats.found = null;
    stats.listError = fail("(product list)", err);
    noteStop(stats, session);
    return { stats, items };
  }
  stats.found = productUrls.length;

  for (const url of options.limit ? productUrls.slice(0, options.limit) : productUrls) {
    let product: ScrapedProduct;
    try {
      product = distributor.parseProductPage((await session.page(url)).html);
    } catch (err) {
      if (err instanceof ShopStoppedError) break;
      if (err instanceof RobotsDisallowedError) {
        stats.disallowed++;
        continue;
      }
      stats.failed++;
      noteError(stats, `${url.slice(-40)} ${fail(url, err)}`);
      continue;
    }
    // 補款賣場（標價是尾款餘額）所有代理商一律跳過
    if (isUnlistable(product.name) || distributor.shouldSkip?.(product)) {
      stats.skipped++;
      continue;
    }
    const listing = toNewListing(distributor.id, url, product);
    if (await write(() => upsertListing(db, listing))) {
      stats.ok++;
      const { name, price, stockStatus } = listing;
      items.push({ distributor: distributor.id, url, ok: true, name, price, stockStatus });
    } else {
      fail(url, "資料庫寫入失敗");
    }
  }
  noteStop(stats, session);
  return { stats, items };
}

export async function runScrape(options: ScrapeOptions = {}): Promise<ScrapeSummary> {
  const { distributor: only, skipEnrich } = options;
  const db = await getDb();
  const targets = only ? DISTRIBUTORS.filter((d) => d.id === only) : DISTRIBUTORS;
  // 各家同時進行（每家內部仍照間隔一頁一頁來）：一家卡住不會拖到其他家，也不會讓結尾整理跑不到
  const results = await Promise.all(targets.map((d) => scrapeShop(db, d, options)));
  const shops = results.map((r) => r.stats);
  const total = (pick: (s: ShopStats) => number) => shops.reduce((sum, s) => sum + pick(s), 0);

  let enrichment: ScrapeSummary["enrichment"];
  let purgedViews: number | undefined;
  if (!skipEnrich) {
    try {
      // 配對失敗不影響抓資料：listings 已寫入，matches 沿用上一次的結果
      enrichment = await enrichAndMatch(db);
      purgedViews = await purgeOldItemViews(db);
    } catch (err) {
      enrichment = { error: err instanceof Error ? err.message : String(err) };
    }
  }

  return {
    totalFound: total((s) => s.found ?? 0),
    success: total((s) => s.ok),
    failed: total((s) => s.failed + s.dbErrors + (s.listError ? 1 : 0)),
    skipped: total((s) => s.skipped),
    items: results.flatMap((r) => r.items),
    shops,
    purgedViews,
    enrichment,
  };
}
