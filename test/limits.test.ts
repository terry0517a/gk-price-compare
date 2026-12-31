import { describe, it, expect, beforeEach } from "vitest";
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import { upsertListing, getRecentViews, listFeedback, type Listing } from "../lib/db/client";
import {
  bumpRateLimit,
  purgeExpiredCounters,
  recordItemViews,
  submitFeedback,
  visitorKey,
  FEEDBACK_PER_VISITOR,
  FEEDBACK_PER_HOUR,
} from "../lib/db/limits";

const make = (o: Partial<Listing>): Listing => ({
  distributor: "toystation", name: "某工作室 魯夫 海賊王", price: 5000, fullPrice: 5000, depositPrice: null,
  currency: "TWD", stockStatus: "preorder", sourceUrl: `https://e.com/${Math.random()}`,
  imageUrl: "https://e.com/a.jpg", scrapedAt: "2026-12-01T00:00:00.000Z", series: null,
  contentRating: "general", ratingSource: "auto", description: null, isFeatured: false,
  variants: null, reviewStatus: "approved", ...o,
});

describe("visitorKey", () => {
  it("同一天同一個來源得到同一把鑰匙；換一天或換來源就不同", () => {
    const a = visitorKey("203.0.113.7", "2026-12-30");
    expect(visitorKey("203.0.113.7", "2026-12-30")).toBe(a);
    expect(visitorKey("203.0.113.7", "2026-12-31")).not.toBe(a);
    expect(visitorKey("203.0.113.8", "2026-12-30")).not.toBe(a);
  });

  it("鑰匙裡看不出原本的 IP", () => {
    const key = visitorKey("203.0.113.7", "2026-12-30");
    expect(key).not.toContain("203");
    expect(key).toMatch(/^[A-Za-z0-9_-]{16,}$/);
  });
});

