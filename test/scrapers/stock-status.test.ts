import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { settleStockStatus } from "../../lib/popularity";
import * as gknation from "../../lib/scrapers/gknation";
import * as toystation from "../../lib/scrapers/toystation";
import { NoProductDataError } from "../../lib/scrapers/types";

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "..", "fixtures", name), "utf8");

describe("settleStockStatus", () => {
  it.each([
    ["【已結單需要請洽客服】壽屋 明智吾郎", "preorder", "sold_out"],
    ["【售罄展示追加請私訊客服】海賊王 柯拉松", "in_stock", "sold_out"],
    ["〘 不二GK 〙完售 代購請聊聊 犬夜叉", "preorder", "sold_out"],
    ["〘 不二GK 〙受鑿 代購請聊聊 寶可夢", "in_stock", "sold_out"],
    ["【預購】火影忍者 鳴人 X Gap-Studio", "in_stock", "preorder"],
    // 還在收單
    ["【預購】Akatsuki 曉 NO.8 火影忍者 隨時結單", "preorder", "preorder"],
    // 兩種字樣都有：不猜
    ["【海外現貨】原預購款 皮卡丘", "in_stock", "in_stock"],
    ["【在台現貨】皮卡丘", "in_stock", "in_stock"],
    ["【預購】皮卡丘", "sold_out", "sold_out"],
  ] as const)("%s（%s）→ %s", (name, scraped, expected) => {
    expect(settleStockStatus(name, scraped)).toBe(expected);
  });
});

describe("玩驛的庫存欄位", () => {
  const html = fixture("toystation-product.html");
  it("JSON-LD 標 OutOfStock（按鈕是「完售」）→ 售完，就算名稱寫預購", () => {
    expect(toystation.parseProductPage(html).stockStatus).toBe("preorder");
    const soldOut = html.replaceAll("http://schema.org/InStock", "http://schema.org/OutOfStock");
    expect(soldOut).not.toBe(html);
    expect(toystation.parseProductPage(soldOut).stockStatus).toBe("sold_out");
  });

  it("沒有商品資料的頁面丟出可辨識的錯誤", () => {
    expect(() => toystation.parseProductPage("<html></html>")).toThrow(NoProductDataError);
  });
});

describe("GK國度：預購站的裝飾畫不是現貨", () => {
  const page = (name: string, infinite: boolean) =>
    `<script>x({ product: ${JSON.stringify({
      name, available: true, price: 740,
      variants: [{ title: "全款（到貨需補國際運費）", price: 74000, infinite_stock: infinite, inventory_quantity: infinite ? null : 1 }],
    })}, onVariantSelected })</script>`;

  it("無限庫存、品名沒寫現貨 → 預購；寫現貨或有限件數 → 現貨", () => {
    expect(gknation.parseProductPage(page("星空《國風鼬》裝飾畫", true)).stockStatus).toBe("preorder");
    expect(gknation.parseProductPage(page("【在台現貨】便服貝吉塔", true)).stockStatus).toBe("in_stock");
    expect(gknation.parseProductPage(page("便服貝吉塔", false)).stockStatus).toBe("in_stock");
  });
});
