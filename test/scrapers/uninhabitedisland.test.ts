import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  parseProductPage,
  pickLatestByDateSlug,
} from "../../lib/scrapers/uninhabitedisland";
import { isBalancePaymentListing } from "../../lib/scrapers/types";

const productFixture = fs.readFileSync(
  path.join(__dirname, "..", "fixtures", "uninhabitedisland-product.html"),
  "utf-8",
);

describe("uninhabitedisland parseProductPage", () => {
  it("extracts name, price, stock and description (EasyStore embedded JSON)", () => {
    const product = parseProductPage(productFixture);
    expect(product.name).toContain("姬子");
    expect(product.price).toBe(2880);
    expect(["in_stock", "preorder", "sold_out"]).toContain(product.stockStatus);
  });
});

describe("isBalancePaymentListing（所有代理商通用）", () => {
  it("flags 補款 listings (balance-due pages whose price is the remainder, not the sale price)", () => {
    expect(isBalancePaymentListing("【補款】我的英雄學院 綠谷出久 X XFire")).toBe(true);
    expect(isBalancePaymentListing("【補款】海賊王 GK 蒐藏雕像 四檔魯夫 [UNO工作室]")).toBe(true);
    expect(isBalancePaymentListing("【補款專用】海外發貨")).toBe(true);
    expect(isBalancePaymentListing("【現貨】Hot Toys MMS624 蜘蛛人")).toBe(false);
    expect(isBalancePaymentListing("【預購】鏈鋸人 GK 蒐藏雕像")).toBe(false);
  });
});

describe("pickLatestByDateSlug", () => {
  it("sorts product URLs by the date slug descending and caps at limit", () => {
    const urls = [
      "https://theuninhabitedisland.com/products/20241029-8-1",
      "https://theuninhabitedisland.com/products/20260831-18",
      "https://theuninhabitedisland.com/products/20250722-4-1",
      "https://theuninhabitedisland.com/products/20260901-2",
    ];
    const picked = pickLatestByDateSlug(urls, 2);
    expect(picked).toEqual([
      "https://theuninhabitedisland.com/products/20260901-2",
      "https://theuninhabitedisland.com/products/20260831-18",
    ]);
  });

  it("keeps undated URLs at the end instead of dropping them", () => {
    const urls = [
      "https://theuninhabitedisland.com/products/no-date-slug",
      "https://theuninhabitedisland.com/products/20260901-2",
    ];
    expect(pickLatestByDateSlug(urls, 2)).toEqual([
      "https://theuninhabitedisland.com/products/20260901-2",
      "https://theuninhabitedisland.com/products/no-date-slug",
    ]);
  });
});
