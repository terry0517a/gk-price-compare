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
  isBalancePaymentListing,
  isPlaceholderPrice,
  normalizeVariants,
  resolvePrice,
  type ScrapedProduct,
} from "./scrapers/types";
import {
  getDb,
  upsertListing,
  getListingsForEnrichment,
  setPopularity,
  getRecentViews,
  setGroups,
  approvePending,
  getPlaceholderPriceCandidates,
  updateListingEnrichment,
  replaceAllMatches,
  retryOnStaleSocket,
  recordPriceSnapshots,
  setPriceAndVariants,
  hidePlaceholderPrices,
  type ReviewStatus,
} from "./db/client";
import {
  detectSeries,
  detectRating,
  computeMatches,
  type ContentRating,
} from "./matching";
import { derivePrices, toListingPrices } from "./pricing";
import { isAvailable, popularityScore } from "./popularity";
import { computeGroups } from "./grouping";
import { extractStudio, studioKey, type StudioStat } from "./studio";

// 自動放行要比人工審核頁的「信任」門檻（3 件）更嚴：這裡沒有人看圖
const AUTO_APPROVE_MIN_CLEAN = 5;
// 大工作室偶爾出一兩件性感系很常見（星空 655 件裡 83 件），「出過一件就永不放行」會擋住上萬件。
// 公開紀錄夠多（40 件以上）而且性感系／18+ 佔比不到 5% 的也放行——
// 放行的仍只限關鍵字判為「一般」的商品，名稱帶性感系／18+ 字眼的照樣不會過
const AUTO_APPROVE_LARGE_CLEAN = 40;
const AUTO_APPROVE_MAX_RISKY_SHARE = 0.05;

export function isTrustedForAutoApproval(stat: StudioStat): boolean {
  if (stat.approvedGeneral < AUTO_APPROVE_MIN_CLEAN) return false;
  if (stat.risky === 0) return true;
  return (
    stat.approvedGeneral >= AUTO_APPROVE_LARGE_CLEAN &&
    stat.risky / (stat.approvedGeneral + stat.risky) <= AUTO_APPROVE_MAX_RISKY_SHARE
  );
}

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

// toyer 的 sitemap 有兩萬六千多筆商品，一次只抓最新的一批
const TOYER_SITEMAP_CAP = 40;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 5xx 與連線錯誤重試兩次（間隔 2s、5s）：GK國度的 sitemap 索引偶發 504，
// 一次失敗就放棄會讓那家整天沒資料
const RETRY_DELAYS_MS = [2000, 5000];

export async function fetchHtml(url: string): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      // 逾時上限：對方不回應時不能無限等（GK國度曾卡住 10 分鐘以上）。
      // SCC 的 sitemap 約 11MB，給足 60 秒
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(60_000),
      });
      if (res.ok) return await res.text();
      if (res.status < 500 || attempt >= RETRY_DELAYS_MS.length) {
        throw new Error(`Failed to fetch ${url}: ${res.status}`);
      }
    } catch (err) {
      if (attempt >= RETRY_DELAYS_MS.length) throw err;
    }
    await sleep(RETRY_DELAYS_MS[attempt]);
  }
}

interface Distributor {
  id: string;
  listProductUrls: () => Promise<string[]>;
  parseProductPage: (html: string) => ScrapedProduct;
  // 回傳 true 代表此商品不入庫（例如無人島的【補款】尾款賣場）
  shouldSkip?: (product: ScrapedProduct) => boolean;
}

