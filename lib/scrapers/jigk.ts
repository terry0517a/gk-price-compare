// 吉Toys（jigk.com.tw）：bvshop 平台（Nuxt），商品頁伺服器端已渲染，
// 含 schema.org Product JSON-LD（description 欄為 null，改讀 og:description）。
// sitemap.xml 列出全部 /item/ 商品（約 280 筆），lastmod 全是當天，沒有先後資訊。
import { normalizeDescription, type ScrapedProduct } from "./types";
import { findProductJsonLd, metaContent } from "./jsonld";
import { parseSitemapEntries } from "./sitemap";

export function extractItemUrlsFromSitemap(xml: string): string[] {
  return parseSitemapEntries(xml)
    .map((e) => e.url)
    .filter((u) => /\/item\/[^/]+$/.test(u));
}

export function parseProductPage(html: string): ScrapedProduct {
  const data = findProductJsonLd(html);
  if (!data) throw new Error("Could not find Product JSON-LD on page");

  let stockStatus: ScrapedProduct["stockStatus"];
  if (data.name.includes("預購") || data.name.includes("預定")) {
    stockStatus = "preorder";
  } else if (data.availability.includes("OutOfStock")) {
    stockStatus = "sold_out";
  } else {
    stockStatus = "in_stock";
  }

  return {
    name: data.name,
    price: data.price,
    stockStatus,
    imageUrl: (data.image ?? metaContent(html, "og:image"))?.replace(/\.webp$/, "") ?? null,
    description: normalizeDescription(data.description ?? metaContent(html, "og:description")),
    variants: null,
  };
}
