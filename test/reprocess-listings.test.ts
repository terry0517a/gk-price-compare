import { describe, it, expect } from "vitest";
import { freshDb } from "./db/helpers";
import { upsertListing, type Listing } from "../lib/db/client";
import { reprocessListings } from "../scripts/reprocess-listings";

const make = (name: string, over: Partial<Listing> = {}): Listing => ({
  distributor: "toyer",
  name,
  price: 1000,
  fullPrice: 1000,
  depositPrice: null,
  currency: "TWD",
  stockStatus: "in_stock",
  sourceUrl: `https://e.com/${encodeURIComponent(name)}`,
  imageUrl: null,
  scrapedAt: "2026-12-01T00:00:00.000Z",
  series: null,
  contentRating: "general",
  ratingSource: "auto",
  description: null,
  isFeatured: false,
  variants: null,
  reviewStatus: "approved",
  ...over,
});

describe("reprocessListings", () => {
  it("預設不寫入；--apply 清版本、重算價格、下架非商品；重跑沒有變化", async () => {
    const db = await freshDb();
    await upsertListing(
      db,
      make("家庭教師 測試雕像", {
        price: 250,
        fullPrice: 250,
        variants: [
          { label: "全款A", price: 3000 },
          { label: "全款B", price: 3500 },
          { label: "需補國際運費-王*明全新未拆", price: 250 },
        ],
      }),
    );
    await upsertListing(db, make("手續費", { price: 10, fullPrice: 10 }));
    await upsertListing(db, make("【轉單】專用連結", { ratingSource: "manual" }));
    const read = async () =>
      (await db.execute("SELECT price, full_price, variants_json, series, review_status FROM listings ORDER BY id")).rows;
    const before = await read();

    expect((await reprocessListings(db, { apply: false })).length).toBeGreaterThan(0);
    expect(await read()).toEqual(before);

    await reprocessListings(db, { apply: true });
    const [statue, fee, approved] = await read();
    expect(statue).toMatchObject({ price: 3000, full_price: 3000, series: "家庭教師" });
    expect(String(statue.variants_json)).not.toContain("王");
    expect(fee.review_status).toBe("hidden");
    expect(approved.review_status).toBe("approved");
    expect(await reprocessListings(db, { apply: false })).toEqual([]);
  });
});
