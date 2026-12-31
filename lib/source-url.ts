// 商品網址的統一寫法。同一件商品在店家那邊常有好幾種網址（中文與百分比編碼、有沒有語系前綴、
// 從分類頁或 sitemap 點進去），「是否已入庫」只比字串的話會重複收錄（2026-12-30 查出約 1,900 組）。
// 寫入與比對之前一律先經過這裡。

// Shopline（SCC）的語系前綴，例如 /zh-hant/products/x 與 /products/x 是同一頁
const LOCALE_PREFIX = /^\/(?:zh-hant|zh-cn|zh-tw|en|ja|ko|de|fr|id|ms|th|vi)(?=\/products\/)/i;
// EasyStore 從分類頁點進去的網址：/collections/<分類>/products/x 與 /products/x 是同一頁
const COLLECTION_PREFIX = /^\/collections\/[^/]+(?=\/products\/)/i;

// 解碼後會改變網址意義的字元（? # % / \ 空白 控制字元）維持編碼，其餘都還原成可讀文字
function decodeRun(run: string): string {
  try {
    return decodeURIComponent(run).replace(/[\s%?#/\\\p{Cc}]/gu, encodeURIComponent);
  } catch {
    return run;
  }
}

// 相容漢字（U+F900 起）會被 NFC 換成另一個字，換了就不是店家的網址；其餘才統一成 NFC
function toNfc(text: string): string {
  return text.replace(/[^\uF900-\uFAFF\u{2F800}-\u{2FA1F}]+/gu, (part) => part.normalize("NFC"));
}

// 商品網址只收 http／https。寫入資料庫前與顯示成連結前各檢查一次
export function isHttpUrl(url: string): boolean {
  return /^https?:\/\/[^\s/?#]+/i.test(url);
}

export function normalizeSourceUrl(raw: string): string {
  const m = raw.trim().match(/^(https?):\/\/([^/?#]+)([^?#]*)/i);
  if (!m) return raw;
  const path = toNfc(
    m[3].replace(/(?:%[0-9a-f]{2})+|[%\s]/gi, (token) =>
      token.length >= 3 ? decodeRun(token) : encodeURIComponent(token),
    ),
  )
    .replace(LOCALE_PREFIX, "")
    .replace(COLLECTION_PREFIX, "")
    .replace(/\/+$/, "");
  return `${m[1].toLowerCase()}://${m[2].toLowerCase()}${path}`;
}
