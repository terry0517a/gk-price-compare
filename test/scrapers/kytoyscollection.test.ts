import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { extractProductUrls, parseProductPage } from "../../lib/scrapers/kytoyscollection";

const collectionFixture = fs.readFileSync(
  path.join(__dirname, "..", "fixtures", "kytoyscollection-collection.html"),
  "utf-8",
);

const productFixture = fs.readFileSync(
  path.join(__dirname, "..", "fixtures", "kytoyscollection-product.html"),
  "utf-8",
);

describe("extractProductUrls", () => {
  it("extracts unique product page URLs from the collection page", () => {
    const urls = extractProductUrls(collectionFixture);

    expect(urls.length).toBeGreaterThan(0);
    expect(
      urls.every((u) => u.startsWith("https://kytoyscollection.easy.co/")),
    ).toBe(true);
    expect(urls.every((u) => u.includes("/products/"))).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
  });
});

describe("parseProductPage", () => {
  it("extracts name, price, stock status, and image from the embedded product JSON", () => {
    const product = parseProductPage(productFixture);

    expect(product.name).toContain("五條");
    expect(product.price).toBe(3350);
    expect(product.stockStatus).toBe("in_stock");
    expect(product.imageUrl).toMatch(/^https:\/\//);
  });
});
