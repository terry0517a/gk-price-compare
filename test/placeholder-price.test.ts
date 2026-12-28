import { describe, expect, it } from "vitest";
import { freshDb } from "./db/helpers";
import {
  getAllListings,
  getKnownSourceUrls,
  getListingsForEnrichment,
  getPlaceholderPriceCandidates,
  getSeriesOverview,
  getPriceHistory,
  queryListingsPage,
  recordPriceSnapshots,
  setReviewStatus,
  upsertListing,
  type Listing,
} from "../lib/db/client";
import { enrichAndMatch, repairPlaceholderPrices, reviewStatusFor } from "../lib/scrape-runner";
import { isPlaceholderPrice, normalizeVariants, resolvePrice } from "../lib/scrapers/types";

// 2026-12-09：店家對售罄／結單／「代購請聊聊」的商品標 99999 之類的佔位價，
// 網站照抄後顯示成 NT$ 99,999，還在「高價優先」排序裡擠到前面
function makeListing(overrides: Partial<Listing> = {}): Listing {
  return {
    distributor: "notwogk",
    name: "〘 結單 〙 代購請聊聊 七龍珠 布羅利 雕像",
    price: 5000,
    fullPrice: 5000,
    depositPrice: null,
    currency: "TWD",
    stockStatus: "preorder",
    sourceUrl: `https://example.com/${Math.random()}`,
    imageUrl: "https://example.com/a.jpg",
    scrapedAt: "2026-12-01T00:00:00.000Z",
    series: null,
    contentRating: "general",
    ratingSource: "auto",
    description: null,
    isFeatured: false,
    variants: null,
    reviewStatus: "approved",
    ...overrides,
  };
}

describe("isPlaceholderPrice", () => {
  it.each([99999, 999999, 9999999, 99999999, 0, 1, -5, NaN])("%d 不是真實售價", (price) => {
    expect(isPlaceholderPrice(price)).toBe(true);
  });

  it.each([2, 530, 16500, 99998, 100000, 282900])("%d 是真實售價", (price) => {
    expect(isPlaceholderPrice(price)).toBe(false);
  });
});

describe("resolvePrice", () => {
  it("keeps a real price as is", () => {
    expect(resolvePrice(16500, [{ label: "訂金", price: 500 }])).toBe(16500);
  });

  it("falls back to the cheapest real variant when the headline price is a placeholder", () => {
    expect(
      resolvePrice(99999, [
        { label: "訂金｜全款含運16000", price: 99999 },
        { label: "全款含運16500", price: 16500 },
        { label: "豪華版全款", price: 21000 },
      ]),
    ).toBe(16500);
  });

  it("returns the placeholder when nothing real exists, so the caller hides the item", () => {
    expect(resolvePrice(99999, null)).toBe(99999);
    expect(resolvePrice(99999, [{ label: "代購請聊聊", price: 99999 }])).toBe(99999);
  });
});

describe("normalizeVariants", () => {
  it("drops placeholder-priced variants", () => {
    expect(
      normalizeVariants([
        { label: "炎虎版 訂金", price: 99999 },
        { label: "炎虎版 全款", price: 16500 },
        { label: "冰龍版 全款", price: 17000 },
        { label: "補尾款＋國際運", price: 999999 },
      ]),
    ).toEqual([
      { label: "炎虎版 全款", price: 16500 },
      { label: "冰龍版 全款", price: 17000 },
    ]);
  });

  it("treats the product as single-version when fewer than two real variants remain", () => {
    expect(
      normalizeVariants([
        { label: "訂金", price: 99999 },
        { label: "全款", price: 16500 },
      ]),
    ).toBeNull();
  });
});

describe("reviewStatusFor with a price", () => {
  it("hides items without a real price, whatever the rating", () => {
    expect(reviewStatusFor("general", 99999)).toBe("hidden");
    expect(reviewStatusFor("adult", 0)).toBe("hidden");
  });

  it("keeps the normal rules for real prices", () => {
    expect(reviewStatusFor("general", 5000)).toBe("pending");
    expect(reviewStatusFor("adult", 5000)).toBe("approved");
  });
});

describe("upsertListing and the hidden status", () => {
  it("hides an approved listing when a re-scrape finds only a placeholder price", async () => {
    const db = await freshDb();
    const base = makeListing({ sourceUrl: "https://example.com/a" });
    await upsertListing(db, base);
    await upsertListing(db, { ...base, price: 99999, reviewStatus: "hidden" });
    expect((await getAllListings(db))[0].reviewStatus).toBe("hidden");
  });

  it("sends a hidden listing back to review once a real price shows up", async () => {
    const db = await freshDb();
    const base = makeListing({ sourceUrl: "https://example.com/b", price: 99999, reviewStatus: "hidden" });
    await upsertListing(db, base);
    await upsertListing(db, { ...base, price: 5200, reviewStatus: "pending" });
    const [row] = await getAllListings(db);
    expect(row.price).toBe(5200);
    expect(row.reviewStatus).toBe("pending");
  });

  it("still never demotes an approved listing on an ordinary re-scrape", async () => {
    const db = await freshDb();
    const base = makeListing({ sourceUrl: "https://example.com/c", reviewStatus: "pending" });
    await upsertListing(db, base);
    const [row] = await getAllListings(db);
    await setReviewStatus(db, row.id, "approved");
    await upsertListing(db, { ...base, price: 4800 });
    expect((await getAllListings(db))[0].reviewStatus).toBe("approved");
  });
});

