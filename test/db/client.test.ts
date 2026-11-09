import { describe, it, expect, beforeEach } from "vitest";
import { createClient, type Client } from "@libsql/client";
import os from "node:os";
import path from "node:path";
import {
  createDb,
  upsertListing,
  getAllListings,
  getListingById,
  getMatchesForListing,
  updateListingEnrichment,
  setManualRating,
  setFeatured,
  insertFeedback,
  listFeedback,
  getComparablePairs,
  getListingsSummary,
  getVisibleListings,
  getPendingForReview,
  applyReviewBatch,
  recordPriceSnapshots,
  getPriceHistory,
  setReviewStatus,
  upsertBackfillProgress,
  listBackfillProgress,
  getListingCounts,
  replaceAllMatches,
  retryOnStaleSocket,
  ensureSchema,
  queryListingsPage,
  getListingFacets,
  getHomeSections,
  type Listing,
  type ListingsQuery,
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
    contentRating: "general" as const,
    ratingSource: "auto" as const,
    description: null,
    isFeatured: false,
    variants: null,
    reviewStatus: "approved" as const,
    ...overrides,
  };
}

describe("db client", () => {
  let db: Client;

  beforeEach(async () => {
    db = await createDb(":memory:");
  });

  it("round-trips series and contentRating through upsert and getAllListings", async () => {
    await upsertListing(db, makeListing({ series: "海賊王", contentRating: "adult" }));
    const [row] = await getAllListings(db);
    expect(row.series).toBe("海賊王");
    expect(row.contentRating).toBe("adult");
  });

  it("round-trips description", async () => {
    await upsertListing(db, makeListing({ description: "比例：1/10\n材質：PU+樹脂" }));
    const [row] = await getAllListings(db);
    expect(row.description).toBe("比例：1/10\n材質：PU+樹脂");
  });

  it("round-trips the variant list", async () => {
    const variants = [
      { label: "預購訂金", price: 4180 },
      { label: "預購總價", price: 8360 },
    ];
    await upsertListing(db, makeListing({ variants }));
    const [row] = await getAllListings(db);
    expect(row.variants).toEqual(variants);
  });

  it("getListingById returns the listing or null", async () => {
    await upsertListing(db, makeListing());
    const [row] = await getAllListings(db);
    expect((await getListingById(db, row.id))?.name).toBe("測試商品");
    expect(await getListingById(db, 99999)).toBeNull();
  });

  it("updateListingEnrichment writes series and content_rating", async () => {
    await upsertListing(db, makeListing());
    const [row] = await getAllListings(db);
    await updateListingEnrichment(db, row.id, "寶可夢", "suggestive");
    const updated = await getListingById(db, row.id);
    expect(updated?.series).toBe("寶可夢");
    expect(updated?.contentRating).toBe("suggestive");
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

  it("replaceAllMatches writes more pairs than one request can carry", async () => {
    // 全目錄 7.8 萬件配出 21.5 萬組：舊寫法把 2000 多條 INSERT 塞進同一個 batch，
    // Turso 直接斷線（UND_ERR_SOCKET）。160 件兩兩配對＝25,440 組，跨多個請求。
    for (let i = 0; i < 160; i++) {
      await upsertListing(db, makeListing({ name: `商品${i}`, sourceUrl: `https://example.com/p${i}` }));
    }
    const ids = (await getAllListings(db)).map((l) => l.id);
    const pairs = ids.flatMap((a) =>
      ids.filter((b) => b !== a).map((b) => ({ listingId: a, matchedListingId: b, score: 0.5 })),
    );
    await replaceAllMatches(db, pairs);
    const count = await db.execute("SELECT COUNT(*) AS n FROM listing_matches");
    expect(Number(count.rows[0].n)).toBe(25_440);

    await replaceAllMatches(db, pairs.slice(0, 10));
    const after = await db.execute("SELECT COUNT(*) AS n FROM listing_matches");
    expect(Number(after.rows[0].n)).toBe(10);
  });

  it("replaceAllMatches only writes pairs that were added, removed or re-scored", async () => {
    // 2026-11-08 Turso 免費額度用完：每次「全刪再全寫」22 萬組＝每天約 88 萬列寫入
    for (let i = 0; i < 4; i++) {
      await upsertListing(db, makeListing({ name: `配對${i}`, sourceUrl: `https://example.com/d${i}` }));
    }
    const [a, b, c, d] = (await getAllListings(db)).map((l) => l.id).sort((x, y) => x - y);
    const first = [
      { listingId: a, matchedListingId: b, score: 0.8 },
      { listingId: b, matchedListingId: a, score: 0.8 },
      { listingId: c, matchedListingId: d, score: 0.6 },
    ];
    expect(await replaceAllMatches(db, first)).toEqual({ written: 3, deleted: 0 });
    expect(await replaceAllMatches(db, first)).toEqual({ written: 0, deleted: 0 });

    const second = [
      { listingId: a, matchedListingId: b, score: 0.9 },
      { listingId: b, matchedListingId: a, score: 0.8 },
      { listingId: d, matchedListingId: c, score: 0.6 },
    ];
    expect(await replaceAllMatches(db, second)).toEqual({ written: 2, deleted: 1 });
    const rows = await db.execute(
      "SELECT listing_id, matched_listing_id, score FROM listing_matches ORDER BY listing_id, matched_listing_id",
    );
    expect(rows.rows.map((r) => [Number(r.listing_id), Number(r.matched_listing_id), Number(r.score)])).toEqual(
      [[a, b, 0.9], [b, a, 0.8], [d, c, 0.6]].sort((x, y) => x[0] - y[0] || x[1] - y[1]),
    );
  });

  it("replaceAllMatches ignores floating-point noise in scores", async () => {
    // 正式庫實測：同一組配對重算後分數只差 1e-16，不該算成變動（一次就多寫 1.3 萬列）
    await upsertListing(db, makeListing({ name: "甲", sourceUrl: "https://example.com/f1" }));
    await upsertListing(db, makeListing({ name: "乙", sourceUrl: "https://example.com/f2" }));
    const [a, b] = (await getAllListings(db)).map((l) => l.id);
    await replaceAllMatches(db, [{ listingId: a, matchedListingId: b, score: 0.1 + 0.2 }]);
    expect(await replaceAllMatches(db, [{ listingId: a, matchedListingId: b, score: 0.3 }])).toEqual({
      written: 0,
      deleted: 0,
    });
  });

  it("setManualRating marks the row manual and re-upserts keep the manual rating", async () => {
    const base = makeListing({ name: "看起來無害的名字", sourceUrl: "https://example.com/m" });
    await upsertListing(db, base);
    const [row] = await getAllListings(db);

    await setManualRating(db, row.id, "suggestive");
    expect((await getListingById(db, row.id))?.contentRating).toBe("suggestive");
    expect((await getListingById(db, row.id))?.ratingSource).toBe("manual");

    // 之後爬蟲重抓（auto 分級 general）不得蓋掉人工分級
    await upsertListing(db, { ...base, price: 1200 });
    const after = await getListingById(db, row.id);
    expect(after?.price).toBe(1200);
    expect(after?.contentRating).toBe("suggestive");
    expect(after?.ratingSource).toBe("manual");
  });

  it("setFeatured marks an item and re-upserts keep the flag", async () => {
    const base = makeListing({ sourceUrl: "https://example.com/f" });
    await upsertListing(db, base);
    const [row] = await getAllListings(db);

    await setFeatured(db, row.id, true);
    expect((await getListingById(db, row.id))?.isFeatured).toBe(true);

    // 爬蟲重抓不得清掉精選標記
    await upsertListing(db, { ...base, price: 999 });
    const after = await getListingById(db, row.id);
    expect(after?.price).toBe(999);
    expect(after?.isFeatured).toBe(true);
  });

  it("records price snapshots only on first sight or when price/stock changes", async () => {
    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/h", price: 1000 }));
    const [row] = await getAllListings(db);

    await recordPriceSnapshots(db);
    await recordPriceSnapshots(db); // 無變動：不該多寫
    expect(await getPriceHistory(db, row.id)).toHaveLength(1);

    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/h", price: 1200 }));
    await recordPriceSnapshots(db);
    const history = await getPriceHistory(db, row.id);
    expect(history).toHaveLength(2);
    expect(history.map((h) => h.price)).toEqual([1000, 1200]);
  });

  it("new general listings start pending; suggestive/adult auto-approve; re-upsert preserves approval", async () => {
    // 新商品（關鍵字判一般）→ 待審
    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/q1", reviewStatus: "pending" }));
    // 新商品（性感系，反正不進首頁）→ 自動放行
    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/q2", contentRating: "suggestive", reviewStatus: "approved" }));
    const rows = (await getAllListings(db)).sort((a, b) => a.id - b.id);
    expect(rows[0].reviewStatus).toBe("pending");
    expect(rows[1].reviewStatus).toBe("approved");

    // 放行後，之後的重抓不得退回待審
    await setReviewStatus(db, rows[0].id, "approved");
    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/q1", price: 999, reviewStatus: "pending" }));
    expect((await getAllListings(db)).find((l) => l.id === rows[0].id)?.reviewStatus).toBe("approved");
  });

  it("setManualRating also approves (a human looked at it)", async () => {
    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/q3", reviewStatus: "pending" }));
    const [row] = (await getAllListings(db)).filter((l) => l.sourceUrl.endsWith("/q3"));
    await setManualRating(db, row.id, "suggestive");
    expect((await getListingById(db, row.id))?.reviewStatus).toBe("approved");
  });

  it("getComparablePairs returns each cross-distributor pair once with both listings", async () => {
    await upsertListing(db, makeListing({ name: "A 商品", price: 1000 }));
    await upsertListing(db, makeListing({ distributor: "toyer", name: "B 商品", price: 800 }));
    const [a, b] = (await getAllListings(db)).sort((x, y) => x.id - y.id);
    await replaceAllMatches(db, [
      { listingId: a.id, matchedListingId: b.id, score: 0.8 },
      { listingId: b.id, matchedListingId: a.id, score: 0.8 },
    ]);

    const pairs = await getComparablePairs(db);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].a.id).toBe(a.id);
    expect(pairs[0].b.id).toBe(b.id);
    expect(pairs[0].a.name).toBe("A 商品");
    expect(pairs[0].b.price).toBe(800);
  });

  it("tracks backfill progress per distributor (upsert semantics)", async () => {
    await upsertBackfillProgress(db, "toystation", 7210);
    await upsertBackfillProgress(db, "toyer", 26000);
    await upsertBackfillProgress(db, "toystation", 7300); // 更新同店
    const rows = await listBackfillProgress(db);
    expect(rows).toHaveLength(2);
    const ts = rows.find((r) => r.distributor === "toystation");
    expect(ts?.siteTotal).toBe(7300);
    expect(ts?.updatedAt).toBeTruthy();
  });

  it("getListingsSummary returns list-view fields without the heavy description", async () => {
    await upsertListing(
      db,
      makeListing({
        name: "摘要測試",
        description: "很長的商品介紹".repeat(50),
        variants: [{ label: "標準版", price: 1000 }],
      }),
    );
    const [row] = await getListingsSummary(db);
    expect(row.name).toBe("摘要測試");
    expect(row.variants).toEqual([{ label: "標準版", price: 1000 }]);
    expect("description" in row).toBe(false);
  });

  it("getVisibleListings filters by rating and review status in SQL", async () => {
    await upsertListing(db, makeListing({ name: "上架一般品", sourceUrl: "https://e.com/1" }));
    await upsertListing(
      db,
      makeListing({ name: "待審品", sourceUrl: "https://e.com/2", reviewStatus: "pending" }),
    );
    await upsertListing(
      db,
      makeListing({ name: "成人品", sourceUrl: "https://e.com/3", contentRating: "adult" }),
    );

    const general = await getVisibleListings(db, "general");
    expect(general.map((l) => l.name)).toEqual(["上架一般品"]);
    const adult = await getVisibleListings(db, "adult");
    expect(adult.map((l) => l.name)).toEqual(["成人品"]);
  });

  it("getListingCounts aggregates per distributor in SQL (admin pages must not load every row)", async () => {
    await upsertListing(db, makeListing({ sourceUrl: "https://e.com/a1" }));
    await upsertListing(db, makeListing({ sourceUrl: "https://e.com/a2", reviewStatus: "pending" }));
    await upsertListing(db, makeListing({ sourceUrl: "https://e.com/a3", contentRating: "adult" }));
    await upsertListing(
      db,
      makeListing({ distributor: "toyer", sourceUrl: "https://e.com/b1", reviewStatus: "pending" }),
    );

    const counts = await getListingCounts(db);
    expect(counts.get("kytoyscollection")).toEqual({ total: 3, pending: 1, home: 1, zones: 1 });
    expect(counts.get("toyer")).toEqual({ total: 1, pending: 1, home: 0, zones: 0 });
  });

  it("getPendingForReview returns only reviewable pending rows in the lightest shape", async () => {
    const img = "https://img.example.com/a.jpg";
    await upsertListing(db, makeListing({ name: "已上架", sourceUrl: "https://e.com/a", imageUrl: img }));
    await upsertListing(
      db,
      makeListing({ name: "待審A", sourceUrl: "https://e.com/b", reviewStatus: "pending", imageUrl: img }),
    );
    await upsertListing(
      db,
      makeListing({ name: "待審B", sourceUrl: "https://e.com/c", reviewStatus: "pending", imageUrl: img }),
    );
    // 無圖商品無法看圖判斷，不該進佇列
    await upsertListing(
      db,
      makeListing({ name: "無圖待審", sourceUrl: "https://e.com/d", reviewStatus: "pending" }),
    );
    const rows = await getPendingForReview(db);
    expect(rows.map((r) => r.name).sort()).toEqual(["待審A", "待審B"]);
    expect("description" in rows[0]).toBe(false);
  });

  it("applyReviewBatch updates many rows in one statement", async () => {
    const img2 = "https://img.example.com/b.jpg";
    await upsertListing(db, makeListing({ sourceUrl: "https://e.com/x", reviewStatus: "pending", imageUrl: img2 }));
    await upsertListing(db, makeListing({ sourceUrl: "https://e.com/y", reviewStatus: "pending", imageUrl: img2 }));
    const ids = (await getPendingForReview(db)).map((r) => r.id);

    await applyReviewBatch(db, ids, "approve");
    expect(await getPendingForReview(db)).toHaveLength(0);

    await applyReviewBatch(db, ids, "adult");
    const all = await getAllListings(db);
    for (const id of ids) {
      const row = all.find((l) => l.id === id)!;
      expect(row.contentRating).toBe("adult");
      expect(row.ratingSource).toBe("manual");
    }
  });

  it("stores and lists feedback newest-first with categories", async () => {
    await insertFeedback(db, "搜尋功能很好用", null, "issue");
    await insertFeedback(db, "想談合作上架", "biz@example.com", "partnership");
    const rows = await listFeedback(db);
    expect(rows).toHaveLength(2);
    expect(rows[0].message).toBe("想談合作上架");
    expect(rows[0].category).toBe("partnership");
    expect(rows[0].contact).toBe("biz@example.com");
    expect(rows[1].category).toBe("issue");
    expect(rows[1].contact).toBeNull();
  });

  it("migrates legacy is_adult=1 rows into content_rating='adult'", async () => {
    // 先用舊版表結構建一個資料庫檔（模擬線上既有的 Turso 資料）
    const file = path.join(os.tmpdir(), `gk-legacy-${Date.now()}-${Math.random()}.db`);
    const legacy = createClient({ url: `file:${file}` });
    await legacy.executeMultiple(`
      CREATE TABLE listings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        distributor TEXT NOT NULL,
        name TEXT NOT NULL,
        price REAL NOT NULL,
        currency TEXT NOT NULL DEFAULT 'TWD',
        stock_status TEXT NOT NULL,
        source_url TEXT NOT NULL,
        image_url TEXT,
        scraped_at TEXT NOT NULL,
        series TEXT,
        is_adult INTEGER NOT NULL DEFAULT 0,
        UNIQUE(distributor, source_url)
      );
      INSERT INTO listings (distributor, name, price, stock_status, source_url, scraped_at, is_adult)
      VALUES ('kytoyscollection', '舊成人商品', 1000, 'in_stock', 'https://example.com/a', '2026-10-08T00:00:00.000Z', 1),
             ('toyer', '舊一般商品', 500, 'preorder', 'https://example.com/b', '2026-10-08T00:00:00.000Z', 0);
    `);
    legacy.close();

    const migrated = await createDb(`file:${file}`);
    const rows = (await getAllListings(migrated)).sort((x, y) => x.id - y.id);
    expect(rows[0].contentRating).toBe("adult");
    expect(rows[1].contentRating).toBe("general");
  });
});

