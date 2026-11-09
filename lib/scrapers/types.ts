import type { StockStatus } from "../db/client";
import { classifyPayment } from "../pricing";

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
    if (!label || !Number.isFinite(price) || price <= 0) continue;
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

// 【補款】賣場的標價是「尾款餘額」不是售價，入庫會污染比價——所有代理商一律跳過
export function isBalancePaymentListing(name: string): boolean {
  return name.includes("補款");
}
