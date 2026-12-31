import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import {
  getBackfillGivenUpUrls, purgeOldItemViews, upsertListing, type Listing,
} from "../lib/db/client";
import { backfillShop, type CatalogSource } from "../lib/backfill";
import { withEnrichLock } from "../lib/pipeline-lock";
import { rescrapeShop, selectRescrapeBatch } from "../lib/price-reparse";
import { HttpError } from "../lib/scrapers/fetch";
import { shopProblems } from "../lib/scrapers/report";
import { ShopSession } from "../lib/scrapers/session";
import { NoProductDataError, type ScrapedProduct } from "../lib/scrapers/types";

const SHOP = "https://shop.test";
const url = (i: number | string) => `${SHOP}/products/${i}`;
const OLD = "2026-10-01T00:00:00.000Z";

function listing(i: number | string, o: Partial<Listing> = {}): Listing {
  return {
    distributor: "toyer", name: `【預購】商品 ${i}`, price: 5000, fullPrice: 5000, depositPrice: null, currency: "TWD",
    stockStatus: "preorder", sourceUrl: url(i), imageUrl: "https://e.com/a.jpg", scrapedAt: OLD, series: null,
    contentRating: "general", ratingSource: "auto", description: null, isFeatured: false, variants: null, reviewStatus: "approved", ...o,
  };
}

// 頁面內容直接用 JSON 代替；「empty」＝讀得到但沒有商品資料，「bad」＝解析器出錯
const parse = (html: string): ScrapedProduct => {
  if (html === "empty") throw new NoProductDataError("Could not find Product JSON-LD on page");
  if (html === "bad") throw new Error("gtmProducts JSON contains no usable prices");
  return { name: "【預購】商品", price: 5000, stockStatus: "preorder", imageUrl: null, description: null, variants: null, ...JSON.parse(html) };
};

function sessionFor(pages: (u: string) => string | Error, finalUrl?: (u: string) => string) {
  const requested: string[] = [];
  const session = new ShopSession("toyer", {
    throttleMs: 0, sleep: async () => {}, log: () => {},
    fetchPage: async (u) => {
      if (u.endsWith("/robots.txt")) return { html: "", finalUrl: u };
      requested.push(u);
      const r = pages(u);
      if (r instanceof Error) throw r;
      return { html: r, finalUrl: finalUrl?.(u) ?? u };
    },
  });
  return { session, requested };
}

let db: Db;
beforeEach(async () => {
  db = await freshDb();
});
const rowOf = async (i: number | string) =>
  (await db.execute({ sql: "SELECT * FROM listings WHERE source_url = ?", args: [url(i)] })).rows[0];
// 讓所有商品都「夠久沒看」，下一輪才會再排到
const nextRound = () => db.execute({ sql: "UPDATE listings SET scraped_at = ?, last_checked_at = ?", args: [OLD, OLD] });

describe("selectRescrapeBatch 的順序", () => {
  const NOW = new Date("2026-12-30T00:00:00.000Z");
  const pick = async (n: number) => (await selectRescrapeBatch(db, "toyer", n, NOW)).map((t) => t.sourceUrl.split("/").pop());

  it("買得到的優先；已售完 30 天才看一次、最多占兩成；剛看過的不重複看", async () => {
    for (let i = 1; i <= 6; i++) await upsertListing(db, listing(`buy${i}`, { scrapedAt: `2026-12-0${i}T00:00:00.000Z` }));
    await upsertListing(db, listing("sold-old", { stockStatus: "sold_out", scrapedAt: OLD }));
    await upsertListing(db, listing("sold-old2", { stockStatus: "sold_out", scrapedAt: OLD }));
    await upsertListing(db, listing("sold-recent", { stockStatus: "sold_out", scrapedAt: "2026-12-10T00:00:00.000Z" }));
    await upsertListing(db, listing("just-now", { scrapedAt: "2026-12-29T20:00:00.000Z" }));
    expect(await pick(5)).toEqual(["buy1", "buy2", "buy3", "buy4", "sold-old"]);
    // 買得到的不夠多時，剩下的名額才給已售完
    expect(await pick(100)).toEqual(["buy1", "buy2", "buy3", "buy4", "buy5", "buy6", "sold-old", "sold-old2"]);
  });

  it("失敗過的排到隊尾，不會每晚卡在最前面", async () => {
    await upsertListing(db, listing("broken", { scrapedAt: OLD }));
    await upsertListing(db, listing("fine", { scrapedAt: "2026-12-01T00:00:00.000Z" }));
    await db.execute({ sql: "UPDATE listings SET last_checked_at = '2026-12-28T00:00:00.000Z' WHERE source_url = ?", args: [url("broken")] });
    expect(await pick(1)).toEqual(["fine"]);
  });
});