describe("retryOnStaleSocket", () => {
  const stale = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_SOCKET" } });

  it("retries once when the pooled connection was closed during a long computation", async () => {
    let calls = 0;
    const result = await retryOnStaleSocket(async () => {
      calls++;
      if (calls === 1) throw stale();
      return "ok";
    });
    expect(result).toBe("ok");
    expect(calls).toBe(2);
  });

  it.each(["EPIPE", "ECONNRESET"])("also retries when the dead connection surfaces as %s", async (code) => {
    // 2026-11-09 對正式庫實測：配對算完後第一個請求以 write EPIPE 失敗
    let calls = 0;
    const result = await retryOnStaleSocket(async () => {
      calls++;
      if (calls === 1) throw Object.assign(new TypeError("fetch failed"), { cause: { code } });
      return "ok";
    });
    expect(result).toBe("ok");
    expect(calls).toBe(2);
  });

  it("does not retry other errors", async () => {
    let calls = 0;
    await expect(
      retryOnStaleSocket(async () => {
        calls++;
        throw new Error("SQLITE_CONSTRAINT");
      }),
    ).rejects.toThrow("SQLITE_CONSTRAINT");
    expect(calls).toBe(1);
  });
});

describe("queryListingsPage", () => {
  let db: Client;

  beforeEach(async () => {
    db = await createDb(":memory:");
  });

  const baseQuery = (overrides: Partial<ListingsQuery> = {}): ListingsQuery => ({
    contentRating: "general",
    q: "",
    distributor: "",
    stock: "",
    series: "",
    sort: "popular",
    offset: 0,
    limit: 24,
    ...overrides,
  });

  it("only returns approved listings of the requested rating", async () => {
    await upsertListing(db, makeListing({ name: "上架一般" }));
    await upsertListing(db, makeListing({ name: "待審一般", reviewStatus: "pending" }));
    await upsertListing(db, makeListing({ name: "上架性感", contentRating: "suggestive" }));

    const page = await queryListingsPage(db, baseQuery());
    expect(page.total).toBe(1);
    expect(page.items.map((l) => l.name)).toEqual(["上架一般"]);

    const spicy = await queryListingsPage(db, baseQuery({ contentRating: "suggestive" }));
    expect(spicy.items.map((l) => l.name)).toEqual(["上架性感"]);
  });

  it("filters by q, distributor, stock, series together", async () => {
    await upsertListing(db, makeListing({ name: "悟空 雕像", distributor: "toyer", stockStatus: "in_stock", series: "七龍珠" }));
    await upsertListing(db, makeListing({ name: "悟空 雕像 二", distributor: "toyer", stockStatus: "sold_out", series: "七龍珠" }));
    await upsertListing(db, makeListing({ name: "悟空 雕像 三", distributor: "jigk", stockStatus: "in_stock", series: "七龍珠" }));
    await upsertListing(db, makeListing({ name: "魯夫 雕像", distributor: "toyer", stockStatus: "in_stock", series: "海賊王" }));

    const page = await queryListingsPage(
      db,
      baseQuery({ q: "悟空", distributor: "toyer", stock: "in_stock", series: "七龍珠", limit: 1 }),
    );
    expect(page.total).toBe(1);
    expect(page.items.map((l) => l.name)).toEqual(["悟空 雕像"]);

    const byQ = await queryListingsPage(db, baseQuery({ q: "悟空", limit: 1 }));
    expect(byQ.total).toBe(3);
    expect(byQ.items).toHaveLength(1);
  });

  it("escapes LIKE wildcards", async () => {
    await upsertListing(db, makeListing({ name: "1/4 100% 悟空" }));
    await upsertListing(db, makeListing({ name: "1/4 1000 悟空" }));

    const percent = await queryListingsPage(db, baseQuery({ q: "100%" }));
    expect(percent.items.map((l) => l.name)).toEqual(["1/4 100% 悟空"]);

    const underscore = await queryListingsPage(db, baseQuery({ q: "_" }));
    expect(underscore.total).toBe(0);
  });

  it("sorts popular by featured, series rank, price desc", async () => {
    await upsertListing(db, makeListing({ name: "高價冷門", price: 99999, series: null }));
    await upsertListing(db, makeListing({ name: "七龍珠低價", price: 100, series: "七龍珠" }));
    await upsertListing(db, makeListing({ name: "海賊王低價", price: 100, series: "海賊王" }));
    await upsertListing(db, makeListing({ name: "海賊王高價", price: 5000, series: "海賊王" }));
    await upsertListing(db, makeListing({ name: "精選冷門", price: 1, series: null, isFeatured: true }));

    const page = await queryListingsPage(db, baseQuery());
    expect(page.items.map((l) => l.name)).toEqual([
      "精選冷門",
      "海賊王高價",
      "海賊王低價",
      "七龍珠低價",
      "高價冷門",
    ]);

    const newest = await queryListingsPage(db, baseQuery({ sort: "newest" }));
    expect(newest.items).toHaveLength(5);
  });

  it("sorts newest by scrapedAt desc", async () => {
    await upsertListing(db, makeListing({ name: "舊", scrapedAt: "2026-10-01T00:00:00.000Z" }));
    await upsertListing(db, makeListing({ name: "新", scrapedAt: "2026-11-01T00:00:00.000Z" }));
    const page = await queryListingsPage(db, baseQuery({ sort: "newest" }));
    expect(page.items.map((l) => l.name)).toEqual(["新", "舊"]);
  });

  it("paginates without duplicates on ties", async () => {
    for (let i = 0; i < 30; i++) {
      await upsertListing(db, makeListing({ name: `同價 ${i}`, price: 500, series: "海賊王" }));
    }
    const first = await queryListingsPage(db, baseQuery({ offset: 0 }));
    const second = await queryListingsPage(db, baseQuery({ offset: 24 }));
    const ids = [...first.items, ...second.items].map((l) => l.id);
    expect(first.items).toHaveLength(24);
    expect(second.items).toHaveLength(6);
    expect(new Set(ids).size).toBe(30);
    expect(first.total).toBe(30);
  });
});

