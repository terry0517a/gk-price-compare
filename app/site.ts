// 全站共用的站台資訊。換網域時只要改這裡
export const SITE_URL = "https://gk-price-compare.vercel.app";
export const SITE_NAME = "GK 比價";
export const SITE_TITLE = "GK 比價｜全台 GK 代理商價格一次看";
export const SITE_DESCRIPTION = "一站比較多家 GK 代理商的商品價格與庫存";
export const CONTACT_EMAIL = "tslw.team@gmail.com";

// 分享到 LINE／Facebook 的縮圖（public/og.png，1200×630 的靜態圖，不耗運算額度）
export const SHARE_IMAGE = "/og.png";

// 分頁標題統一寫法。不用 Next 的 title.template：既有頁面的標題已自帶站名，套樣板會重複兩次
export function pageTitle(title: string): string {
  return `${title}｜${SITE_NAME}`;
}
