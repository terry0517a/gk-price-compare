import { extractProductUrls, parseProductPage } from "../lib/scrapers/kytoyscollection";
import { getDb, upsertListing } from "../lib/db/client";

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

async function main() {
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.split("=")[1]) : undefined;

  console.log(`Fetching collection page: ${COLLECTION_URL}`);
  const collectionHtml = await fetchHtml(COLLECTION_URL);
  let productUrls = extractProductUrls(collectionHtml);
  console.log(`Found ${productUrls.length} product URLs`);

  if (limit) {
    productUrls = productUrls.slice(0, limit);
    console.log(`Limiting to first ${limit} products`);
  }

  const db = getDb();
  let success = 0;
  let failed = 0;

  for (const url of productUrls) {
    try {
      const html = await fetchHtml(url);
      const product = parseProductPage(html);
      upsertListing(db, {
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
      console.log(`  OK: ${product.name} - NT$${product.price} - ${product.stockStatus}`);
    } catch (err) {
      failed++;
      console.error(`  FAILED: ${url}`, err);
    }
    await sleep(500);
  }

  console.log(`Done. ${success} succeeded, ${failed} failed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