describe("repairPlaceholderPrices (existing rows)", () => {
  it("cleans variants, fixes headline prices and hides what has no real price", async () => {
    const db = await freshDb();
    await upsertListing(db, makeListing({ name: "只有佔位價", sourceUrl: "https://e.com/1", price: 99999 }));
    await upsertListing(db, makeListing({ name: "價格為零", sourceUrl: "https://e.com/2", price: 0, reviewStatus: "pending" }));
    await upsertListing(
      db,
      makeListing({
        name: "主價佔位但版本有真價",
        sourceUrl: "https://e.com/3",
        price: 99999,
        variants: [
          { label: "訂金", price: 99999 },
          { label: "標準版全款", price: 16500 },
          { label: "豪華版全款", price: 21000 },
        ],
      }),
    );
    await upsertListing(
      db,
      makeListing({
        name: "只有版本夾雜佔位價",
        sourceUrl: "https://e.com/4",
        price: 4450,
        variants: [
          { label: "湖人套定, 訂金", price: 4450 },
          { label: "湖人套定, 全款", price: 999999 },
          { label: "公牛套定, 訂金", price: 4600 },
        ],
      }),
    );
    await upsertListing(db, makeListing({ name: "正常商品", sourceUrl: "https://e.com/5", price: 3000 }));

    expect(await repairPlaceholderPrices(db, await getAllListings(db))).toEqual({ repaired: 2, hidden: 2 });
    // 再跑一次不該有任何寫入
    expect(await repairPlaceholderPrices(db, await getAllListings(db))).toEqual({ repaired: 0, hidden: 0 });

    const byName = new Map((await getAllListings(db)).map((l) => [l.name, l]));
    expect(byName.get("只有佔位價")?.reviewStatus).toBe("hidden");
    expect(byName.get("價格為零")?.reviewStatus).toBe("hidden");
    expect(byName.get("主價佔位但版本有真價")).toMatchObject({
      price: 16500,
      reviewStatus: "approved",
      variants: [
        { label: "標準版全款", price: 16500 },
        { label: "豪華版全款", price: 21000 },
      ],
    });
    expect(byName.get("只有版本夾雜佔位價")).toMatchObject({
      price: 4450,
      reviewStatus: "approved",
      variants: [
        { label: "湖人套定, 訂金", price: 4450 },
        { label: "公牛套定, 訂金", price: 4600 },
      ],
    });
    expect(byName.get("正常商品")).toMatchObject({ price: 3000, reviewStatus: "approved", variants: null });
  });

  it("runs as part of the daily enrichment, keeps hidden items off public lists and out of price history", async () => {
    const db = await freshDb();
    await upsertListing(db, makeListing({ name: "佔位價商品", sourceUrl: "https://e.com/x", price: 99999 }));
    await upsertListing(db, makeListing({ name: "正常商品", sourceUrl: "https://e.com/y", price: 3000 }));

    const summary = await enrichAndMatch(db);
    expect(summary.pricesHidden).toBe(1);
    expect(summary.priceSnapshots).toBe(1);

    const page = await queryListingsPage(db, {
      contentRating: "general", q: "", distributor: "", stock: "", series: "", sort: "popular", offset: 0, limit: 24,
    });
    expect(page.items.map((l) => l.name)).toEqual(["正常商品"]);
    expect(page.total).toBe(1);

    const hidden = (await getAllListings(db)).find((l) => l.name === "佔位價商品")!;
    await recordPriceSnapshots(db);
    expect(await getPriceHistory(db, hidden.id)).toHaveLength(0);
  });
});

describe("queryListingsPage without a total (load more)", () => {
  it("returns the page and skips the count", async () => {
    const db = await freshDb();
    for (let i = 0; i < 30; i++) {
      await upsertListing(db, makeListing({ name: `商品 ${i}`, sourceUrl: `https://e.com/p${i}`, price: 1000 + i }));
    }
    const query = {
      contentRating: "general" as const, q: "", distributor: "", stock: "" as const, series: "",
      sort: "popular" as const, offset: 24, limit: 24,
    };
    const page = await queryListingsPage(db, query, false);
    expect(page.items).toHaveLength(6);
    expect(page.total).toBeNull();
  });
});

