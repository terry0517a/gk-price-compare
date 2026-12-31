// sitemap 通用工具：抽出 <url> 條目並依 lastmod 取最新。
// EasyStore / Shopline 都會在 sitemap 標 lastmod，用它找「最近上架或異動」的商品，
// 比各家不一致的分類頁可靠。

export interface SitemapEntry {
  url: string;
  lastmod: string; // ISO 字串；沒有時為空字串
}

export function parseSitemapEntries(xml: string): SitemapEntry[] {
  const entries: SitemapEntry[] = [];
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = m[1].match(/<loc>\s*([^<\s]+)\s*<\/loc>/)?.[1];
    if (!loc) continue;
    const lastmod = m[1].match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/)?.[1] ?? "";
    entries.push({ url: loc.replace(/&amp;/g, "&"), lastmod });
  }
  return entries;
}

// 依 lastmod 新→舊排序（缺日期的排最後），可用 filter 只留商品頁，再截 limit 筆
export function newestByLastmod(
  entries: SitemapEntry[],
  limit: number,
  filter: (url: string) => boolean = () => true,
): string[] {
  return entries
    .filter((e) => filter(e.url))
    .sort((a, b) => (b.lastmod || "").localeCompare(a.lastmod || ""))
    .slice(0, limit)
    .map((e) => e.url);
}

// 從 sitemap 索引（<sitemapindex>）取各分頁網址
export function parseSitemapIndex(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
}

// EasyStore 系的商品清單索引。這個檔案是店家即時產生的，偶爾慢到逾時；
// 帶不帶參數內容相同、各自快取，所以一個抓不到就換另一個，都抓不到才算失敗。
// 2026-12-31 實測 GK國度：帶參數的 60 秒後回 504，不帶參數的 14 秒就有
export async function fetchEasystoreIndex(
  get: (url: string) => Promise<string>,
  origin: string,
): Promise<string> {
  const url = `${origin}/sitemap_products.xml`;
  try {
    return await get(url);
  } catch {
    return await get(`${url}?page=1&limit=500`);
  }
}
