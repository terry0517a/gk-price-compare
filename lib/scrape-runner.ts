import { extractProductUrls, parseProductPage } from "./scrapers/kytoyscollection";
import { getDb, upsertListing } from "./db/client";

const COLLECTION_URL =
  "https://kytoyscollection.easy.co/collections/%E7%8F%BE%E8%B2%A8%E5%B0%88%E5%8D%80";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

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

export interface ScrapeItemResult {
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
  const collectionHtml = await fetchHtml(COLLECTION_URL);
  let productUrls = extractProductUrls(collectionHtml);
  const totalFound = productUrls.length;

  if (limit) {
    productUrls = productUrls.slice(0, limit);
  }

  const db = await getDb();
  let success = 0;
  let failed = 0;
  const items: ScrapeItemResult[] = [];

  for (const url of productUrls) {
    try {
      const html = await fetchHtml(url);
      const product = parseProductPage(html);
      await upsertListing(db, {
        distributor: "kytoyscollection",
        name: product.name,
        price: product.price,
        currency: "TWD",
        stockStatus: product.stockStatus,
        sourceUrl: url,
        imageUrl: product.imageUrl,
        scrapedAt: new Date().toISOString(),
      });
      success++;
      items.push({
        url,
        ok: true,
        name: product.name,
        price: product.price,
        stockStatus: product.stockStatus,
      });
    } catch (err) {
      failed++;
      items.push({
        url,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    await sleep(500);
  }

  return { totalFound, success, failed, items };
}
