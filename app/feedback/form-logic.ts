// 回報表單的判斷邏輯（抽出來才能單獨測試）

export type FeedbackFormCategory = "issue" | "partnership";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmail(value: string): boolean {
  return EMAIL.test(value.trim());
}

// 送出鈕變灰時要說得出原因；剛打開、什麼都還沒填時不催
export function emailHint(category: FeedbackFormCategory, message: string, contact: string): string {
  if (category !== "partnership" || isValidEmail(contact)) return "";
  return message.trim() || contact.trim() ? "請填正確的 Email" : "";
}

// 商品頁的「回報價格有誤」會帶 ?item=<id>；網址可以亂改，只收正整數
export function itemPrefill(item: string | string[] | undefined): string {
  if (typeof item !== "string" || !/^[1-9]\d{0,9}$/.test(item) || Number(item) > 2147483647) return "";
  return `商品編號 ${item}\n`;
}