describe("getListingFacets", () => {
  it("counts per distributor/stock/series and returns lastScrapedAt", async () => {
    const db = await createDb(":memory:");
    await upsertListing(db, makeListing({ distributor: "toyer", stockStatus: "in_stock", series: "海賊王", scrapedAt: "2026-11-01T00:00:00.000Z" }));
    await upsertListing(db, makeListing({ distributor: "toyer", stockStatus: "preorder", series: "海賊王", scrapedAt: "2026-11-03T00:00:00.000Z" }));
    await upsertListing(db, makeListing({ distributor: "jigk", stockStatus: "in_stock", series: "七龍珠", scrapedAt: "2026-11-02T00:00:00.000Z" }));
    await upsertListing(db, makeListing({ distributor: "jigk", stockStatus: "in_stock", series: null }));
    // 待審與其他分級不計入
    await upsertListing(db, makeListing({ distributor: "toyer", reviewStatus: "pending", scrapedAt: "2026-12-01T00:00:00.000Z" }));
    await upsertListing(db, makeListing({ distributor: "toyer", contentRating: "adult" }));

    const facets = await getListingFacets(db, "general");
    expect(facets.total).toBe(4);
    expect(facets.lastScrapedAt).toBe("2026-11-03T00:00:00.000Z");
    expect(facets.distributors).toEqual([["jigk", 2], ["toyer", 2]]);
    expect(new Map(facets.stock)).toEqual(new Map([["in_stock", 3], ["preorder", 1]]));
    expect(facets.series).toEqual([["海賊王", 2], ["七龍珠", 1]]);
  });
});

