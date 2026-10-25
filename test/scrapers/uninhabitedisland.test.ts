import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  parseProductPage,
  pickLatestByDateSlug,
} from "../../lib/scrapers/uninhabitedisland";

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
