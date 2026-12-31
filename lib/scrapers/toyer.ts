import { NoProductDataError, normalizeDescription, normalizeVariants, type ProductVariant, type ScrapedProduct } from "./types";

export function extractProductUrlsFromSitemap(xml: string, limit?: number): string[] {
  const urls = new Set<string>();

  for (const match of xml.matchAll(/<loc>([^<]*\/products\/[^<]+)<\/loc>/g)) {
    urls.add(match[1]);
    if (limit !== undefined && urls.size >= limit) {
      break;
    }
  }

  return [...urls];
}

// Cyberbiz 的 productVariantsInfo：版本以 | 分隔，每筆
// 「id,sku,價格,…,…,…,…,版本名,商品名 - 版本名,廠商,」。版本名本身可能含逗號，
// 所以用「後面的完整名稱以 ' - 版本名' 結尾」來找出版本名的邊界
export function parseVariantsInfo(info: string): ProductVariant[] | null {
  const raw: { label: string; price: number }[] = [];
  for (const record of info.split("|")) {
    const fields = record.split(",");
    if (fields.length < 9) continue;
    const price = Number(fields[2]);
    const rest = fields.slice(7).join(",").replace(/,[^,]*,?$/, "");
    let label = fields[7];
    for (let i = rest.indexOf(","); i !== -1; i = rest.indexOf(",", i + 1)) {
      const candidate = rest.slice(0, i);
      if (rest.slice(i + 1).endsWith(` - ${candidate}`)) {
        label = candidate;
        break;
      }
    }
    raw.push({ label, price });
  }
  return normalizeVariants(raw);
}

function extractVariants(html: string): ProductVariant[] | null {
  const m = html.match(/productVariantsInfo:\s*"((?:[^"\\]|\\.)*)"/);
  if (!m) return null;
  try {
    return parseVariantsInfo(JSON.parse(`"${m[1]}"`));
  } catch {
    return null;
  }
}

export function parseProductPage(html: string): ScrapedProduct {
  let data: {
    name?: string;
    image?: string;
    description?: string;
    offers?: { price?: string | number; availability?: string };
  } | null = null;

  for (const match of html.matchAll(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
  )) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed["@type"] === "Product") {
        data = parsed;
        break;
      }
    } catch {
      continue;
    }
  }

  if (!data?.name || data.offers?.price === undefined) {
    throw new NoProductDataError("Could not find Product JSON-LD on page");
  }

  const availability = data.offers.availability ?? "";
  let stockStatus: ScrapedProduct["stockStatus"];
  // 預購也看庫存：收單中的預購標 InStock（不限量），截止後標 OutOfStock（數量 0、不允許超賣）＝不能下單。
  // 2026-12-30 實抓 12 頁，JSON-LD 與版本庫存兩個訊號完全一致。
  // 「已售完」「加入購物車」這些字每一頁都有（樣板），不能當訊號
  if (data.name.includes("結單") || availability.includes("OutOfStock")) {
    stockStatus = "sold_out";
  } else if (data.name.includes("預購")) {
    stockStatus = "preorder";
  } else {
    stockStatus = "in_stock";
  }

  return {
    name: data.name,
    price: Number(data.offers.price),
    stockStatus,
    imageUrl: data.image ?? null,
    description: normalizeDescription(data.description),
    // JSON-LD 的價格是最低版本（多半是訂金）；訂金／全款版本在 productVariantsInfo
    variants: extractVariants(html),
  };
}
