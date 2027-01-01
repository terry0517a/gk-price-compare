// 玩購（onegotoys.easy.co）：EasyStore 平台，與夢迴玩物同構，解析器直接重用。
// 每日抓取用 Terry 指定的「人氣推薦」分類頁；全目錄回填走 sitemap_products 索引。
import { linkHrefs } from "./html";

export { parseProductPage } from "./kytoyscollection";

const BASE_URL = "https://onegotoys.easy.co";
export const DAILY_COLLECTION_URL = `${BASE_URL}/collections/%E4%BA%BA%E6%B0%A3%E6%8E%A8%E8%96%A6`;

// 分類頁的連結是 /collections/<分類>/products/<slug>，統一轉成 /products/<slug> 以便去重與比對
export function extractProductUrls(html: string): string[] {
  const urls = new Set<string>();
  for (const href of linkHrefs(html, (h) => h.includes("/products/"))) {
    const slug = href.split("/products/")[1]?.split(/[?#]/)[0];
    if (slug) urls.add(`${BASE_URL}/products/${slug}`);
  }
  return [...urls];
}
