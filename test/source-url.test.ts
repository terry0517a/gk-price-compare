import { describe, expect, it } from "vitest";
import { normalizeSourceUrl } from "../lib/source-url";

describe("normalizeSourceUrl", () => {
  it.each([
    // 玩具給庫：補抓拿到的是百分比編碼，舊資料是中文
    ["https://www.toyer-gk.com/products/%E2%88%9E-rukawa-kaede", "https://www.toyer-gk.com/products/∞-rukawa-kaede"],
    // SCC：同一頁有語系前綴與沒有前綴兩種網址
    ["https://www.scctoys.com.tw/zh-hant/products/a29826", "https://www.scctoys.com.tw/products/a29826"],
    // 夢迴玩物：從分類頁點進去的網址
    [
      "https://kytoyscollection.easy.co/collections/%E7%8F%BE%E8%B2%A8%E5%B0%88%E5%8D%80/products/stock-20261222-e02",
      "https://kytoyscollection.easy.co/products/stock-20261222-e02",
    ],
    ["https://jigk.com.tw/item/pd67346a1bb1b0c?ref=home#top", "https://jigk.com.tw/item/pd67346a1bb1b0c"],
    ["HTTPS://WWW.Toyer-GK.com/products/Abc/", "https://www.toyer-gk.com/products/Abc"],
    // 分解形式的 é（e＋重音符號）與合成形式視為同一個
    ["https://t.com/products/cafe\u0301", "https://t.com/products/caf\u00e9"],
  ])("%s → %s", (raw, expected) => {
    expect(normalizeSourceUrl(raw)).toBe(expected);
    expect(normalizeSourceUrl(expected)).toBe(expected);
  });

  it("保留解碼後會改變意義的字元（? # % / 空白），重複正規化結果不變", () => {
    const url = "https://t.com/products/100%25-a%3Fb%23c%2Fd%20e";
    expect(normalizeSourceUrl(url)).toBe(url);
    expect(normalizeSourceUrl("https://t.com/products/a\u00a0b")).toBe("https://t.com/products/a%C2%A0b");
    // 壞掉的編碼原樣留著，不能丟例外讓整批抓取中斷
    expect(normalizeSourceUrl("https://t.com/products/%E9%A0")).toBe("https://t.com/products/%E9%A0");
  });

  it("相容漢字不改寫：改了網址就不是店家的那一頁（夢迴玩物有一件）", () => {
    expect(normalizeSourceUrl("https://t.com/products/\uf979")).toBe("https://t.com/products/\uf979");
  });

  it("不是網址就原樣回傳", () => {
    expect(normalizeSourceUrl("(product list)")).toBe("(product list)");
  });
});