describe("getHomeSections", () => {
  it("returns at most 12 featured and 12 newest and one backdrop per character with image", async () => {
    const db = await createDb(":memory:");
    for (let i = 0; i < 14; i++) {
      await upsertListing(db, makeListing({ name: `精選 ${i}`, isFeatured: true }));
    }
    await upsertListing(db, makeListing({ name: "最新 耿鬼", imageUrl: "https://img/a.jpg", scrapedAt: "2026-12-01T00:00:00.000Z" }));
    await upsertListing(db, makeListing({ name: "耿鬼 第二件", imageUrl: "https://img/b.jpg" }));
    await upsertListing(db, makeListing({ name: "悟空 無圖", imageUrl: null }));
    await upsertListing(db, makeListing({ name: "魯夫", imageUrl: "https://img/c.jpg" }));
    await upsertListing(db, makeListing({ name: "待審 佐助", imageUrl: "https://img/d.jpg", reviewStatus: "pending" }));

    const sections = await getHomeSections(db, ["耿鬼", "悟空", "佐助", "魯夫"]);
    expect(sections.featured).toHaveLength(12);
    expect(sections.featured.every((l) => l.isFeatured)).toBe(true);
    expect(sections.newest).toHaveLength(12);
    expect(sections.newest[0].name).toBe("最新 耿鬼");
    expect(sections.backdropImages).toHaveLength(2);
    expect(sections.backdropImages[1]).toBe("https://img/c.jpg");
    expect(["https://img/a.jpg", "https://img/b.jpg"]).toContain(sections.backdropImages[0]);
  });
});

