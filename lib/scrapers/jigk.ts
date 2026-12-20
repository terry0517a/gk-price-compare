// 吉Toys（jigk.com.tw）：bvshop 平台（Nuxt），商品頁伺服器端已渲染，
// 含 schema.org Product JSON-LD（description 欄為 null，改讀 og:description）。
// sitemap.xml 列出全部 /item/ 商品（約 280 筆），lastmod 全是當天，沒有先後資訊。
import { normalizeDescription, normalizeVariants, type ProductVariant, type ScrapedProduct } from "./types";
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
