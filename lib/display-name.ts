// 顯示用的商品名稱：店家標題開頭常塞給自家客人看的狀態與客服訊息
// （【已結單需要請洽客服】、〘 不二GK 〙預購、【售罄展示追加請私訊客服@…】），
// 在比價網站上是雜訊，還把真正的品名擠到看不見。狀態由卡片上的貼紙表達。
// 只影響顯示；搜尋、配對、分級仍用原始名稱。

const LEADING_GROUP = /^\s*(?:【[^】]{0,40}】|〖[^〗]{0,40}〗|〘[^〙]{0,40}〙|《[^》]{0,6}(?:預購|現貨|代購)[^》]{0,6}》|[(（][^)）]{0,12}[)）])\s*/;
const LEADING_WORD = /^\s*[*＊]?(?:全新現貨|爆款預購|先行預購|CP值超高|預購|現貨|代購請聊聊|代購|受鑿|結單|已結單|售罄|絕版)\s*[｜|:：\-－]?\s*/;
// 夢迴玩物的網頁把價格欄的字抓進了品名
const PRICE_LABEL = /\s*Regular price(\s*NT\$\s*[\d,]+)?/g;
// 玩具給庫的促銷期限（(限時優惠中)、(限時優惠至2026/09/30)、(早鳥優惠價到9/5)、結尾的「優惠價到12/31」）
const PROMO = /\s*[(（][^()（）]{0,6}(限時優惠|優惠價)[^()（）]{0,30}[)）]|\s+(早鳥)?優惠價[到至~][\d/]+\s*$/g;
// 吉Toys 品名結尾多一條分隔線
const TRAILING_BAR = /[\s｜|]+$/;
// 玩具給庫在結尾加的六碼日期（260820）
const TRAILING_CODE = /\s+\d{6}\s*$/;

export function displayName(name: string): string {
  let text = name;
  for (let i = 0; i < 6; i++) {
    const next = text.replace(LEADING_GROUP, "").replace(LEADING_WORD, "");
    if (next === text) break;
    text = next;
  }
  text = text.replace(PRICE_LABEL, "").replace(PROMO, "").replace(TRAILING_BAR, "").replace(TRAILING_CODE, "").replace(/\s+/g, " ").trim();
  // 整個標題都是括號內容時不要清成空白
  return text.length >= 4 ? text : name.trim();
}
