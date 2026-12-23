import { describe, it, expect, beforeEach } from "vitest";
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import { upsertListing, recordItemView, getRecentViews, getViewStats, getListingsByIds, taipeiDay, type Listing } from "../lib/db/client";
import { parseFavorites, toggleFavorite, MAX_FAVORITES } from "../lib/favorites";
import { popularityScore } from "../lib/popularity";

const make = (o: Partial<Listing>): Listing => ({
  distributor: "toystation", name: "某工作室 魯夫 海賊王", price: 5000, fullPrice: 5000, depositPrice: null,
  currency: "TWD", stockStatus: "preorder", sourceUrl: `https://e.com/${Math.random()}`,
  imageUrl: "https://e.com/a.jpg", scrapedAt: "2026-12-01T00:00:00.000Z", series: null,
  contentRating: "general", ratingSource: "auto", description: null, isFeatured: false,
  variants: null, reviewStatus: "approved", ...o,
});

describe("item views", () => {
  let db: Db;
  let ids: number[];
  beforeEach(async () => {
    db = await freshDb();
    await upsertListing(db, make({ name: "公開 A" }));
    await upsertListing(db, make({ name: "公開 B" }));
    await upsertListing(db, make({ name: "待審 C", reviewStatus: "pending" }));
    ids = (await db.execute("SELECT id FROM listings ORDER BY id")).rows.map((r) => Number(r.id));
  });

  it("uses the Taipei calendar day", () => {
    expect(taipeiDay(new Date("2026-12-20T15:59:00Z"))).toBe("2026-12-20");
    expect(taipeiDay(new Date("2026-12-20T16:00:00Z"))).toBe("2026-12-21");
  });

  it("counts views per item per day, only for public items", async () => {
    const today = new Date("2026-12-20T04:00:00Z");
    const lastWeek = new Date("2026-12-15T04:00:00Z");
    const longAgo = new Date("2026-10-01T04:00:00Z");
    await recordItemView(db, ids[0], today);
    await recordItemView(db, ids[0], today);
    await recordItemView(db, ids[0], lastWeek);
    await recordItemView(db, ids[1], longAgo);
    await recordItemView(db, ids[2], today); // 待審：不記
    await recordItemView(db, 999999, today); // 不存在：不記

    expect((await db.execute("SELECT COUNT(*) AS n FROM item_views")).rows[0].n).toBe(3);
    const recent = await getRecentViews(db, 30, today);
    expect([...recent]).toEqual([[ids[0], 3]]);

    const stats = await getViewStats(db, today);
    expect(stats).toMatchObject({ today: 2, last7: 3, last30: 3 });
    expect(stats.top).toEqual([{ id: ids[0], name: "公開 A", views: 3 }]);
    expect(stats.daily).toEqual([{ day: "2026-12-20", views: 2 }, { day: "2026-12-15", views: 1 }]);
  });

  it("getListingsByIds keeps the requested order and skips non-public ids", async () => {
    const items = await getListingsByIds(db, [ids[1], ids[2], 424242, ids[0]]);
    expect(items.map((l) => l.name)).toEqual(["公開 B", "公開 A"]);
    expect(await getListingsByIds(db, [])).toEqual([]);
  });
});

describe("popularity uses real views, capped", () => {
  const base = { name: "某工作室 魯夫", series: null, stockStatus: "preorder" as const, hasImage: true, fullPrice: 5000, otherSellers: 0 };
  it("adds 4 per view up to 80", () => {
    const zero = popularityScore(base);
    expect(popularityScore({ ...base, recentViews: 5 })).toBe(zero + 20);
    expect(popularityScore({ ...base, recentViews: 5000 })).toBe(zero + 80);
  });
});

describe("favorites", () => {
  it("parses stored lists defensively", () => {
    expect(parseFavorites(null)).toEqual([]);
    expect(parseFavorites("not json")).toEqual([]);
    expect(parseFavorites('{"a":1}')).toEqual([]);
    expect(parseFavorites('[3, "x", 3, -1, 2.5, 7]')).toEqual([3, 7]);
    expect(parseFavorites(JSON.stringify(Array.from({ length: 500 }, (_, i) => i + 1)))).toHaveLength(MAX_FAVORITES);
  });
  it("toggles, newest first", () => {
    expect(toggleFavorite([1, 2], 3)).toEqual([3, 1, 2]);
    expect(toggleFavorite([1, 2], 1)).toEqual([2]);
  });
});
