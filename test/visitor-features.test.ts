import { describe, it, expect, beforeEach } from "vitest";
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import { upsertListing, getRecentViews, getViewStats, getListingsByIds, taipeiDay, type Listing } from "../lib/db/client";
import { recordItemViews } from "../lib/db/limits";
import { parseFavorites, toggleFavorite, MAX_FAVORITES, splitByAge } from "../lib/favorites";
import { ageCookieString, hasAgeCookie, needsAgeConfirmation } from "../lib/age";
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
    const view = (listingId: number, visitor: string, at: Date) => ({ listingId, visitor, day: taipeiDay(at) });
    await recordItemViews(db, [
      view(ids[0], "v1", today),
      view(ids[0], "v2", today),
      view(ids[0], "v1", new Date("2026-12-15T04:00:00Z")),
      view(ids[1], "v1", new Date("2026-10-01T04:00:00Z")),
      view(ids[2], "v1", today), // 待審：不記
      view(999999, "v1", today), // 不存在：不記
    ]);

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
  it("越多人看分數越高，但越後面加得越少，上限 80", () => {
    const zero = popularityScore(base);
    const boost = (views: number) => popularityScore({ ...base, recentViews: views }) - zero;
    expect([0, 6, 30, 126, 5000].map(boost)).toEqual([0, 24, 48, 72, 80]);
    // 少數幾次點擊推不到頂（原本 20 次就 +80）
    expect(boost(20)).toBeLessThan(45);
    // 不會因為多看一次就少分；負數（不該出現）當 0
    for (let views = 0; views < 400; views++) expect(boost(views + 1)).toBeGreaterThanOrEqual(boost(views));
    expect(boost(-5)).toBe(0);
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
  it("沒聲明過年齡時，性感系與 18+ 的收藏先不顯示（收藏後才被改分級的商品）", () => {
    const items = [
      { id: 1, contentRating: "general" },
      { id: 2, contentRating: "suggestive" },
      { id: 3, contentRating: "adult" },
    ];
    expect(splitByAge(items, false)).toEqual({ shown: [items[0]], held: 2 });
    expect(splitByAge(items, true)).toEqual({ shown: items, held: 0 });
    expect(splitByAge([], false)).toEqual({ shown: [], held: 0 });
  });
});

describe("年齡聲明的 cookie", () => {
  it("只有性感系與 18+ 需要聲明", () => {
    expect(needsAgeConfirmation("general")).toBe(false);
    expect(needsAgeConfirmation("suggestive")).toBe(true);
    expect(needsAgeConfirmation("adult")).toBe(true);
  });

  it("寫進去的字串讀得回來；別的 cookie、別的值、相似的名稱都不算", () => {
    const written = ageCookieString(true);
    expect(written).toContain("Secure");
    expect(written).toContain("SameSite=Lax");
    expect(written).toContain("Path=/");
    expect(ageCookieString(false)).not.toContain("Secure");
    expect(hasAgeCookie(written.split(";")[0])).toBe(true);
    expect(hasAgeCookie("a=1; gk_age=1; b=2")).toBe(true);
    for (const other of ["", null, undefined, "gk_age=0", "gk_age=yes", "xgk_age=1", "gk_age=11", "gk_age_old=1"]) {
      expect(hasAgeCookie(other), String(other)).toBe(false);
    }
  });
});
