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
