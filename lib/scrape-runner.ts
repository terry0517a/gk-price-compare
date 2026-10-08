import * as kytoyscollection from "./scrapers/kytoyscollection";
import * as toyer from "./scrapers/toyer";
import * as toystation from "./scrapers/toystation";
import type { ScrapedProduct } from "./scrapers/types";
import { getDb, upsertListing } from "./db/client";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

// toyer 的 sitemap 有兩萬六千多筆商品，一次只抓最新的一批
const TOYER_SITEMAP_CAP = 40;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status}`);
  }
  return res.text();
}

interface Distributor {
  id: string;
  listProductUrls: () => Promise<string[]>;
  parseProductPage: (html: string) => ScrapedProduct;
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
    id: "toystation",
    listProductUrls: async () => {
      const html = await fetchHtml(
        "https://www.toystation.com.tw/categories/%E7%8F%BE%E8%B2%A8%E5%B0%88%E5%8D%80",
      );
      return toystation.extractProductUrls(html);
    },
    parseProductPage: toystation.parseProductPage,
  },
];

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
  items: ScrapeItemResult[];
}

export async function runScrape(limit?: number): Promise<ScrapeSummary> {
  const db = await getDb();
  let totalFound = 0;
  let success = 0;
  let failed = 0;
  const items: ScrapeItemResult[] = [];

  for (const distributor of DISTRIBUTORS) {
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
        await upsertListing(db, {
          distributor: distributor.id,
          name: product.name,
          price: product.price,
          currency: "TWD",
          stockStatus: product.stockStatus,
          sourceUrl: url,
          imageUrl: product.imageUrl,
          scrapedAt: new Date().toISOString(),
          // enrichment 於 runScrape 結尾統一回填（見 enrichAndMatch）
          series: null,
          isAdult: false,
        });
        success++;
        items.push({
          distributor: distributor.id,
          url,
          ok: true,
          name: product.name,
          price: product.price,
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

  return { totalFound, success, failed, items };
}
