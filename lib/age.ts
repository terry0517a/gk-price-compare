// 年齡聲明：訪客按下「我已滿 18 歲」後記在 cookie 裡。
// 用 cookie（而不是只存在瀏覽器的 localStorage）是為了讓伺服器看得到：
// 沒聲明過的訪客，性感系與 18+ 的商品資料伺服器根本不查、不送，而不是送出去再用畫面遮住。
export const AGE_COOKIE = "gk_age";
export const AGE_COOKIE_VALUE = "1";
// 一年。Safari 對網頁自己寫的 cookie 最多只留 7 天，到期再聲明一次即可
export const AGE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** 這個分級的內容要不要先聲明年滿 18 歲 */
export function needsAgeConfirmation(contentRating: string): boolean {
  return contentRating !== "general";
}

/** 從 Cookie 字串判斷聲明過了沒（瀏覽器的 document.cookie 與請求的 Cookie 標頭格式相同） */
export function hasAgeCookie(cookieString: string | null | undefined): boolean {
  if (!cookieString) return false;
  return cookieString
    .split(";")
    .some((part) => part.trim() === `${AGE_COOKIE}=${AGE_COOKIE_VALUE}`);
}

/** 寫進 document.cookie 的字串；https 網站加上 Secure */
export function ageCookieString(secure: boolean): string {
  return `${AGE_COOKIE}=${AGE_COOKIE_VALUE}; Path=/; Max-Age=${AGE_COOKIE_MAX_AGE}; SameSite=Lax${secure ? "; Secure" : ""}`;
}
