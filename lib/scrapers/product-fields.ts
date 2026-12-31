// 解析結果 → 資料庫欄位。新抓、補抓、輪替重抓都走這一份，
// 同一頁不管從哪條路進來，價格、庫存、作品、分級都會一樣。
import { detectRating, detectSeries } from "../matching";
import { settleStockStatus } from "../popularity";
import { cleanVariants, toListingPrices, variantsToStore } from "../pricing";
import { resolvePrice, type ScrapedProduct } from "./types";

export function toProductFields(product: ScrapedProduct) {
  // 版本裡「給某位客人補款用」的項目（帶客人姓名）不是商品版本：價格用清掉之後的清單算，存的也是清過的
  const variants = cleanVariants(product.variants);
  return {
    name: product.name,
    // 標價改存全款價；訂金另存，永不參與比價。主標價是佔位價（99999 等）時改用最低的真實版本價
    ...toListingPrices({ ...product, variants, price: resolvePrice(product.price, variants) }),
    stockStatus: settleStockStatus(product.name, product.stockStatus),
    imageUrl: product.imageUrl,
    description: product.description,
    variants: variantsToStore(product.variants),
    series: detectSeries(product.name),
    contentRating: detectRating(product.name),
  };
}
