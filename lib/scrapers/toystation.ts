import { innerHtmlByClass, linkHrefs } from "./html";
import { findOfferAvailability } from "./jsonld";
import { NoProductDataError, normalizeDescription, normalizeVariants, type ScrapedProduct } from "./types";

const BASE_URL = "https://www.toystation.com.tw";

export function extractProductUrls(html: string): string[] {
  const urls = new Set<string>();
  for (const href of linkHrefs(html, (h) => h.startsWith("/products/"))) {
    const url = new URL(href, BASE_URL);
    url.search = "";
    urls.add(url.toString());
  }

  return [...urls];
}

export function parseProductPage(html: string): ScrapedProduct {
  const match = html.match(/var gtmProducts = (\[[\s\S]*?\]);/);
  if (!match) {
    throw new NoProductDataError("Could not find gtmProducts JSON on page");
  }

  const variants: Array<{ name?: string; price?: string | number; variant?: string }> =
    JSON.parse(match[1]);
  if (variants.length === 0 || !variants[0].name) {
    throw new NoProductDataError("gtmProducts JSON contains no usable variants");
  }

  const prices = variants
    .map((v) => Number(v.price))
    .filter((p) => Number.isFinite(p) && p > 0);
  if (prices.length === 0) {
    throw new Error("gtmProducts JSON contains no usable prices");
  }

  const name = variants[0].name;
  const imageMatch = html.match(/<meta property="og:image" content="([^"]+)"/);
  const descriptionHtml = innerHtmlByClass(html, "product-description");

  // JSON-LD 的庫存與頁面按鈕一致：OutOfStock 的頁面，按鈕是停用的「加入購物車（完售）」
  let stockStatus: ScrapedProduct["stockStatus"];
  if (findOfferAvailability(html).includes("OutOfStock")) {
    stockStatus = "sold_out";
  } else {
    stockStatus = name.includes("預購") ? "preorder" : "in_stock";
  }

  return {
    name,
    price: Math.min(...prices),
    stockStatus,
    imageUrl: imageMatch ? imageMatch[1] : null,
    description: normalizeDescription(descriptionHtml),
    variants: normalizeVariants(
      variants.map((v) => ({ label: v.variant ?? v.name, price: v.price })),
    ),
  };
}
