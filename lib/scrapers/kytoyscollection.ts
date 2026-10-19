import * as cheerio from "cheerio";
import { normalizeDescription, normalizeVariants, type ScrapedProduct } from "./types";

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

export function parseProductPage(html: string): ScrapedProduct {
  const match = html.match(/product:\s*(\{[\s\S]*?\}),\s*onVariantSelected/);
  if (!match) {
    throw new Error("Could not find embedded product JSON on page");
  }

  const data = JSON.parse(match[1]);
  const available = Boolean(data.available);
  const name: string = data.name;
  const imageUrl: string | null =
    data.variants?.[0]?.featured_image?.img_url ?? null;

  let stockStatus: ScrapedProduct["stockStatus"];
  if (!available) {
    stockStatus = "sold_out";
  } else if (name.includes("預購")) {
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
