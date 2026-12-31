// 吉Toys（jigk.com.tw）：bvshop 平台（Nuxt），商品頁伺服器端已渲染，
// 含 schema.org Product JSON-LD（description 欄為 null，改讀 og:description）。
// sitemap.xml 列出全部 /item/ 商品（約 280 筆），lastmod 全是當天，沒有先後資訊。
import { NoProductDataError, normalizeDescription, normalizeVariants, type ProductVariant, type ScrapedProduct } from "./types";
import { findProductJsonLd, metaContent } from "./jsonld";
import { parseSitemapEntries } from "./sitemap";

export function extractItemUrlsFromSitemap(xml: string): string[] {
  return parseSitemapEntries(xml)
    .map((e) => e.url)
    .filter((u) => /\/item\/[^/]+$/.test(u));
}

// Nuxt payload（__NUXT_DATA__）是 devalue 扁平陣列：物件的值是指向陣列索引的數字。
// 商品物件帶 specs，每個 spec 有 size_name 與 buy_price（有特價時已是特價）
function extractSpecVariants(html: string): ProductVariant[] | null {
  const m = html.match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  let payload: unknown[];
  try {
    payload = JSON.parse(m[1]);
  } catch {
    return null;
  }
  const at = (ref: unknown) => (typeof ref === "number" ? payload[ref] : ref);
  for (const node of payload) {
    if (!node || typeof node !== "object" || Array.isArray(node) || !("specs" in node)) continue;
    const specs = at((node as { specs: unknown }).specs);
    if (!Array.isArray(specs)) continue;
    return normalizeVariants(
      specs.map((ref) => {
        const spec = at(ref) as Record<string, unknown> | undefined;
        return { label: at(spec?.size_name), price: at(spec?.buy_price) ?? at(spec?.price) };
      }) as { label?: unknown; price?: unknown }[],
    );
  }
  return null;
}

// 沒有版本的預購商品，價格寫在說明文字：「產品價格：9200元產品定金：2000元」「全款13000元」
function extractDescriptionVariants(text: string | null): ProductVariant[] | null {
  if (!text) return null;
  const full = text.match(/(?:全款|產品價格)[:：]?\s*([\d,]+)/);
  const deposit = text.match(/[訂定]金[:：]?\s*([\d,]+)/);
  if (!full || !deposit) return null;
  return normalizeVariants([
    { label: "全款", price: full[1].replace(/,/g, "") },
    { label: "訂金", price: deposit[1].replace(/,/g, "") },
  ]);
}

// 頁面上的大標題。吉Toys 約三分之一的商品，JSON-LD 的 name 填的是一串逗號分隔的搜尋標籤
// （「火影忍者,正版授權,X1art,鳴人」），真正的品名只在 <h1> 裡
function extractHeading(html: string): string | null {
  const m = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
  if (!m) return null;
  const text = m[1]
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length >= 4 ? text : null;
}

export function parseProductPage(html: string): ScrapedProduct {
  const ld = findProductJsonLd(html);
  if (!ld) throw new NoProductDataError("Could not find Product JSON-LD on page");
  const data = { ...ld, name: extractHeading(html) ?? ld.name };

  let stockStatus: ScrapedProduct["stockStatus"];
  if (data.name.includes("售罄") || data.name.includes("已結單")) {
    // 標題寫明「售罄展示」的，JSON-LD 常常還是標成有貨
    stockStatus = "sold_out";
  } else if (data.name.includes("預購") || data.name.includes("預定")) {
    stockStatus = "preorder";
  } else if (data.availability.includes("OutOfStock")) {
    stockStatus = "sold_out";
  } else {
    stockStatus = "in_stock";
  }

  const rawDescription = data.description ?? metaContent(html, "og:description");
  return {
    name: data.name,
    price: data.price,
    stockStatus,
    imageUrl: (data.image ?? metaContent(html, "og:image"))?.replace(/\.webp$/, "") ?? null,
    description: normalizeDescription(rawDescription),
    variants: extractSpecVariants(html) ?? extractDescriptionVariants(rawDescription),
  };
}
