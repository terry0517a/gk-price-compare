import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { extractProductUrls, parseProductPage } from "../../lib/scrapers/toystation";

const collectionFixture = fs.readFileSync(
  path.join(__dirname, "..", "fixtures", "toystation-collection.html"),
  "utf-8",
);

const productFixture = fs.readFileSync(
  path.join(__dirname, "..", "fixtures", "toystation-product.html"),
  "utf-8",
);

describe("toystation extractProductUrls", () => {
  it("extracts unique product page URLs from the category page", () => {
    const urls = extractProductUrls(collectionFixture);

    expect(urls.length).toBeGreaterThan(0);
    expect(
      urls.every((u) => u.startsWith("https://www.toystation.com.tw/products/")),
    ).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
  });
});

describe("toystation parseProductPage", () => {
  it("extracts name, lowest variant price, stock status, and image", () => {
    const product = parseProductPage(productFixture);

    expect(product.name).toContain("火影忍者");
    expect(product.name).not.toContain("玩驛");
    expect(product.price).toBe(4180);
    expect(product.stockStatus).toBe("preorder");
    expect(product.imageUrl).toMatch(/^https:\/\//);
  });

  it("extracts the variant list with labels and prices", () => {
    const product = parseProductPage(productFixture);
    expect(product.variants).not.toBeNull();
    expect(product.variants!.length).toBe(6);
    expect(product.variants).toContainEqual({
      label: "預購總價(需補國際運費)套入",
      price: 16520,
    });
    // 商品主價格維持最低版本價
    expect(product.price).toBe(4180);
  });

  it("extracts the product-description block as plain text", () => {
    const product = parseProductPage(productFixture);
    expect(product.description).toContain("尺寸");
    expect(product.description).toContain("鳴人");
    expect(product.description).not.toMatch(/<[a-z]+[^>]*>/);
  });
});
