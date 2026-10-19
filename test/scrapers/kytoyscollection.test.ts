import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseProductPage } from "../../lib/scrapers/kytoyscollection";

const productFixture = fs.readFileSync(
  path.join(__dirname, "..", "fixtures", "kytoyscollection-product.html"),
  "utf-8",
);

describe("kytoyscollection parseProductPage", () => {
  it("extracts name, price, stock status, and image", () => {
    const product = parseProductPage(productFixture);
    expect(product.name).toContain("皮卡丘");
    expect(product.price).toBe(740);
    expect(["in_stock", "preorder", "sold_out"]).toContain(product.stockStatus);
    expect(product.imageUrl).toMatch(/^https?:\/\//);
  });

  it("returns null variants when there is only one variant", () => {
    const product = parseProductPage(productFixture);
    expect(product.variants).toBeNull();
  });

  it("extracts a plain-text description with entities decoded", () => {
    const product = parseProductPage(productFixture);
    expect(product.description).toContain("比例：1/10");
    expect(product.description).toContain("LD×造夢坊"); // &times; 要解碼
    expect(product.description).not.toMatch(/<[a-z]+[^>]*>/); // 不得殘留 HTML 標籤
  });
});
