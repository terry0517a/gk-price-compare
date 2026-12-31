// SCC 玩具屋（scctoys.com.tw）：Shopline 平台。
// 分類頁是前端渲染，靜態 HTML 沒有商品連結；改用 sitemap.xml（兩萬八千多筆、含 lastmod）
// 取最近異動的商品。商品頁有 schema.org Product JSON-LD；訂金／全款版本在內嵌的 product JSON。
import { NoProductDataError, normalizeDescription, normalizeVariants, type ProductVariant, type ScrapedProduct } from "./types";
import { findProductJsonLd, metaContent } from "./jsonld";
import { newestByLastmod, parseSitemapEntries, parseSitemapIndex } from "./sitemap";

const isProductUrl = (u: string) => u.includes("/products/");

export const SITEMAP_URL = "https://www.scctoys.com.tw/sitemap.xml";

// 2026-11 起 sitemap.xml 變成索引（分 zh-hant／default 兩個語系子 sitemap），
// 直接解析索引會抓到 0 筆商品且不報錯。遇到索引就改抓繁中子 sitemap。
export async function fetchProductSitemap(get: (url: string) => Promise<string>): Promise<string> {
  const xml = await get(SITEMAP_URL);
  if (!/<sitemapindex[\s>]/.test(xml)) return xml;
  const children = parseSitemapIndex(xml);
  const child = children.find((u) => u.includes("locale=zh-hant")) ?? children[0];
  if (!child) throw new Error("SCC sitemap 索引裡沒有子 sitemap");
  return get(child);
}

export function extractProductUrlsFromSitemap(xml: string, limit = Infinity): string[] {
  return newestByLastmod(parseSitemapEntries(xml), limit, isProductUrl);
}

interface ShoplineMoney {
  dollars?: number;
}

interface ShoplineVariation {
  price?: ShoplineMoney;
  price_sale?: ShoplineMoney;
  fields_translations?: Record<string, string[]>;
}

// 版本資料在 app.value('product', JSON.parse('…'))：單引號字串裡是跳脫過的 JSON
function extractVariants(html: string): ProductVariant[] | null {
  const m = html.match(/app\.value\('product',\s*JSON\.parse\('((?:[^'\\]|\\.)*)'\)\)/);
  if (!m) return null;
  let product: { variations?: ShoplineVariation[] };
  try {
    product = JSON.parse(JSON.parse(`"${m[1].replace(/\\'/g, "'")}"`));
  } catch {
    return null;
  }
  return normalizeVariants(
    (product.variations ?? []).map((v) => {
      const sale = v.price_sale?.dollars ?? 0;
      return {
        label: (v.fields_translations?.["zh-hant"] ?? []).filter(Boolean).join(", "),
        // 有特價時 price_sale 才是實際售價
        price: sale > 0 ? sale : v.price?.dollars,
      };
    }),
  );
}

export function parseProductPage(html: string): ScrapedProduct {
  const data = findProductJsonLd(html);
  if (!data) throw new NoProductDataError("Could not find Product JSON-LD on page");

  let stockStatus: ScrapedProduct["stockStatus"];
  if (data.name.includes("預購")) {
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
    imageUrl: data.image ?? metaContent(html, "og:image"),
    description: normalizeDescription(data.description ?? metaContent(html, "og:description")),
    variants: extractVariants(html),
  };
}
