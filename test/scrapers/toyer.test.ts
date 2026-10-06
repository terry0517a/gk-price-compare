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
    expect(product.stockStatus).toBe("sold_out");
    expect(product.imageUrl).toMatch(/^https:\/\//);
  });
});