const DISTRIBUTORS: Distributor[] = [
  {
    id: "kytoyscollection",
    listProductUrls: async () => {
      const html = await fetchHtml(
        "https://kytoyscollection.easy.co/collections/%E7%8F%BE%E8%B2%A8%E5%B0%88%E5%8D%80",
      );
      return kytoyscollection.extractProductUrls(html);
    },
    parseProductPage: kytoyscollection.parseProductPage,
  },
  {
    id: "toyer",
    listProductUrls: async () => {
      const xml = await fetchHtml("https://www.toyer-gk.com/sitemap.xml");
      return toyer.extractProductUrlsFromSitemap(xml, TOYER_SITEMAP_CAP);
    },
    parseProductPage: toyer.parseProductPage,
  },
  {
    id: "uninhabitedisland",
    listProductUrls: async () => {
      // sitemap 是索引（27 份）：第 1 份最新、最後幾份是 2025 年的舊補款頁。
      // 以前取「最後兩份」，每天抓到的全是補款賣場（全部被 shouldSkip 跳過），
      // 無人島實際上一整季沒抓到新品。改取最前面兩份，再依 slug 日期取最新一批。
      const index = await fetchHtml(
        "https://theuninhabitedisland.com/sitemap_products.xml?page=1&limit=500",
      );
      const sheets = uninhabitedisland.newestSheetUrls(index, 2);
      const urls: string[] = [];
      for (const sheet of sheets) {
        const xml = await fetchHtml(sheet);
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
    listProductUrls: async () => {
      const html = await fetchHtml(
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
    listProductUrls: () => easystoreNewestByLastmod(notwogk.ORIGIN, 60),
    parseProductPage: notwogk.parseProductPage,
  },
  {
    id: "gknation",
    listProductUrls: () => easystoreNewestByLastmod(gknation.ORIGIN, 60),
    parseProductPage: gknation.parseProductPage,
  },
  {
    id: "onegotoys",
    listProductUrls: async () =>
      onegotoys.extractProductUrls(await fetchHtml(onegotoys.DAILY_COLLECTION_URL)),
    parseProductPage: onegotoys.parseProductPage,
  },
  {
    id: "scctoys",
    // Shopline 分類頁是前端渲染；sitemap 兩萬八千筆含 lastmod，取最近異動的一批
    listProductUrls: async () =>
      scctoys.extractProductUrlsFromSitemap(await scctoys.fetchProductSitemap(fetchHtml), 60),
    parseProductPage: scctoys.parseProductPage,
  },
  {
    id: "jigk",
    // 全站不到三百件、sitemap 沒有先後資訊：每天把清單前幾十筆走一遍即可
    listProductUrls: async () =>
      jigk.extractItemUrlsFromSitemap(await fetchHtml("https://jigk.com.tw/sitemap.xml")),
    parseProductPage: jigk.parseProductPage,
  },
];

// 各家商品頁解析器（重抓價格腳本用：已知網址、只需解析）
export const PRODUCT_PARSERS: Record<string, (html: string) => ScrapedProduct> = Object.fromEntries(
  DISTRIBUTORS.map((d) => [d.id, d.parseProductPage]),
);

// EasyStore 系：sitemap_products 索引 → 各分頁 → 依 lastmod 取最新 limit 筆商品
async function easystoreNewestByLastmod(origin: string, limit: number): Promise<string[]> {
  const index = await fetchHtml(`${origin}/sitemap_products.xml?page=1&limit=500`);
  const sheets = parseSitemapIndex(index);
  const entries = [];
  for (const sheet of sheets) {
    entries.push(...parseSitemapEntries(await fetchHtml(sheet)));
    await sleep(200);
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

// 既有資料的價格修正：清掉版本清單裡的佔位價，主價格是佔位價時改用最低的真實版本價。
// 只寫入真的有變動的列；修完仍沒有真實價格的商品一律隱藏
export async function repairPlaceholderPrices(
  db: Db,
  listings: { id: number; price: number; variants: ScrapedProduct["variants"] }[],
): Promise<{ repaired: number; hidden: number }> {
  let repaired = 0;
  for (const l of listings) {
    const variants = l.variants ? normalizeVariants(l.variants) : null;
    const price = resolvePrice(l.price, variants);
    const variantsChanged = JSON.stringify(variants) !== JSON.stringify(l.variants);
    if (price === l.price && !variantsChanged) continue;
    // 版本變了，全款／訂金也要跟著重算（佔位價不算全款）
    const derived = derivePrices(price, variants);
    const fullPrice = derived.fullPrice !== null && isPlaceholderPrice(derived.fullPrice) ? null : derived.fullPrice;
    await setPriceAndVariants(db, l.id, fullPrice ?? price, variants, fullPrice, derived.depositPrice);
    repaired++;
  }
  return { repaired, hidden: await hidePlaceholderPrices(db) };
}

// 對全部 listings 回填作品/分級標記（只寫入有變動的列），並全量重建跨代理商配對表。
// 新抓的商品在 upsert 時就帶好標記，這裡主要處理字典更新後的舊資料。
export async function enrichAndMatch(
  db: Db,
): Promise<{
  enriched: number;
  matchPairs: number;
  priceSnapshots: number;
  pricesRepaired: number;
  pricesHidden: number;
  autoApproved: number;
  groupedListings: number;
}> {
  // 先修價格再記快照：佔位價不該被記進價格歷史
  const prices = await repairPlaceholderPrices(db, await getPlaceholderPriceCandidates(db));
  const priceSnapshots = await recordPriceSnapshots(db);
  // 只讀配對與分級需要的欄位（不含描述、圖片、版本），節省資料庫的對外傳輸量
  const listings = await getListingsForEnrichment(db);

  const changed = listings
    .map((l) => ({ id: l.id, series: detectSeries(l.name), rating: detectRating(l.name), prev: l }))
    .filter(
      (u) =>
        u.series !== u.prev.series ||
        (u.prev.ratingSource !== "manual" && u.rating !== u.prev.contentRating),
    );
  for (const u of changed) {
    await updateListingEnrichment(db, u.id, u.series, u.rating);
  }

  const pairs = computeMatches(
    listings.map((l) => ({ id: l.id, distributor: l.distributor, name: l.name })),
  );
  // 配對是約 20 秒的純運算，算完時閒置連線可能已斷；整表重建可安全重試
  await retryOnStaleSocket(() => replaceAllMatches(db, pairs));

  // 熱門分數：幾家在賣要等配對算完才知道；作品用這次剛判定的結果
  const sellers = new Map<number, Set<number>>();
  for (const p of pairs) {
    if (!sellers.has(p.listingId)) sellers.set(p.listingId, new Set());
    if (!sellers.has(p.matchedListingId)) sellers.set(p.matchedListingId, new Set());
    sellers.get(p.listingId)!.add(p.matchedListingId);
    sellers.get(p.matchedListingId)!.add(p.listingId);
  }
  const recentViews = await retryOnStaleSocket(() => getRecentViews(db));
  const scoreOf = new Map<number, number>();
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
      scoreOf.set(l.id, popularity);
      return { id: l.id, before: l.popularity, popularity };
    })
    .filter((s) => s.popularity !== s.before);
  await retryOnStaleSocket(() => setPopularity(db, rescored));

  // 工作室信譽自動放行：某工作室已有夠多件公開的一般商品、而且從沒出過性感系或 18+，
  // 它被關鍵字判為「一般」的待審商品就直接上架（待審佇列有數萬件，人工看不完）。
  // 人工分級過的（ratingSource=manual）不碰
  const ratingOf = new Map(listings.map((l) => [l.id, l.contentRating]));
  for (const u of changed) ratingOf.set(u.id, u.prev.ratingSource === "manual" ? u.prev.contentRating : u.rating);
  const studioStats = new Map<string, StudioStat>();
  const studioOf = new Map<number, string>();
  for (const l of listings) {
    const studio = extractStudio(l.name);
    if (!studio) continue;
    const key = studioKey(studio);
    studioOf.set(l.id, key);
    let stat = studioStats.get(key);
    if (!stat) studioStats.set(key, (stat = { studio: key, approvedGeneral: 0, risky: 0 }));
    const rating = ratingOf.get(l.id);
    if (rating !== "general") stat.risky++;
    else if (l.reviewStatus === "approved") stat.approvedGeneral++;
  }
  const autoApproved = listings
    .filter((l) => {
      if (l.reviewStatus !== "pending" || l.ratingSource === "manual") return false;
      if (ratingOf.get(l.id) !== "general" || !l.hasImage) return false;
      const stat = studioStats.get(studioOf.get(l.id) ?? "");
      return !!stat && isTrustedForAutoApproval(stat);
    })
    .map((l) => l.id);
  // 判為 18+ 的直接進 18+ 專區（與新商品入庫時的規則一致：reviewStatusFor）。
  // 既有商品是後來才被改判成 18+ 的話，狀態還停在待審，要在這裡補放行
  const adultReleased = listings
    .filter((l) => l.reviewStatus === "pending" && l.ratingSource !== "manual" && ratingOf.get(l.id) === "adult")
    .map((l) => l.id);
  await retryOnStaleSocket(() => approvePending(db, [...autoApproved, ...adultReleased]));
  const approvedNow = new Set([...autoApproved, ...adultReleased]);

  // 同款合併：只在公開商品之間合併
  const visible = listings.filter((l) => l.reviewStatus === "approved" || approvedNow.has(l.id));
  const groups = computeGroups(
    visible.map((l) => ({
      id: l.id,
      distributor: l.distributor,
      contentRating: ratingOf.get(l.id) ?? l.contentRating,
      fullPrice: l.fullPrice,
      popularity: scoreOf.get(l.id) ?? 0,
      isFeatured: l.isFeatured,
      available: isAvailable(l.name, l.stockStatus),
    })),
    pairs,
  );
  const regrouped = visible.flatMap((l) => {
    const g = groups.get(l.id)!;
    return g.leadId === l.groupLeadId && g.sellers === l.groupSellers && g.minPrice === l.groupMinPrice
      ? []
      : [{ id: l.id, ...g }];
  });
  await retryOnStaleSocket(() => setGroups(db, regrouped));

  return {
    enriched: changed.length,
    matchPairs: pairs.length,
    priceSnapshots,
    pricesRepaired: prices.repaired,
    pricesHidden: prices.hidden,
    autoApproved: autoApproved.length,
    groupedListings: [...groups.values()].filter((g) => g.sellers > 1).length,
  };
}

export interface ScrapeOptions {
  limit?: number;
  // 只抓某一家（Render 免費方案閘道約 100 秒會切斷長請求，排程分家呼叫）
  distributor?: string;
  // 跳過結尾的配對計算（分家抓完後再用 mode=enrich 跑一次）
  skipEnrich?: boolean;
}

export async function runScrape(options: ScrapeOptions = {}): Promise<ScrapeSummary> {
  const { limit, distributor: only, skipEnrich } = options;
  const db = await getDb();
  let totalFound = 0;
  let success = 0;
  let failed = 0;
  let skipped = 0;
  const items: ScrapeItemResult[] = [];

  const targets = only ? DISTRIBUTORS.filter((d) => d.id === only) : DISTRIBUTORS;
  for (const distributor of targets) {
    let productUrls: string[];
    try {
      productUrls = await distributor.listProductUrls();
    } catch (err) {
      failed++;
      items.push({
        distributor: distributor.id,
        url: "(product list)",
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
      continue;
    }

    totalFound += productUrls.length;
    if (limit) {
      productUrls = productUrls.slice(0, limit);
    }

    for (const url of productUrls) {
      try {
        const html = await fetchHtml(url);
        const product = distributor.parseProductPage(html);
        // 補款賣場（標價是尾款餘額）所有代理商一律跳過
        if (isBalancePaymentListing(product.name) || distributor.shouldSkip?.(product)) {
          skipped++;
          await sleep(500);
          continue;
        }
        const contentRating = detectRating(product.name);
        // 主標價是佔位價（99999 等）時改用最低的真實版本價；都沒有就隱藏
        const prices = toListingPrices({
          ...product,
          price: resolvePrice(product.price, product.variants),
        });
        await upsertListing(db, {
          distributor: distributor.id,
          name: product.name,
          // 標價改存全款價；訂金另存，永不參與比價
          ...prices,
          currency: "TWD",
          stockStatus: product.stockStatus,
          sourceUrl: url,
          imageUrl: product.imageUrl,
          scrapedAt: new Date().toISOString(),
          // upsert 時就帶好標記，避免重抓把舊標記清掉後 enrichAndMatch 失敗時
          // 成人商品短暫（或長期）出現在首頁
          series: detectSeries(product.name),
          contentRating,
          ratingSource: "auto",
          description: product.description,
          isFeatured: false,
          variants: product.variants,
          // 隔離待審：關鍵字判「一般」的新商品先隱藏，人工看圖放行才上首頁；
          // 性感系/18+ 反正只進各自專區，直接放行（重抓不會把 approved 退回）
          reviewStatus: reviewStatusFor(contentRating, prices.price),
        });
        success++;
        items.push({
          distributor: distributor.id,
          url,
          ok: true,
          name: product.name,
          price: prices.price,
          stockStatus: product.stockStatus,
        });
      } catch (err) {
        failed++;
        items.push({
          distributor: distributor.id,
          url,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      await sleep(500);
    }
  }

  let enrichment: ScrapeSummary["enrichment"];
  if (!skipEnrich) {
    try {
      // 配對失敗不影響抓資料：listings 已寫入，matches 沿用上一次的結果
      enrichment = await enrichAndMatch(db);
    } catch (err) {
      enrichment = { error: err instanceof Error ? err.message : String(err) };
    }
  }

  return { totalFound, success, failed, skipped, items, enrichment };
}
