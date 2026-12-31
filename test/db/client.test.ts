import { describe, it, expect, beforeEach } from "vitest";
import { freshDb } from "./helpers";
import { toPositional, wrapConnection } from "../../lib/db/driver";
import { connectPglite } from "../../lib/db/pglite";
import {
  createDb,
  upsertListing,
  getAllListings,
  getListingById,
  getMatchesForListing,
  updateListingEnrichments,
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
  setGroups,
  retryOnStaleSocket,
  ensureSchema,
  isWriteBlocked,
  type Db,
  queryListingsPage,
  getListingFacets,
  getHomeSections,
  type Listing,
  type ListingsQuery,
} from "../../lib/db/client";

function makeListing(overrides: Partial<Listing> = {}): Listing {
  return {
    // 全款價預設跟著標價（一般現貨商品）；測試要訂金情境時明確覆寫
    fullPrice: overrides.price ?? 1000,
    depositPrice: null,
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
  let db: Db;

  beforeEach(async () => {
    db = await freshDb();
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

  it("updateListingEnrichments 一次更新多筆作品與分級；人工分級的只改作品，沒列到的不動", async () => {
    for (const n of ["甲", "乙", "丙", "丁"]) {
      await upsertListing(db, makeListing({ name: n, sourceUrl: `https://example.com/${n}` }));
    }
    const id = Object.fromEntries((await getAllListings(db)).map((l) => [l.name, l.id]));
    await setManualRating(db, id["丙"], "adult");
    await updateListingEnrichments(db, [
      { id: id["甲"], series: "寶可夢", rating: "suggestive" },
      { id: id["乙"], series: null, rating: "general" },
      { id: id["丙"], series: "七龍珠", rating: "general" },
    ]);
    const after = Object.fromEntries((await getAllListings(db)).map((l) => [l.name, [l.series, l.contentRating]]));
    expect(after).toEqual({
      甲: ["寶可夢", "suggestive"],
      乙: [null, "general"],
      丙: ["七龍珠", "adult"],
      丁: [null, "general"],
    });
    await updateListingEnrichments(db, []);
  });

  it("updateListingEnrichments 超過一批的量也全部寫到", async () => {
    await db.execute(`INSERT INTO listings (distributor, name, price, stock_status, source_url, scraped_at)
                      SELECT 'toyer', 'x' || i, 100, 'preorder', 'https://example.com/x' || i, '2026-12-31T00:00:00Z'
                      FROM generate_series(1, 1201) AS i`);
    const ids = (await db.execute("SELECT id FROM listings ORDER BY id")).rows.map((r) => Number(r.id));
    await updateListingEnrichments(db, ids.map((i) => ({ id: i, series: `作品${i}`, rating: "general" as const })));
    const { rows } = await db.execute("SELECT COUNT(*) AS n FROM listings WHERE series = '作品' || id");
    expect(Number(rows[0].n)).toBe(1201);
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

  it("round-trips fullPrice and depositPrice", async () => {
    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/fd", price: 9120, fullPrice: 9120, depositPrice: 4320 }));
    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/d", price: 500, fullPrice: null, depositPrice: 500 }));
    const rows = await getAllListings(db);
    const fd = rows.find((r) => r.sourceUrl.endsWith("/fd"))!;
    const d = rows.find((r) => r.sourceUrl.endsWith("/d"))!;
    expect([fd.fullPrice, fd.depositPrice]).toEqual([9120, 4320]);
    expect([d.fullPrice, d.depositPrice]).toEqual([null, 500]);
    const summary = await getListingsSummary(db);
    expect(summary.find((r) => r.sourceUrl.endsWith("/fd"))?.depositPrice).toBe(4320);
  });

  it("upsert marks the listing's prices as parsed", async () => {
    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/pp" }));
    const r = await db.execute("SELECT price_parsed_at FROM listings");
    expect(r.rows[0].price_parsed_at).toBe("2026-10-08T00:00:00.000Z");
  });

  it("price snapshots record only full prices, with basis 'full'", async () => {
    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/s1", price: 9120, fullPrice: 9120, depositPrice: 4320 }));
    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/s2", price: 500, fullPrice: null, depositPrice: 500 }));
    await recordPriceSnapshots(db);
    const rows = await db.execute("SELECT listing_id, price, basis FROM price_history");
    expect(rows.rows.map((r) => [Number(r.price), r.basis])).toEqual([[9120, "full"]]);
  });

  it("price history ignores legacy (possibly deposit) snapshots", async () => {
    await upsertListing(db, makeListing({ sourceUrl: "https://example.com/lg", price: 9120, fullPrice: 9120 }));
    const [row] = await getAllListings(db);
    await db.execute({
      sql: "INSERT INTO price_history (listing_id, price, stock_status, recorded_at, basis) VALUES (?, 4320, 'in_stock', '2026-10-01T00:00:00.000Z', 'legacy')",
      args: [row.id],
    });
    await recordPriceSnapshots(db);
    expect((await getPriceHistory(db, row.id)).map((h) => h.price)).toEqual([9120]);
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

    // 還沒併成同一組：首頁寫的價差點進去會對不起來，不列
    expect(await getComparablePairs(db)).toHaveLength(0);

    await setGroups(db, [a.id, b.id].map((id) => ({ id, leadId: b.id, sellers: 1, minPrice: null })));
    const pairs = await getComparablePairs(db);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].a.id).toBe(a.id);
    expect(pairs[0].b.id).toBe(b.id);
    expect(pairs[0].a.name).toBe("A 商品");
    expect(pairs[0].b.price).toBe(800);
  });

  it("getComparablePairs skips pairs where either side has no known full price", async () => {
    await upsertListing(db, makeListing({ name: "全款已知", price: 9120, fullPrice: 9120, depositPrice: 4320 }));
    await upsertListing(db, makeListing({ distributor: "toyer", name: "只有訂金", price: 820, fullPrice: null, depositPrice: 820 }));
    await upsertListing(db, makeListing({ distributor: "gknation", name: "全款已知2", price: 9000, fullPrice: 9000 }));
    const [a, b, c] = (await getAllListings(db)).sort((x, y) => x.id - y.id);
    await replaceAllMatches(db, [
      { listingId: a.id, matchedListingId: b.id, score: 0.9 },
      { listingId: a.id, matchedListingId: c.id, score: 0.8 },
    ]);
    await setGroups(db, [a.id, b.id, c.id].map((id) => ({ id, leadId: c.id, sellers: 1, minPrice: null })));

    const pairs = await getComparablePairs(db);
    expect(pairs.map((p) => [p.a.id, p.b.id])).toEqual([[a.id, c.id]]);
    expect(pairs[0].a.fullPrice).toBe(9120);
  });

  it("getComparablePairs puts buyable pairs with a real price difference first", async () => {
    // 分數最高的多半是價格一模一樣的，首頁「現省多少」只取前幾百對，不能被它們佔滿
    const shops = ["toystation", "toyer", "gknation", "onegotoys", "kytoyscollection", "jigk"];
    const prices = [1000, 1000, 5000, 4500, 9000, 7000];
    for (const [i, distributor] of shops.entries()) {
      await upsertListing(db, makeListing({ distributor, name: i === 4 ? "【已結單】商品" : "商品", price: prices[i], fullPrice: prices[i] }));
    }
    const ids = (await getAllListings(db)).map((l) => l.id).sort((x, y) => x - y);
    const couples = [[0, 1, 1], [2, 3, 0.95], [4, 5, 0.95]];
    await replaceAllMatches(db, couples.map(([x, y, score]) => ({ listingId: ids[x], matchedListingId: ids[y], score })));
    await setGroups(db, couples.flatMap(([x, y]) => [x, y].map((k) => ({ id: ids[k], leadId: ids[x], sellers: 1, minPrice: null }))));
    expect((await getComparablePairs(db)).map((p) => p.a.id)).toEqual([ids[2], ids[0], ids[4]]);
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

  it("also retries when the PostgreSQL driver reports a closed connection", async () => {
    let calls = 0;
    const result = await retryOnStaleSocket(async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error("write CONNECTION_CLOSED"), { code: "CONNECTION_CLOSED" });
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
        throw new Error("unique constraint violated");
      }),
    ).rejects.toThrow("unique constraint violated");
    expect(calls).toBe(1);
  });
});

describe("queryListingsPage", () => {
  let db: Db;

  beforeEach(async () => {
    db = await freshDb();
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

    // 預設不列已售完的；打開「也顯示已售完」才會出現
    const byQ = await queryListingsPage(db, baseQuery({ q: "悟空", limit: 1 }));
    expect(byQ.total).toBe(2);
    expect(byQ.items).toHaveLength(1);
    expect((await queryListingsPage(db, baseQuery({ q: "悟空", includeUnavailable: true }))).total).toBe(3);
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
    const db = await freshDb();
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
    const db = await freshDb();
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

  it("站長推薦與剛上架只放現在買得到的：售完、已結單的不出現", async () => {
    const db = await freshDb();
    await upsertListing(db, makeListing({ name: "推薦 還買得到", isFeatured: true }));
    await upsertListing(db, makeListing({ name: "推薦 已售完", isFeatured: true, stockStatus: "sold_out" }));
    await upsertListing(db, makeListing({ name: "推薦 預購已結單", isFeatured: true, stockStatus: "preorder" }));
    await upsertListing(db, makeListing({ name: "最新 還買得到", scrapedAt: "2026-12-05T00:00:00.000Z" }));
    await upsertListing(db, makeListing({ name: "最新 已售完", stockStatus: "sold_out", scrapedAt: "2026-12-06T00:00:00.000Z" }));

    const sections = await getHomeSections(db, []);
    expect(sections.featured.map((l) => l.name)).toEqual(["推薦 還買得到"]);
    const newest = sections.newest.map((l) => l.name);
    expect(newest).toContain("最新 還買得到");
    expect(newest).not.toContain("最新 已售完");
    expect(newest).not.toContain("推薦 已售完");
    expect(newest).not.toContain("推薦 預購已結單");
  });
});

describe("visible listings index", () => {
  it("is created on new databases", async () => {
    const db = await freshDb();
    const result = await db.execute(
      "SELECT indexname FROM pg_indexes WHERE indexname = 'idx_listings_visible'",
    );
    expect(result.rows).toHaveLength(1);
  });
});

describe("schema security", () => {
  it("turns on row level security for every table (hosted Postgres services can expose public tables through an API)", async () => {
    const db = await freshDb();
    const result = await db.execute(
      "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity",
    );
    expect(result.rows).toEqual([]);
  });
});

describe("ensureSchema when the database is read-only", () => {
  // 資料庫被設成唯讀時（例如服務商因額度而限制寫入）；用同一個設定在內嵌資料庫重現
  const READ_ONLY = "SET default_transaction_read_only = on";

  it("keeps serving reads and flags the connection when the schema already exists", async () => {
    const db = await createDb("pglite:memory");
    await upsertListing(db, makeListing({ name: "既有商品" }));
    expect(isWriteBlocked(db)).toBe(false);

    await db.executeMultiple(READ_ONLY);
    await expect(ensureSchema(db)).resolves.toBeUndefined();
    expect(isWriteBlocked(db)).toBe(true);
    expect(await getAllListings(db)).toHaveLength(1);
    await expect(upsertListing(db, makeListing())).rejects.toThrow(/read-only/);
  });

  it("still fails when the database has no tables yet", async () => {
    const empty = wrapConnection(connectPglite());
    await empty.executeMultiple(READ_ONLY);
    await expect(ensureSchema(empty)).rejects.toThrow(/唯讀/);
  });

  it("does not swallow other errors", async () => {
    const empty = wrapConnection(connectPglite());
    const broken = { ...empty, executeMultiple: async () => { throw new Error("network down"); } };
    await expect(ensureSchema(broken)).rejects.toThrow(/network down/);
  });

  it("does not rebuild the schema when the version is current", async () => {
    const db = await createDb("pglite:memory");
    const guarded = { ...db, executeMultiple: async () => { throw new Error("should not run DDL"); } };
    await expect(ensureSchema(guarded)).resolves.toBeUndefined();
  });
});

describe("toPositional", () => {
  it("turns ? into numbered parameters in order", () => {
    expect(toPositional({ sql: "SELECT * FROM t WHERE a = ? AND b = ?", args: [1, "x"] })).toEqual({
      text: "SELECT * FROM t WHERE a = $1 AND b = $2",
      params: [1, "x"],
    });
  });

  it("reuses one number for a named parameter that appears twice", () => {
    expect(
      toPositional({ sql: "UPDATE t SET a = :v, b = :w WHERE c = :v", args: { v: 1, w: null } }),
    ).toEqual({ text: "UPDATE t SET a = $1, b = $2 WHERE c = $1", params: [1, null] });
  });

  it("leaves quoted text and :: casts alone", () => {
    const sql = `SELECT 'a?b :c' AS "x:y", n::text FROM t WHERE k = :k`;
    expect(toPositional({ sql, args: { k: 5 } })).toEqual({
      text: `SELECT 'a?b :c' AS "x:y", n::text FROM t WHERE k = $1`,
      params: [5],
    });
  });

  it("fails loudly on a missing value", () => {
    expect(() => toPositional({ sql: "SELECT ?, ?", args: [1] })).toThrow(/參數不足/);
    expect(() => toPositional({ sql: "SELECT :a", args: {} })).toThrow(/:a/);
  });
});
