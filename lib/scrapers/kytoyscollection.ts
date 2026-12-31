import * as cheerio from "cheerio";
import { NoProductDataError, normalizeDescription, normalizeVariants, type ScrapedProduct } from "./types";
import { metaContent } from "./jsonld";

const BASE_URL = "https://kytoyscollection.easy.co";

export function extractProductUrls(html: string): string[] {
  const $ = cheerio.load(html);
  const urls = new Set<string>();

  $('a[href*="/products/"]').each((_, el) => {
    const href = $(el).attr("href");
    if (href) {
      urls.add(new URL(href, BASE_URL).toString());
    }
  });

  return [...urls];
}

// EasyStore 商品頁內嵌 `product: {...}, onVariantSelected`。
// 以括號配對截取，而不是懶惰正規式：商品描述裡常出現 "}," 之類的字元
// （不二GK 的頁面就是），懶惰比對會在描述中途截斷讓 JSON.parse 失敗。
export function extractProductJson(html: string): unknown {
  const start = html.indexOf("product:");
  if (start < 0) throw new NoProductDataError("Could not find embedded product JSON on page");
  const open = html.indexOf("{", start);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = open; i < html.length; i++) {
    const c = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return JSON.parse(html.slice(open, i + 1));
    }
  }
  throw new Error("Embedded product JSON is unbalanced");
}

export function parseProductPage(html: string): ScrapedProduct {
  const data = extractProductJson(html) as {
    available?: boolean;
    name: string;
    price: number | string;
    description?: string;
    variants?: { title?: string; name?: string; price?: number; featured_image?: { img_url?: string } }[];
  };
  const available = Boolean(data.available);
  const name: string = data.name;
  // 第一個版本沒掛圖的商品很多（無人島約一千件）；頁面的 og:image 仍是商品主圖
  const imageUrl: string | null =
    data.variants?.[0]?.featured_image?.img_url ?? metaContent(html, "og:image");

  // GK國度這類純預購站的商品名沒有「預購」字樣，但版本叫「訂金／全款」，一樣是預購
  const hasDepositVariant = (data.variants ?? []).some((v) =>
    /訂金|預購|預定/.test(String(v.title ?? v.name ?? "")),
  );
  let stockStatus: ScrapedProduct["stockStatus"];
  if (!available) {
    stockStatus = "sold_out";
  } else if (name.includes("預購") || hasDepositVariant) {
    stockStatus = "preorder";
  } else {
    stockStatus = "in_stock";
  }

  return {
    name,
    price: Number(data.price),
    stockStatus,
    imageUrl,
    description: normalizeDescription(data.description),
    // easy.co 的 variant 價格單位是「分」
    variants: normalizeVariants(
      (data.variants ?? []).map((v: { title?: string; name?: string; price?: number }) => ({
        label: v.title ?? v.name,
        price: Number(v.price) / 100,
      })),
    ),
  };
}
