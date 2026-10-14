import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { extractProductUrlsFromSitemap, parseProductPage } from "../../lib/scrapers/toyer";

const sitemapFixture = fs.readFileSync(
  path.join(__dirname, "..", "fixtures", "toyer-sitemap.xml"),
  "utf-8",
);

const productFixture = fs.readFileSync(
  path.join(__dirname, "..", "fixtures", "toyer-product.html"),
  "utf-8",
);

describe("toyer extractProductUrlsFromSitemap", () => {
  it("extracts product URLs from the sitemap, capped at the given limit", () => {
    const urls = extractProductUrlsFromSitemap(sitemapFixture, 10);

    expect(urls).toHaveLength(10);
    expect(
      urls.every((u) => u.startsWith("https://www.toyer-gk.com/products/")),
    ).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("returns all product URLs when no limit is given", () => {
    const urls = extractProductUrlsFromSitemap(sitemapFixture);
    expect(urls).toHaveLength(30);
  });
});

describe("toyer parseProductPage", () => {
  it("extracts name, price, stock status, and image from the JSON-LD block", () => {
    const product = parseProductPage(productFixture);

    expect(product.name).toContain("神隱");
    expect(product.price).toBe(820);
    expect(product.stockStatus).toBe("preorder");
    expect(product.imageUrl).toMatch(/^https:\/\//);
  });

  it("extracts the JSON-LD description", () => {
    const product = parseProductPage(productFixture);
    expect(product.description).toContain("已含進口稅金");
  });

  it("marks 結單 items as sold_out even if the name also says 預購", () => {
    // 以 parse 出的實際商品名為錨點替換，避免誤改 fixture 裡其他 JSON 的 name 欄位
    const baseName = parseProductPage(productFixture).name;
    const html = productFixture.replaceAll(baseName, `【預購已結單】${baseName}`);
    expect(parseProductPage(html).stockStatus).toBe("sold_out");
  });

  it("marks items without 預購 and without OutOfStock as in_stock", () => {
    const baseName = parseProductPage(productFixture).name;
    const html = productFixture
      .replaceAll(baseName, "現貨 可達鴨 寶可夢")
      .replaceAll('"availability":"OutOfStock"', '"availability":"InStock"');
    expect(parseProductPage(html).stockStatus).toBe("in_stock");
  });
});
