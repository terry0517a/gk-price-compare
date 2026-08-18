import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { extractProductUrls } from "../../lib/scrapers/kytoyscollection";

const collectionFixture = fs.readFileSync(
  path.join(__dirname, "..", "fixtures", "kytoyscollection-collection.html"),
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
