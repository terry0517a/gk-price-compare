import * as cheerio from "cheerio";
import { normalizeDescription, normalizeVariants, type ScrapedProduct } from "./types";

const BASE_URL = "https://www.toystation.com.tw";

export function extractProductUrls(html: string): string[] {
  const $ = cheerio.load(html);
  const urls = new Set<string>();

  $('a[href^="/products/"]').each((_, el) => {
    const href = $(el).attr("href");
    if (href) {
      const url = new URL(href, BASE_URL);
      url.search = "";
      urls.add(url.toString());
    }
  });

  return [...urls];
}

export function parseProductPage(html: string): ScrapedProduct {
  const match = html.match(/var gtmProducts = (\[[\s\S]*?\]);/);
  if (!match) {
    throw new Error("Could not find gtmProducts JSON on page");
  }

  const variants: Array<{ name?: string; price?: string | number; variant?: string }> =
    JSON.parse(match[1]);
  if (variants.length === 0 || !variants[0].name) {
    throw new Error("gtmProducts JSON contains no usable variants");
  }

  const prices = variants
    .map((v) => Number(v.price))
    .filter((p) => Number.isFinite(p) && p > 0);
  if (prices.length === 0) {
    throw new Error("gtmProducts JSON contains no usable prices");
  }

  const name = variants[0].name;
  const imageMatch = html.match(/<meta property="og:image" content="([^"]+)"/);
  const descriptionHtml = cheerio.load(html)(".product-description").html();

  return {
    name,
    price: Math.min(...prices),
    stockStatus: name.includes("預購") ? "preorder" : "in_stock",
    imageUrl: imageMatch ? imageMatch[1] : null,
    description: normalizeDescription(descriptionHtml),
    variants: normalizeVariants(
      variants.map((v) => ({ label: v.variant ?? v.name, price: v.price })),
    ),
  };
}
