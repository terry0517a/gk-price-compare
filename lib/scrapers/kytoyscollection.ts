import * as cheerio from "cheerio";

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

export interface ScrapedProduct {
  name: string;
  price: number;
  stockStatus: "in_stock" | "sold_out";
  imageUrl: string | null;
}

export function parseProductPage(html: string): ScrapedProduct {
  const match = html.match(/product:\s*(\{[\s\S]*?\}),\s*onVariantSelected/);
  if (!match) {
    throw new Error("Could not find embedded product JSON on page");
  }

  const data = JSON.parse(match[1]);
  const available = Boolean(data.available);
  const imageUrl: string | null =
    data.variants?.[0]?.featured_image?.img_url ?? null;

  return {
    name: data.name,
    price: Number(data.price),
    stockStatus: available ? "in_stock" : "sold_out",
    imageUrl,
  };
}