describe("rescrapeShop", () => {
  it("一併更新品名、圖片、描述、作品、分級與庫存", async () => {
    await upsertListing(db, listing(1));
    const { session } = sessionFor(() =>
      JSON.stringify({ name: "【已結單】海賊王 娜美 R18", imageUrl: "https://e.com/new.jpg", description: "新描述", price: 6000 }));
    expect(await rescrapeShop(db, session, parse, 10)).toMatchObject({ ok: 1, failed: 0 });
    expect(await rowOf(1)).toMatchObject({
      name: "【已結單】海賊王 娜美 R18", image_url: "https://e.com/new.jpg", description: "新描述", series: "海賊王",
      content_rating: "adult", stock_status: "sold_out", price: 6000, review_status: "approved",
    });
  });

  it("沒抓到圖就留著原本的；人工分級不動；改名成補款賣場就隱藏", async () => {
    await upsertListing(db, listing(1, { ratingSource: "manual", contentRating: "suggestive" }));
    const { session } = sessionFor(() => JSON.stringify({ name: "【補款】商品 R18" }));
    await rescrapeShop(db, session, parse, 10);
    expect(await rowOf(1)).toMatchObject({ image_url: "https://e.com/a.jpg", content_rating: "suggestive", review_status: "hidden" });
  });

  it("連續失敗 3 次標售完，成功一次就歸零；失敗不更新「最後更新」時間", async () => {
    await upsertListing(db, listing(1));
    for (let round = 1; round <= 2; round++) {
      await rescrapeShop(db, sessionFor(() => "bad").session, parse, 10);
      expect(await rowOf(1)).toMatchObject({ fail_count: round, stock_status: "preorder", scraped_at: OLD });
      await nextRound();
    }
    await rescrapeShop(db, sessionFor(() => "{}").session, parse, 10);
    expect(await rowOf(1)).toMatchObject({ fail_count: 0, stock_status: "preorder" });
    for (let round = 1; round <= 3; round++) {
      await nextRound();
      await rescrapeShop(db, sessionFor(() => "bad").session, parse, 10);
    }
    expect(await rowOf(1)).toMatchObject({ fail_count: 3, stock_status: "sold_out" });
  });

  it.each<[string, () => string | Error, (() => string) | undefined]>([
    ["404", () => new HttpError(url(1), 404), undefined],
    ["轉址到首頁", () => "{}", () => `${SHOP}/`],
    ["頁面沒有商品資料", () => "empty", undefined],
  ])("%s → 視同下架，標售完", async (_, page, finalUrl) => {
    await upsertListing(db, listing(1));
    const stats = await rescrapeShop(db, sessionFor(page, finalUrl).session, parse, 10);
    expect(stats).toMatchObject({ gone: 1, failed: 0 });
    expect((await rowOf(1)).stock_status).toBe("sold_out");
  });

  it("整家都沒有商品資料＝店家改版：亮紅燈，但不能把整家商品標成售完", async () => {
    for (let i = 1; i <= 10; i++) await upsertListing(db, listing(i));
    const stats = await rescrapeShop(db, sessionFor((u) => (/[1-4]$/.test(u) ? "empty" : "{}")).session, parse, 100);
    expect(shopProblems(stats)).toEqual(["失敗率 40%"]);
    expect(await rowOf(1)).toMatchObject({ stock_status: "preorder", fail_count: 0 });
    // 仍然排到隊尾
    expect((await rowOf(1)).last_checked_at).not.toBeNull();
  });

  it("被擋就停手，不算到商品頭上", async () => {
    for (let i = 1; i <= 10; i++) await upsertListing(db, listing(i));
    const { session, requested } = sessionFor((u) => new HttpError(u, 403));
    const stats = await rescrapeShop(db, session, parse, 100);
    expect(requested).toHaveLength(4);
    expect(shopProblems(stats).join()).toContain("停手");
    expect((await rowOf(1)).fail_count).toBe(0);
  });

  it("資料庫寫入錯誤跟抓取失敗分開算，連續寫不進去就停手", async () => {
    for (let i = 1; i <= 10; i++) await upsertListing(db, listing(i));
    const real = db;
    const broken: Db = {
      ...real,
      execute: (stmt) => (/UPDATE/.test(typeof stmt === "string" ? stmt : stmt.sql) ? Promise.reject(new Error("disk full")) : real.execute(stmt)),
    };
    const { session, requested } = sessionFor(() => "{}");
    const stats = await rescrapeShop(broken, session, parse, 100);
    expect(stats).toMatchObject({ failed: 0, dbErrors: 5 });
    expect(requested).toHaveLength(5);
    expect(shopProblems(stats)).toEqual(["資料庫寫入錯誤 5 次"]);
  });
});

