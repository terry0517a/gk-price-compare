// 全目錄回填：一家一家把代理商的全部商品抓進資料庫（每晚一批，禮貌節流）。
// 用法：npx tsx scripts/backfill-catalog.ts [--distributor=ID] [--batch=400]
// 不指定 distributor 時自動選「還有未入庫商品」的第一家（順序固定，吃完換下一家）。
import { getDb, getAllListings, upsertListing, upsertBackfillProgress } from "../lib/db/client";
import { detectSeries, detectRating } from "../lib/matching";
import { enrichAndMatch } from "../lib/scrape-runner";
import * as kytoyscollection from "../lib/scrapers/kytoyscollection";
import * as toyer from "../lib/scrapers/toyer";
import * as toystation from "../lib/scrapers/toystation";
import * as uninhabitedisland from "../lib/scrapers/uninhabitedisland";
import type { ScrapedProduct } from "../lib/scrapers/types";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const THROTTLE_MS = 1200; // 全量回填用更慢的節流，對店家更禮貌

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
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
];

async function main() {
  const distArg = process.argv.find((a) => a.startsWith("--distributor="))?.split("=")[1];
  const batch = Number(process.argv.find((a) => a.startsWith("--batch="))?.split("=")[1] ?? 400);

  const db = await getDb();
  const existing = new Set((await getAllListings(db)).map((l) => l.sourceUrl));

  const sources = distArg ? SOURCES.filter((s) => s.id === distArg) : SOURCES;
  // 先把每一家的全站總數都記進進度表（/progress 頁即時顯示用），再挑本批目標
  let target: CatalogSource | null = null;
  let todo: string[] = [];
  for (const source of sources) {
    if (!(await productsAllowedByRobots(source.origin))) {
      console.log(`[robots] ${source.id} 不允許抓取商品頁，跳過`);
      continue;
    }
    const all = await source.allUrls();
    const fresh = all.filter((u) => !existing.has(u));
    await upsertBackfillProgress(db, source.id, all.length);
    console.log(`${source.id}: 全站 ${all.length} 筆，未入庫 ${fresh.length} 筆`);
    if (!target && fresh.length > 0) {
      target = source;
      todo = fresh.slice(0, batch);
    }
  }

  if (!target) {
    console.log("全部來源都已入庫完畢 ✅");
    process.exit(0);
  }

  console.log(`本批處理 ${target.id} × ${todo.length} 筆`);
  let ok = 0;
  let fail = 0;
  let skipped = 0;
  for (const url of todo) {
    try {
      const product = target.parse(await get(url));
      if (target.shouldSkip?.(product)) {
        skipped++;
      } else {
        const contentRating = detectRating(product.name);
        await upsertListing(db, {
          distributor: target.id,
          name: product.name,
          price: product.price,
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
          reviewStatus: contentRating === "general" ? "pending" : "approved",
        });
        ok++;
      }
    } catch (err) {
      fail++;
      if (fail <= 5) console.log("skip", url.slice(-40), err instanceof Error ? err.message : err);
    }
    await sleep(THROTTLE_MS);
  }
  console.log(`完成 ok=${ok} skipped=${skipped} fail=${fail}`);

  const enrichment = await enrichAndMatch(db);
  console.log("enrich:", JSON.stringify(enrichment));
  process.exit(0);
}

main();
