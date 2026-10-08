import { describe, it, expect, beforeEach } from "vitest";
import type { Client } from "@libsql/client";
import {
  createDb,
  upsertListing,
  getAllListings,
  getListingById,
  getMatchesForListing,
  updateListingEnrichment,
  replaceAllMatches,
  type Listing,
} from "../../lib/db/client";

function makeListing(overrides: Partial<Listing> = {}): Listing {
  return {
    distributor: "kytoyscollection",
    name: "測試商品",
    price: 1000,
    currency: "TWD",
    stockStatus: "in_stock",
    sourceUrl: `https://example.com/${Math.random()}`,
    imageUrl: null,
    scrapedAt: "2026-10-08T00:00:00.000Z",
    series: null,
    isAdult: false,
    ...overrides,
  };
}

describe("db client", () => {
  let db: Client;

  beforeEach(async () => {
    db = await createDb(":memory:");
  });

  it("round-trips series and isAdult through upsert and getAllListings", async () => {
    await upsertListing(db, makeListing({ series: "海賊王", isAdult: true }));
    const [row] = await getAllListings(db);
    expect(row.series).toBe("海賊王");
    expect(row.isAdult).toBe(true);
  });

  it("getListingById returns the listing or null", async () => {
    await upsertListing(db, makeListing());
    const [row] = await getAllListings(db);
    expect((await getListingById(db, row.id))?.name).toBe("測試商品");
    expect(await getListingById(db, 99999)).toBeNull();
  });

  it("updateListingEnrichment writes series and is_adult", async () => {
    await upsertListing(db, makeListing());
    const [row] = await getAllListings(db);
    await updateListingEnrichment(db, row.id, "寶可夢", true);
    const updated = await getListingById(db, row.id);
    expect(updated?.series).toBe("寶可夢");
    expect(updated?.isAdult).toBe(true);
  });

  it("replaceAllMatches rebuilds the table and getMatchesForListing joins listings", async () => {
    await upsertListing(db, makeListing({ name: "A 商品" }));
    await upsertListing(db, makeListing({ distributor: "toyer", name: "B 商品" }));
    const [a, b] = (await getAllListings(db)).sort((x, y) => x.id - y.id);

    await replaceAllMatches(db, [
      { listingId: a.id, matchedListingId: b.id, score: 0.8 },
      { listingId: b.id, matchedListingId: a.id, score: 0.8 },
    ]);
    const matches = await getMatchesForListing(db, a.id);
    expect(matches).toHaveLength(1);
    expect(matches[0].name).toBe("B 商品");
    expect(matches[0].score).toBe(0.8);

    // 重建後舊資料消失
    await replaceAllMatches(db, []);
    expect(await getMatchesForListing(db, a.id)).toHaveLength(0);
  });
});
