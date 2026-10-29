// GK國度 預購站（gk-nation.com）：EasyStore 平台，解析器重用夢迴玩物的。
// 另有現貨／補款站 gk-nation.waca.tw（WACA 平台，AWS WAF 擋程式），需無頭瀏覽器，另案處理。
// sitemap_products_1.xml 依 lastmod 新→舊，每日抓取取第一份分頁的最新一批。
export { parseProductPage } from "./kytoyscollection";
export const ORIGIN = "https://www.gk-nation.com";
