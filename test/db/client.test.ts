import { describe, it, expect, beforeEach } from "vitest";
import type Database from "better-sqlite3";
import { createDb, upsertListing, getAllListings, type Listing } from "../../lib/db/client";

describe("db client", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = createDb(":memory:");
  });

  it("inserts and retrieves a listing", () => {
    const listing: Listing = {
      distributor: "kytoyscollection",
      name: "測試商品",
      price: 1000,
      currency: "TWD",
      stockStatus: "in_stock",
      sourceUrl: "https://example.com/products/test",
      imageUrl: "https://example.com/test.jpg",
      scrapedAt: "2026-08-14T00:00:00.000Z",
    };

    upsertListing(db, listing);
    const all = getAllListings(db);

    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject(listing);
  });

  it("updates an existing listing instead of duplicating it", () => {
    const base: Listing = {
      distributor: "kytoyscollection",
      name: "測試商品",
      price: 1000,
      currency: "TWD",
      stockStatus: "in_stock",
      sourceUrl: "https://example.com/products/test",
      imageUrl: null,
      scrapedAt: "2026-08-14T00:00:00.000Z",
    };

    upsertListing(db, base);
    upsertListing(db, { ...base, price: 1200, stockStatus: "sold_out" });

    const all = getAllListings(db);
    expect(all).toHaveLength(1);
    expect(all[0].price).toBe(1200);
    expect(all[0].stockStatus).toBe("sold_out");
  });
});
