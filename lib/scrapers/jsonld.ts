// schema.org Product 的 JSON-LD：Shopline（SCC 玩具屋）、bvshop（吉Toys）商品頁都有。
// 這裡只負責找出並解析，庫存判定交給各家（命名慣例不同）。

export interface ProductJsonLd {
  name: string;
  image: string | null;
  description: string | null;
  price: number;
  availability: string;
}

export function findProductJsonLd(html: string): ProductJsonLd | null {
  // 標籤屬性順序各平台不同（bvshop 會先放 id），只要求含 type="application/ld+json"
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(m[1]);
    } catch {
      continue;
    }
    const candidates = Array.isArray(parsed) ? parsed : [parsed];
    for (const c of candidates) {
      const d = c as {
        "@type"?: string;
        name?: string;
        image?: string | string[];
        description?: string | null;
        offers?: { price?: string | number; availability?: string } | { price?: string | number; availability?: string }[];
      };
      if (d?.["@type"] !== "Product" || !d.name) continue;
      const offer = Array.isArray(d.offers) ? d.offers[0] : d.offers;
      const price = Number(offer?.price);
      if (!Number.isFinite(price)) continue;
      return {
        name: d.name,
        image: Array.isArray(d.image) ? (d.image[0] ?? null) : (d.image ?? null),
        description: d.description ?? null,
        price,
        availability: offer?.availability ?? "",
      };
    }
  }
  return null;
}

export function metaContent(html: string, property: string): string | null {
  // 屬性順序兩種寫法都接受：<meta property="x" content="y"> 與 <meta content="y" property="x">
  const re1 = new RegExp(`<meta[^>]+(?:property|name)="${property}"[^>]+content="([^"]*)"`, "i");
  const re2 = new RegExp(`<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="${property}"`, "i");
  const m = html.match(re1) ?? html.match(re2);
  return m ? m[1] : null;
}