describe("backfillShop", () => {
  const source = (urls: string[]): CatalogSource => ({ id: "toyer", allUrls: async () => urls, parse });

  it("換個寫法的網址不算新商品；抓到的寫成統一寫法", async () => {
    const { session, requested } = sessionFor(() => "{}");
    const r = await backfillShop(db, session, source([url("%E4%B8%AD"), url("a"), `${SHOP}/collections/x/products/a`]), new Set([url("中")]), 10);
    expect(requested).toEqual([url("a")]);
    expect(r).toMatchObject({ missing: 1, stats: { found: 2, ok: 1 } });
    expect((await rowOf("a")).review_status).toBe("pending");
  });

  it("列表抓取失敗：missing 是 null、有問題要回報，不能當成收完了", async () => {
    const failing: CatalogSource = { ...source([]), allUrls: async (get) => [await get(`${SHOP}/sitemap.xml`)] };
    const r = await backfillShop(db, sessionFor((u) => new HttpError(u, 500)).session, failing, new Set(), 10);
    expect(r.missing).toBeNull();
    expect(shopProblems(r.stats)[0]).toContain("列表抓取失敗");
    const empty = await backfillShop(db, sessionFor(() => "{}").session, source([]), new Set(), 10);
    expect(shopProblems(empty.stats)[0]).toContain("列表 0 筆");
  });

  it("同一個網址失敗 3 次後放棄；被擋不算", async () => {
    for (let i = 1; i <= 3; i++) {
      expect((await getBackfillGivenUpUrls(db)).size).toBe(0);
      await backfillShop(db, sessionFor(() => "bad").session, source([url("x")]), new Set(), 10);
    }
    expect(await getBackfillGivenUpUrls(db)).toEqual(new Set([url("x")]));
    const blockedUrls = [1, 2, 3, 4, 5].map(url);
    for (let i = 0; i < 3; i++) await backfillShop(db, sessionFor((u) => new HttpError(u, 403)).session, source(blockedUrls), new Set(), 10);
    expect((await getBackfillGivenUpUrls(db)).size).toBe(1);
  });
});

describe("purgeOldItemViews", () => {
  it("只刪 60 天前的瀏覽數", async () => {
    await db.execute("INSERT INTO item_views (listing_id, day, views) VALUES (1, '2026-10-30', 5), (1, '2026-10-31', 5), (1, '2026-12-30', 5)");
    expect(await purgeOldItemViews(db, new Date("2026-12-30T04:00:00Z"))).toBe(1);
    const { rows } = await db.execute("SELECT day FROM item_views ORDER BY day");
    expect(rows.map((r) => r.day)).toEqual(["2026-10-31", "2026-12-30"]);
  });
});

describe("withEnrichLock", () => {
  // 假的 PostgreSQL：只記錄語句
  function fakeDb(commit: () => void = () => {}) {
    const log: string[] = [];
    const execute = async (stmt: unknown) => {
      log.push(String(stmt));
      return { rows: [{ v: "PostgreSQL 17.2 on x86_64" }], rowsAffected: 0 };
    };
    const tx = { execute, batch: async () => [] };
    const fake = { ...tx, executeMultiple: async () => {}, close: async () => {}, transaction: async (fn: (t: typeof tx) => Promise<unknown>) => { const r = await fn(tx); commit(); return r; } };
    return { fake: fake as unknown as Db, log };
  }
  afterEach(() => void vi.restoreAllMocks());

  it("先拿到鎖才開始工作；PGlite 直接執行", async () => {
    const { fake, log } = fakeDb();
    expect(await withEnrichLock(fake, async () => (log.push("work"), 7))).toBe(7);
    expect(log.at(-2)).toContain("pg_advisory_xact_lock");
    expect(log.at(-1)).toBe("work");
    expect(await withEnrichLock(db, async () => 8)).toBe(8);
  });

  it("工作失敗照樣丟出；工作完成後占鎖連線才斷，不算失敗", async () => {
    await expect(withEnrichLock(fakeDb().fake, async () => { throw new Error("配對失敗"); })).rejects.toThrow("配對失敗");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const lost = fakeDb(() => { throw new Error("connection closed"); });
    expect(await withEnrichLock(lost.fake, async () => 9)).toBe(9);
  });
});
