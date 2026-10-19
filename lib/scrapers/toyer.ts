import { normalizeDescription, type ScrapedProduct } from "./types";

export function extractProductUrlsFromSitemap(xml: string, limit?: number): string[] {
  const urls = new Set<string>();

  for (const match of xml.matchAll(/<loc>([^<]*\/products\/[^<]+)<\/loc>/g)) {
    urls.add(match[1]);
    if (limit !== undefined && urls.size >= limit) {
      break;
    }
  }

  return [...urls];
}

export function parseProductPage(html: string): ScrapedProduct {
  let data: {
    name?: string;
    image?: string;
    description?: string;
    offers?: { price?: string | number; availability?: string };
  } | null = null;

  for (const match of html.matchAll(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
  )) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed["@type"] === "Product") {
        data = parsed;
        break;
      }
    } catch {
      continue;
    }
  }

  if (!data?.name || data.offers?.price === undefined) {
    throw new Error("Could not find Product JSON-LD on page");
  }

  const availability = data.offers.availability ?? "";
  let stockStatus: ScrapedProduct["stockStatus"];
  // toyer 的預購商品 JSON-LD 一律標 OutOfStock，名稱才是可否下單的依據
  if (data.name.includes("結單")) {
    stockStatus = "sold_out";
  } else if (data.name.includes("預購")) {
    stockStatus = "preorder";
  } else if (availability.includes("OutOfStock")) {
    stockStatus = "sold_out";
  } else {
    stockStatus = "in_stock";
  }

  return {
    name: data.name,
    price: Number(data.offers.price),
    stockStatus,
    imageUrl: data.image ?? null,
    description: normalizeDescription(data.description),
    // toyer 頁面沒有版本結構
    variants: null,
  };
}
