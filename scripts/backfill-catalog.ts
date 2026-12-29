// 全目錄回填：一家一家把代理商的全部商品抓進資料庫（每晚一批，禮貌節流）。
// 用法：npx tsx scripts/backfill-catalog.ts [--distributor=ID] [--batch=250]
// 預設「四家並行」：每晚每家各抓一批（各自節流互不影響），最後統一彙整配對。
import {
  getDb,
  getBackfillSkippedUrls,
  getKnownSourceUrls,
  markBackfillSkipped,
  upsertListing,
  upsertBackfillProgress,
  isWriteBlocked,
} from "../lib/db/client";
import { detectSeries, detectRating } from "../lib/matching";
import { enrichAndMatch, reviewStatusFor } from "../lib/scrape-runner";
import * as kytoyscollection from "../lib/scrapers/kytoyscollection";
import * as toyer from "../lib/scrapers/toyer";
import * as toystation from "../lib/scrapers/toystation";
import * as uninhabitedisland from "../lib/scrapers/uninhabitedisland";
import * as notwogk from "../lib/scrapers/notwogk";
import * as gknation from "../lib/scrapers/gknation";
import * as onegotoys from "../lib/scrapers/onegotoys";
import * as scctoys from "../lib/scrapers/scctoys";
import * as jigk from "../lib/scrapers/jigk";
import { isUnlistable, resolvePrice, type ScrapedProduct } from "../lib/scrapers/types";
import { toListingPrices } from "../lib/pricing";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const MAX_DB_MB = 450;
const THROTTLE_MS = 1200; // 全量回填用更慢的節流，對店家更禮貌

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const FETCH_TIMEOUT_MS = 60_000;

// 5xx、逾時與連線錯誤重試兩次（GK國度 sitemap 索引偶發 504）
async function get(url: string): Promise<string> {
  const delays = [2000, 5000];
  for (let attempt = 0; ; attempt++) {
    try {
      // 逾時上限：對方不回應時不能無限等（曾卡住整批 10 分鐘以上）
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.ok) return await res.text();
      if (res.status < 500 || attempt >= delays.length) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (attempt >= delays.length) throw err;
    }
    await sleep(delays[attempt]);
  }
}

// 尊重 robots.txt：確認 /products 沒有被對所有 UA 禁止
async function productsAllowedByRobots(origin: string): Promise<boolean> {
  try {
    const txt = await get(`${origin}/robots.txt`);
    let applies = false;
    for (const raw of txt.split("\n")) {
      const line = raw.trim().toLowerCase();
      if (line.startsWith("user-agent:")) applies = line.includes("*");
      if (applies && line.startsWith("disallow:")) {
        const path = line.slice("disallow:".length).trim();
        // 帶「?」的規則只擋搜尋／篩選網址（如 /products*?*query=*），商品頁本身不受影響
        if (path.includes("?")) continue;
        if (path === "/" || path.startsWith("/products")) return false;
      }
    }
    return true;
  } catch {
    return true; // 沒有 robots.txt 視為允許
  }
}

// EasyStore 系：sitemap_products 索引 → 全部商品網址
async function easystoreAllUrls(origin: string): Promise<string[]> {
  const index = await get(`${origin}/sitemap_products.xml?page=1&limit=500`);
  const sheets = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const urls: string[] = [];
  for (const sheet of sheets) {
    const xml = await get(sheet);
    for (const m of xml.matchAll(/<loc>([^<]*\/products\/[^<]+)<\/loc>/g)) urls.push(m[1]);
    await sleep(300);
  }
  return [...new Set(urls)];
}

// Shopline 系（玩驛）：sitemap.xml 是索引，指向多份 sitemap_products.xml?page=N
async function shoplineAllUrls(origin: string): Promise<string[]> {
  const index = await get(`${origin}/sitemap.xml`);
  const sheets = [...index.matchAll(/<loc>([^<]+sitemap_products[^<]+)<\/loc>/g)].map((m) =>
    m[1].replace(/&amp;/g, "&"),
  );
  const urls: string[] = [];
  for (const sheet of sheets) {
    const xml = await get(sheet);
    for (const m of xml.matchAll(/<loc>([^<]*\/products\/[^<]+)<\/loc>/g)) urls.push(m[1]);
    await sleep(300);
  }
  return [...new Set(urls)];
}

interface CatalogSource {
  id: string;
  origin: string;
  allUrls: () => Promise<string[]>;
  parse: (html: string) => ScrapedProduct;
  shouldSkip?: (p: ScrapedProduct) => boolean;
}

// 一家一家來的固定順序（小→大）
const SOURCES: CatalogSource[] = [
  {
    id: "toystation",
    origin: "https://www.toystation.com.tw",
    allUrls: () => shoplineAllUrls("https://www.toystation.com.tw"),
    parse: toystation.parseProductPage,
  },
  {
    id: "kytoyscollection",
    origin: "https://kytoyscollection.easy.co",
    allUrls: () => easystoreAllUrls("https://kytoyscollection.easy.co"),
    parse: kytoyscollection.parseProductPage,
  },
  {
    id: "uninhabitedisland",
    origin: "https://theuninhabitedisland.com",
    allUrls: () => easystoreAllUrls("https://theuninhabitedisland.com"),
    parse: uninhabitedisland.parseProductPage,
    shouldSkip: (p) => uninhabitedisland.isBalancePaymentListing(p.name),
  },
  {
    id: "toyer",
    origin: "https://www.toyer-gk.com",
    allUrls: async () =>
      toyer.extractProductUrlsFromSitemap(await get("https://www.toyer-gk.com/sitemap.xml")),
    parse: toyer.parseProductPage,
  },
  // ── 2026-10-29 新增五家 ──
  {
    id: "jigk",
    origin: "https://jigk.com.tw",
    allUrls: async () => jigk.extractItemUrlsFromSitemap(await get("https://jigk.com.tw/sitemap.xml")),
    parse: jigk.parseProductPage,
  },
  {
    id: "notwogk",
    origin: notwogk.ORIGIN,
    allUrls: () => easystoreAllUrls(notwogk.ORIGIN),
    parse: notwogk.parseProductPage,
  },
  {
    id: "gknation",
    origin: gknation.ORIGIN,
    allUrls: () => easystoreAllUrls(gknation.ORIGIN),
    parse: gknation.parseProductPage,
  },
  {
    id: "onegotoys",
    origin: "https://onegotoys.easy.co",
    allUrls: () => easystoreAllUrls("https://onegotoys.easy.co"),
    parse: onegotoys.parseProductPage,
  },
  {
    id: "scctoys",
    origin: "https://www.scctoys.com.tw",
    allUrls: async () =>
      scctoys.extractProductUrlsFromSitemap(await scctoys.fetchProductSitemap(get)),
    parse: scctoys.parseProductPage,
  },
];

