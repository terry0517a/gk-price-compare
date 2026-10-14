import type { StockStatus } from "../db/client";

export interface ScrapedProduct {
  name: string;
  price: number;
  stockStatus: StockStatus;
  imageUrl: string | null;
  description: string | null;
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

// 描述太長時截斷（資料庫與頁面都不需要整篇條款）
const MAX_DESCRIPTION_LENGTH = 2000;

export function normalizeDescription(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = htmlToText(raw);
  if (!text) return null;
  return text.length > MAX_DESCRIPTION_LENGTH
    ? `${text.slice(0, MAX_DESCRIPTION_LENGTH)}…`
    : text;
}
