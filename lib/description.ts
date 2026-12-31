// 商品描述裡的店家購物須知（取消訂單、售後、匯款、社群帳號…）不是商品資訊，還很長。
// 各店的須知都接在規格與價格後面、以固定標題開頭，所以從第一個標題開始整段截掉。
// 只影響顯示；資料庫保留原文（價格判斷仍讀原文）
const POLICY_HEADING =
  /^\s*(預購商品禁止回流|預購商品須知|商品售後條款|商品售後服務須|購買前請詳閱本賣場|※預購流程|※下標後|【寄送\/自取服務】|【寄送服務】|【注意事項】|【網址連結】|➤ ?訂購方式|LINE社群|歡迎至以下社群媒體|🚫現貨)/;

// 不二GK 的描述開頭帶著網頁樣式碼
const STYLE_JUNK = /^\s*p, li \{[^}]*\}\s*/;

export function cleanDescription(description: string | null): string | null {
  if (!description) return null;
  const text = description.replace(STYLE_JUNK, "");
  const lines = text.split("\n");
  const cut = lines.findIndex((line) => POLICY_HEADING.test(line));
  if (cut < 0) return text;
  // 須知前面常有一排分隔線，一起拿掉
  const kept = lines
    .slice(0, cut)
    .join("\n")
    .replace(/[\s─—⁝-]+$/, "");
  return kept || text;
}
