// GK國度 預購站（gk-nation.com）：EasyStore 平台，解析器重用夢迴玩物的。
// 另有現貨／補款站 gk-nation.waca.tw（WACA 平台，AWS WAF 擋程式），需無頭瀏覽器，另案處理。
// sitemap_products_1.xml 依 lastmod 新→舊，每日抓取取第一份分頁的最新一批。
import { extractProductJson, parseProductPage as parseEasyStorePage } from "./kytoyscollection";
import type { ScrapedProduct } from "./types";

export const ORIGIN = "https://www.gk-nation.com";

// 這個站是預購站：裝飾畫、滑鼠墊、展示箱的品名沒寫「預購」、版本也只有「全款（到貨需補國際運費）」，
// 但下單後才向工作室訂。真正的現貨品名會寫「現貨」，而且庫存是有限的件數；
// 2026-12-30 實抓 8 頁：沒寫現貨的 6 頁全是無限庫存，寫現貨的 2 頁都是剩 1 件
export function parseProductPage(html: string): ScrapedProduct {
  const product = parseEasyStorePage(html);
  if (product.stockStatus !== "in_stock" || product.name.includes("現貨")) return product;
  const { variants = [] } = extractProductJson(html) as { variants?: { infinite_stock?: boolean }[] };
  const madeToOrder = variants.length > 0 && variants.every((v) => v.infinite_stock === true);
  return madeToOrder ? { ...product, stockStatus: "preorder" } : product;
}