async function main() {
  const distArg = process.argv.find((a) => a.startsWith("--distributor="))?.split("=")[1];
  const batch = Number(process.argv.find((a) => a.startsWith("--batch="))?.split("=")[1] ?? 250);

  const db = await getDb();
  if (isWriteBlocked(db)) {
    console.error("資料庫是唯讀狀態，本批回填不會存進任何資料，直接以失敗結束。");
    process.exit(1);
  }
  // 免費資料庫上限約 500 MB：快滿時先停止收新商品，否則滿了之後連每天的價格更新都寫不進去
  const sizeMb = Number((await db.execute("SELECT pg_database_size(current_database()) AS b")).rows[0].b) / 1048576;
  if (sizeMb > MAX_DB_MB) {
    console.log(`資料庫已用 ${sizeMb.toFixed(0)} MB（上限 ${MAX_DB_MB} MB），這次不收新商品。`);
    process.exit(0);
  }
  const existing = await getKnownSourceUrls(db);
  // 之前已判定不收錄的（補款賣場等）不再重抓，否則每晚都卡在同一批
  for (const url of await getBackfillSkippedUrls(db)) existing.add(url);

  const sources = distArg ? SOURCES.filter((s) => s.id === distArg) : SOURCES;

  // 階段一：各家列全站網址、記錄進度、取各自的本批清單
  const jobs: { source: CatalogSource; todo: string[] }[] = [];
  for (const source of sources) {
    if (!(await productsAllowedByRobots(source.origin))) {
      console.log(`[robots] ${source.id} 不允許抓取商品頁，跳過`);
      continue;
    }
    try {
      const all = await source.allUrls();
      const fresh = all.filter((u) => !existing.has(u));
      await upsertBackfillProgress(db, source.id, all.length);
      console.log(`${source.id}: 全站 ${all.length} 筆，未入庫 ${fresh.length} 筆`);
      if (fresh.length > 0) jobs.push({ source, todo: fresh.slice(0, batch) });
    } catch (err) {
      console.log(`[列表失敗] ${source.id}:`, err instanceof Error ? err.message : err);
    }
  }

  if (jobs.length === 0) {
    console.log("全部來源都已入庫完畢 ✅");
    process.exit(0);
  }

  // 階段二：四家「並行」各吃各的批（每家內部仍節流，對單一店家的壓力不變）
  let totalOk = 0;
  let totalFail = 0;
  async function runJob({ source, todo }: { source: CatalogSource; todo: string[] }) {
    let ok = 0;
    let fail = 0;
    let skipped = 0;
    for (const url of todo) {
      try {
        const product = source.parse(await get(url));
        if (isUnlistable(product.name) || source.shouldSkip?.(product)) {
          skipped++;
          await markBackfillSkipped(db, source.id, url);
        } else {
          const contentRating = detectRating(product.name);
        // 主標價是佔位價（99999 等）時改用最低的真實版本價；都沒有就隱藏
        const prices = toListingPrices({
          ...product,
          price: resolvePrice(product.price, product.variants),
        });
          await upsertListing(db, {
            distributor: source.id,
            name: product.name,
            // 標價改存全款價；訂金另存，永不參與比價
            ...prices,
            currency: "TWD",
            stockStatus: product.stockStatus,
            sourceUrl: url,
            imageUrl: product.imageUrl,
            scrapedAt: new Date().toISOString(),
            series: detectSeries(product.name),
            contentRating,
            ratingSource: "auto",
            description: product.description,
            isFeatured: false,
            variants: product.variants,
            // 隔離待審：一般分級新商品隱藏待人工看圖
            reviewStatus: reviewStatusFor(contentRating, prices.price),
          });
          ok++;
        }
      } catch (err) {
        fail++;
        if (fail <= 3) console.log(`[${source.id}]`, url.slice(-36), err instanceof Error ? err.message : err);
      }
      await sleep(THROTTLE_MS);
    }
    console.log(`${source.id} 本批完成 ok=${ok} skipped=${skipped} fail=${fail}`);
    totalOk += ok;
    totalFail += fail;
  }

  await Promise.all(jobs.map(runJob));

  // 一筆都沒存進去卻有失敗：讓 GitHub Actions 亮紅燈，不再假裝成功
  if (totalOk === 0 && totalFail > 0) {
    console.error("本批回填沒有任何一筆成功寫入，以失敗結束。");
    process.exit(1);
  }

  // 階段三：統一彙整（作品標記、同款配對、價格快照）
  const enrichment = await enrichAndMatch(db);
  console.log("enrich:", JSON.stringify(enrichment));
  process.exit(0);
}

main();