describe("visible listings index", () => {
  it("is created on new databases", async () => {
    const db = await createDb(":memory:");
    const result = await db.execute(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_listings_visible'",
    );
    expect(result.rows).toHaveLength(1);
  });
});

describe("ensureSchema when Turso blocks writes", () => {
  const blocked = Object.assign(new Error("BLOCKED: Operation was blocked: SQL write operations are forbidden"), {
    code: "BLOCKED",
  });
  // 只放行讀取：模擬額度用完時連 CREATE TABLE IF NOT EXISTS 都被擋
  function readOnly(real: Client): Client {
    const isRead = (sql: string) => /^\s*(SELECT|PRAGMA)/i.test(sql);
    return new Proxy(real, {
      get(target, prop) {
        if (prop === "executeMultiple") return async () => { throw blocked; };
        if (prop === "execute") {
          return async (stmt: string | { sql: string }) => {
            const sql = typeof stmt === "string" ? stmt : stmt.sql;
            if (!isRead(sql)) throw blocked;
            return target.execute(stmt as string);
          };
        }
        return Reflect.get(target, prop);
      },
    });
  }

  it("keeps serving reads when the schema already exists", async () => {
    const real = await createDb(":memory:");
    await upsertListing(real, makeListing({ name: "既有商品" }));
    await expect(ensureSchema(readOnly(real))).resolves.toBeUndefined();
    expect(await getAllListings(real)).toHaveLength(1);
  });

  it("still fails when the database has no tables yet", async () => {
    const empty = createClient({ url: ":memory:" });
    await expect(ensureSchema(readOnly(empty))).rejects.toThrow(/BLOCKED/);
  });

  it("does not swallow other errors", async () => {
    const real = await createDb(":memory:");
    const broken = new Proxy(real, {
      get(target, prop) {
        if (prop === "executeMultiple") return async () => { throw new Error("network down"); };
        return Reflect.get(target, prop);
      },
    });
    await expect(ensureSchema(broken)).rejects.toThrow(/network down/);
  });
});