describe("lean reads for the scheduled jobs (database egress is metered)", () => {
  it("finds only the rows whose headline or variant prices are placeholders", async () => {
    const db = await freshDb();
    await upsertListing(db, makeListing({ name: "正常", sourceUrl: "https://e.com/n1", price: 3000 }));
    await upsertListing(
      db,
      makeListing({
        name: "正常多版本（價格裡有 9 但不是佔位價）",
        sourceUrl: "https://e.com/n2",
        price: 1999,
        variants: [{ label: "標準", price: 1999 }, { label: "豪華", price: 199999 }],
      }),
    );
    await upsertListing(db, makeListing({ name: "主價佔位", sourceUrl: "https://e.com/p1", price: 99999 }));
    await upsertListing(db, makeListing({ name: "主價為零", sourceUrl: "https://e.com/p2", price: 0 }));
    await upsertListing(
      db,
      makeListing({
        name: "只有版本佔位",
        sourceUrl: "https://e.com/p3",
        price: 4450,
        variants: [{ label: "訂金", price: 4450 }, { label: "全款", price: 999999 }, { label: "另一款訂金", price: 4600 }],
      }),
    );

    const byId = new Map((await getAllListings(db)).map((l) => [l.id, l.name]));
    const candidates = await getPlaceholderPriceCandidates(db);
    expect(candidates.map((c) => byId.get(c.id)).sort()).toEqual(["主價佔位", "主價為零", "只有版本佔位"].sort());
    expect(candidates.find((c) => byId.get(c.id) === "只有版本佔位")?.variants).toHaveLength(3);

    // 每日 enrich 走的就是這條精簡路徑：版本裡的佔位價也要被清掉
    await enrichAndMatch(db);
    const repaired = (await getAllListings(db)).find((l) => l.name === "只有版本佔位");
    expect(repaired?.variants).toEqual([{ label: "訂金", price: 4450 }, { label: "另一款訂金", price: 4600 }]);
    expect(await getPlaceholderPriceCandidates(db)).toHaveLength(2); // 剩下兩件已隱藏、沒有真實價格的
  });

  it("returns enrichment rows without the heavy columns, and known urls as a set", async () => {
    const db = await freshDb();
    await upsertListing(db, makeListing({ sourceUrl: "https://e.com/u1", description: "很長的介紹".repeat(100), series: "七龍珠" }));
    await upsertListing(db, makeListing({ sourceUrl: "https://e.com/u2", contentRating: "adult", ratingSource: "manual" }));

    const rows = await getListingsForEnrichment(db);
    expect(rows).toHaveLength(2);
    expect(Object.keys(rows[0]).sort()).toEqual([
      "contentRating", "distributor", "fullPrice", "groupLeadId", "groupMinPrice", "groupSellers", "hasImage", "id",
      "imageRating", "isFeatured", "name", "popularity", "ratingSource", "reviewStatus", "series", "stockStatus",
    ]);
    expect(rows[0].series).toBe("七龍珠");
    expect(rows[1]).toMatchObject({ contentRating: "adult", ratingSource: "manual" });

    expect(await getKnownSourceUrls(db)).toEqual(new Set(["https://e.com/u1", "https://e.com/u2"]));
  });
});

describe("getSeriesOverview (finder page)", () => {
  it("counts public items per series and picks a featured image first", async () => {
    const db = await freshDb();
    const add = (o: Partial<Listing>) => upsertListing(db, makeListing({ name: "某工作室 雕像", sourceUrl: `https://e.com/s/${Math.random()}`, ...o }));
    await add({ series: "海賊王", imageUrl: "https://img/op-plain.jpg" });
    await add({ series: "海賊王", imageUrl: "https://img/op-featured.jpg", isFeatured: true });
    await add({ series: "海賊王", imageUrl: null });
    await add({ series: "七龍珠", imageUrl: null });
    await add({ series: null, imageUrl: "https://img/x.jpg" });
    await add({ series: null, imageUrl: null });
    // 不公開的都不算
    await add({ series: "海賊王", reviewStatus: "pending" });
    await add({ series: "海賊王", contentRating: "adult" });
    await add({ series: "海賊王", price: 99999, reviewStatus: "hidden" });
    // 買不到的也不算：件數要跟點進去看到的列表一致
    await add({ series: "海賊王", stockStatus: "sold_out" });
    await add({ series: "七龍珠", name: "【已結單需要請洽客服】某工作室 雕像" });

    const overview = await getSeriesOverview(db);
    expect(overview.total).toBe(6);
    expect(overview.withoutSeries).toBe(2);
    expect(new Map(overview.series.map((s) => [s.name, s]))).toEqual(
      new Map([
        ["海賊王", { name: "海賊王", count: 3, image: "https://img/op-featured.jpg" }],
        ["七龍珠", { name: "七龍珠", count: 1, image: null }],
      ]),
    );
  });
});
