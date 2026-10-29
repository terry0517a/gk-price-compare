// 無人島玩具（theuninhabitedisland.com）：EasyStore 平台，
// 商品頁內嵌 JSON 與夢迴玩物（kytoyscollection.easy.co）同構，解析器直接重用。
// 商品網址 slug 是日期（如 /products/20260831-18）。sitemap_products.xml 是索引
// （2026-10 實測 27 份）：第 1 份放最新商品，越後面越舊，最後兩份幾乎都是 2025 年
// 的補款賣場。同一份內不保證照時間排，所以取前幾份後仍要靠 slug 日期排序。
export { parseProductPage } from "./kytoyscollection";
export { isBalancePaymentListing } from "./types";

// 從 sitemap 索引取最新的 N 份分頁網址（索引順序＝新到舊）
export function newestSheetUrls(indexXml: string, count: number): string[] {
  return [...indexXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).slice(0, count);
}

export function pickLatestByDateSlug(urls: string[], limit: number): string[] {
  const dated = urls.map((url) => {
    const slug = url.split("/products/")[1] ?? "";
    const match = slug.match(/^(\d{8})/);
    return { url, date: match ? Number(match[1]) : 0 };
  });
  dated.sort((a, b) => b.date - a.date);
  return dated.slice(0, limit).map((d) => d.url);
}
