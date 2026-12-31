import type { StockStatus } from "../db/client";
import { classifyPayment, isBalancePaymentListing, isPrivateOrderListing, isUnlistable } from "../pricing";

export { isBalancePaymentListing, isPrivateOrderListing, isUnlistable };

export interface ProductVariant {
  label: string;
  price: number;
}

export interface ScrapedProduct {
  name: string;
  price: number;
  stockStatus: StockStatus;
  imageUrl: string | null;
  description: string | null;
  // 多版本（比例/款式/訂金與總價…）；單一版本時為 null
  variants: ProductVariant[] | null;
}

// 頁面讀得到、但裡面沒有商品資料：多半是商品已下架（店家改放別的內容）。
// 整家店同時都這樣則是店家改版，由呼叫端看比例判斷（lib/price-reparse.ts）
export class NoProductDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoProductDataError";
  }
}

// 店家對「售罄、結單、代購請聊聊」的商品常標一個佔位價（99999、0、1…），那不是售價：
// 入庫後會被當成真實價格顯示，還會在「高價優先」排序時擠到最前面（2026-12-09 Terry 發現）
// 9999 於 2026-12-20 加入：59 件公開商品標 9999，幾乎都是「受鑿／代購請聊聊」
export const PLACEHOLDER_PRICES = [9999, 99999, 999999, 9999999, 99999999];

export function isPlaceholderPrice(price: number): boolean {
  return !(price > 1) || PLACEHOLDER_PRICES.includes(price);
}

// 商品的真實售價：主標價是佔位價時，改用版本裡最低的真實價格；
// 連版本都沒有真實價格就原樣回傳（呼叫端據此把商品隱藏）
export function resolvePrice(price: number, variants: ProductVariant[] | null): number {
  if (!isPlaceholderPrice(price)) return price;
  const real = (variants ?? []).map((v) => v.price).filter((p) => !isPlaceholderPrice(p));
  return real.length > 0 ? Math.min(...real) : price;
}

// 版本清單去重並檢查：少於兩個不同版本就視為單一版本（null）。
// 例外：唯一版本是訂金或尾款要保留，否則訂金會被當成售價拿去比價（唯一版本是全款＝售價，不必保留）
export function normalizeVariants(
  raw: { label?: unknown; price?: unknown }[],
): ProductVariant[] | null {
  const seen = new Set<string>();
  const variants: ProductVariant[] = [];
  for (const v of raw) {
    const label = String(v.label ?? "").trim();
    const price = Number(v.price);
    // 佔位價的版本（例如「補尾款 99999」）不是可買的價格，不列入
    if (!label || !Number.isFinite(price) || isPlaceholderPrice(price)) continue;
    const key = `${label}|${price}`;
    if (seen.has(key)) continue;
    seen.add(key);
    variants.push({ label, price });
  }
  if (variants.length === 1) {
    const kind = classifyPayment(variants[0].label);
    if (kind === "deposit" || kind === "balance") return variants;
  }
  return variants.length >= 2 ? variants : null;
}

// 把商品描述的 HTML 轉成可讀純文字：區塊標籤換行、其餘標籤剝除、常見實體解碼
export function htmlToText(html: string): string {
  const text = html
    .replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&times;/g, "×")
    .replace(/&middot;/g, "·")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text;
}

// 描述只存「節錄」：完整介紹文字屬店家著作，整段重製有著作權疑慮（2026-10-26 保護措施）
const MAX_DESCRIPTION_LENGTH = 600;

export function normalizeDescription(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = htmlToText(raw);
  if (!text) return null;
  if (text.length <= MAX_DESCRIPTION_LENGTH) return text;
  // 截斷點若落在 emoji（代理字元對）中間就退一格：落單的半個字元會讓 Turso 以 HTTP 400 拒收整筆商品
  let cut = MAX_DESCRIPTION_LENGTH;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut--;
  return `${text.slice(0, cut)}…`;
}

