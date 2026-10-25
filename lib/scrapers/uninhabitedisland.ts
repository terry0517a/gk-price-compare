// 無人島玩具（theuninhabitedisland.com）：EasyStore 平台，
// 商品頁內嵌 JSON 與夢迴玩物（kytoyscollection.easy.co）同構，解析器直接重用。
// 商品網址 slug 是日期（如 /products/20260831-18），sitemap 不照時間排，
// 取最新商品要靠 slug 日期排序。
export { parseProductPage } from "./kytoyscollection";

export function pickLatestByDateSlug(urls: string[], limit: number): string[] {
  const dated = urls.map((url) => {
    const slug = url.split("/products/")[1] ?? "";
    const match = slug.match(/^(\d{8})/);
    return { url, date: match ? Number(match[1]) : 0 };
  });
  dated.sort((a, b) => b.date - a.date);
  return dated.slice(0, limit).map((d) => d.url);
}

// 【補款】賣場的標價是「尾款餘額」不是售價，入庫會污染比價——一律跳過
export function isBalancePaymentListing(name: string): boolean {
  return name.includes("補款");
}
