import { describe, it, expect } from "vitest";
import {
  createDb,
  upsertListing,
  getAllListings,
  getMatchesForListing,
  type Listing,
} from "../lib/db/client";
import { enrichAndMatch } from "../lib/scrape-runner";

function listing(distributor: string, name: string): Listing {
  return {
    distributor,
    name,
    price: 1000,
    currency: "TWD",
    stockStatus: "in_stock",
    sourceUrl: `https://example.com/${distributor}/${encodeURIComponent(name)}`,
    imageUrl: null,
    scrapedAt: "2026-10-08T00:00:00.000Z",
    series: null,
    contentRating: "general" as const,
  };
}

describe("enrichAndMatch", () => {
  it("fills series/is_adult and rebuilds matches", async () => {
    const db = await createDb(":memory:");
    await upsertListing(db, listing("kytoyscollection", "【海外現貨】抽象 002 卡卡西阿尼 火影忍者 間諜家家酒"));
    await upsertListing(db, listing("toyer", "【預購】抽象 002 卡卡西阿尼 火影忍者"));
    await upsertListing(db, listing("toystation", "【可動預購】可色色 ROSEIDOL ROSE005"));

    const result = await enrichAndMatch(db);
    expect(result.enriched).toBe(3);
    expect(result.matchPairs).toBeGreaterThanOrEqual(2);

    const rows = await getAllListings(db);
    const kakashi = rows.find((r) => r.distributor === "kytoyscollection")!;
    const adult = rows.find((r) => r.distributor === "toystation")!;
    expect(kakashi.series).toBe("火影忍者");
    expect(adult.contentRating).toBe("adult");

    const matches = await getMatchesForListing(db, kakashi.id);
    expect(matches.some((m) => m.distributor === "toyer")).toBe(true);
  });
});