describe("bumpRateLimit", () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
  });

  it("同一個桶、同一把鑰匙、同一個時段累加；其他的各算各的", async () => {
    expect(await bumpRateLimit(db, "t", "a", "2026-12-30T10:00:00.000Z")).toBe(1);
    expect(await bumpRateLimit(db, "t", "a", "2026-12-30T10:00:00.000Z")).toBe(2);
    expect(await bumpRateLimit(db, "t", "b", "2026-12-30T10:00:00.000Z")).toBe(1);
    expect(await bumpRateLimit(db, "u", "a", "2026-12-30T10:00:00.000Z")).toBe(1);
    expect(await bumpRateLimit(db, "t", "a", "2026-12-30T10:10:00.000Z")).toBe(1);
  });

  it("同時進來的請求不會漏算", async () => {
    const counts = await Promise.all(
      Array.from({ length: 12 }, () => bumpRateLimit(db, "t", "a", "2026-12-30T10:00:00.000Z")),
    );
    expect([...counts].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
});

describe("recordItemViews", () => {
  let db: Db;
  let ids: number[];
  beforeEach(async () => {
    db = await freshDb();
    await upsertListing(db, make({ name: "公開 A" }));
    await upsertListing(db, make({ name: "公開 B" }));
    await upsertListing(db, make({ name: "待審 C", reviewStatus: "pending" }));
    ids = (await db.execute("SELECT id FROM listings ORDER BY id")).rows.map((r) => Number(r.id));
  });

  const hit = (listingId: number, visitor: string, day = "2026-12-20") => ({ listingId, visitor, day });
  const views = async () =>
    (await db.execute("SELECT listing_id, day, views FROM item_views ORDER BY listing_id, day")).rows.map(
      (r) => [Number(r.listing_id), r.day, Number(r.views)],
    );

  it("同一位訪客同一天看同一件商品只算一次", async () => {
    expect(await recordItemViews(db, [hit(ids[0], "v1")])).toBe(1);
    expect(await recordItemViews(db, [hit(ids[0], "v1")])).toBe(0);
    expect(await recordItemViews(db, [hit(ids[0], "v1"), hit(ids[0], "v1")])).toBe(0);
    expect(await views()).toEqual([[ids[0], "2026-12-20", 1]]);
  });

  it("不同訪客、不同商品、不同日期各自計數，一批裡重複的只算一次", async () => {
    const counted = await recordItemViews(db, [
      hit(ids[0], "v1"),
      hit(ids[0], "v2"),
      hit(ids[0], "v2"),
      hit(ids[1], "v1"),
      hit(ids[0], "v1", "2026-12-21"),
    ]);
    expect(counted).toBe(4);
    expect(await views()).toEqual([
      [ids[0], "2026-12-20", 2],
      [ids[0], "2026-12-21", 1],
      [ids[1], "2026-12-20", 1],
    ]);
    const recent = await getRecentViews(db, 30, new Date("2026-12-21T04:00:00Z"));
    expect(recent.get(ids[0])).toBe(3);
  });

  it("待審或不存在的商品不計數，也不留下任何紀錄", async () => {
    expect(await recordItemViews(db, [hit(ids[2], "v1"), hit(999999, "v1")])).toBe(0);
    expect(await views()).toEqual([]);
    expect((await db.execute("SELECT COUNT(*) AS n FROM view_hits")).rows[0].n).toBe(0);
  });

  it("空的清單什麼都不做", async () => {
    expect(await recordItemViews(db, [])).toBe(0);
  });
});

describe("submitFeedback", () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
  });
  const now = new Date("2026-12-20T10:00:00Z");
  const send = (message: string, visitor = "v1", at = now) =>
    submitFeedback(db, { message, contact: null, category: "issue", visitor }, at);

  it("同一段內容一天內只存一次", async () => {
    expect(await send("價格錯了")).toBe("saved");
    expect(await send("價格錯了")).toBe("duplicate");
    expect(await send("價格錯了", "v2")).toBe("duplicate");
    expect(await listFeedback(db)).toHaveLength(1);
  });

  it("同一位訪客短時間內送太多則就請他稍後再試，但不影響其他訪客", async () => {
    for (let i = 0; i < FEEDBACK_PER_VISITOR; i++) {
      expect(await send(`第 ${i} 則`)).toBe("saved");
    }
    expect(await send("再一則")).toBe("throttled");
    expect(await send("別人的回報", "v2")).toBe("saved");
    // 被擋下的那則之後可以重送（不能因為被擋過就被當成「重複」而默默丟掉）
    const later = new Date(now.getTime() + 11 * 60 * 1000);
    expect(await send("再一則", "v1", later)).toBe("saved");
    expect(await listFeedback(db)).toHaveLength(FEEDBACK_PER_VISITOR + 2);
  });

  it("全站每小時有總量上限：就算換很多來源灌水，信箱與資料庫也不會被塞爆", async () => {
    for (let i = 0; i < FEEDBACK_PER_HOUR; i++) {
      expect(await send(`灌水 ${i}`, `bot-${i}`)).toBe("saved");
    }
    expect(await send("第一個被擋的", "bot-x")).toBe("throttled");
    const nextHour = new Date(now.getTime() + 61 * 60 * 1000);
    expect(await send("下一個小時", "bot-y", nextHour)).toBe("saved");
  });

  it("同時送出的多則也不會超過上限", async () => {
    const results = await Promise.all(
      Array.from({ length: FEEDBACK_PER_VISITOR + 5 }, (_, i) => send(`同時 ${i}`)),
    );
    expect(results.filter((r) => r === "saved")).toHaveLength(FEEDBACK_PER_VISITOR);
    expect(await listFeedback(db)).toHaveLength(FEEDBACK_PER_VISITOR);
  });
});

describe("purgeExpiredCounters", () => {
  it("刪掉兩天前的限流與瀏覽去重紀錄，保留近期的", async () => {
    const db = await freshDb();
    await upsertListing(db, make({ name: "公開 A" }));
    const id = Number((await db.execute("SELECT id FROM listings")).rows[0].id);
    await bumpRateLimit(db, "t", "old", "2026-12-17T10:00:00.000Z");
    await bumpRateLimit(db, "t", "new", "2026-12-20T09:00:00.000Z");
    await recordItemViews(db, [
      { listingId: id, visitor: "v1", day: "2026-12-17" },
      { listingId: id, visitor: "v1", day: "2026-12-20" },
    ]);
    const removed = await purgeExpiredCounters(db, new Date("2026-12-20T10:00:00Z"));
    expect(removed).toBe(2);
    expect((await db.execute("SELECT key FROM rate_limits")).rows.map((r) => r.key)).toEqual(["new"]);
    expect((await db.execute("SELECT day FROM view_hits")).rows.map((r) => r.day)).toEqual(["2026-12-20"]);
    // 瀏覽次數本身不受影響
    expect((await db.execute("SELECT SUM(views) AS n FROM item_views")).rows[0].n).toBe(2);
  });
});
