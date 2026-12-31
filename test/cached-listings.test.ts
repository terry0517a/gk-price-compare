import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/cache", () => ({
  // 測試時快取直通：只驗證包在裡面的邏輯與失效呼叫
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

const pairs = vi.fn();
const queryPage = vi.fn(async () => ({ items: [], total: 0 }));
vi.mock("../lib/db/client", () => ({
  getDb: async () => ({}),
  getComparablePairs: (...args: unknown[]) => pairs(...args),
  getListingFacets: vi.fn(),
  getHomeSections: vi.fn(),
  getSeriesOverview: vi.fn(),
  queryListingsPage: (...args: unknown[]) => queryPage(...(args as [])),
}));

import { revalidateTag } from "next/cache";
import {
  invalidateListingsCache,
  getCachedComparablePairs,
  getListingsPage,
  isLandingQuery,
  LISTINGS_TAG,
} from "../lib/cached-listings";
import type { ListingsQuery } from "../lib/db/client";

const baseQuery: ListingsQuery = {
  contentRating: "general", q: "", distributor: "", stock: "", series: "", sort: "popular", offset: 0, limit: 24,
};

const side = (id: number, fullPrice: number | null, price = fullPrice ?? 0, extra: Record<string, unknown> = {}) => ({
  id, price, fullPrice, name: "某工作室 魯夫", stockStatus: "preorder", ...extra,
});

describe("cached listings", () => {
  beforeEach(() => vi.clearAllMocks());

  it("invalidateListingsCache expires the listings tag immediately", () => {
    invalidateListingsCache();
    expect(LISTINGS_TAG).toBe("listings");
    expect(revalidateTag).toHaveBeenCalledWith("listings", { expire: 0 });
  });

  it("getCachedComparablePairs keeps only real, buyable savings, biggest first, one card per item", async () => {
    pairs.mockResolvedValue([
      { a: side(1, 5000), b: side(2, 5300), score: 0.9 },   // 省 300
      { a: side(3, 5000), b: side(4, 5000), score: 1 },     // 同價：沒得省
      { a: side(5, 5000), b: side(6, 5040), score: 1 },     // 只差 40
      { a: side(7, 1000), b: side(8, 1700), score: 1 },     // 差超過 1.6 倍：多半配錯
      { a: side(9, 5000), b: side(10, 6000), score: 0.8 },  // 把握度不夠
      { a: side(11, 5000), b: side(12, 6000, 6000, { stockStatus: "sold_out" }), score: 1 }, // 買不到
      { a: side(13, 5000), b: side(14, 6000, 6000, { name: "【已結單需要請洽客服】某工作室 魯夫" }), score: 1 },
      { a: side(15, 8000), b: side(16, 9000), score: 0.95 }, // 省 1000
      { a: side(15, 8000), b: side(17, 8500), score: 0.95 }, // 15 已出現過
      { a: side(18, null), b: side(19, 9000), score: 1 },    // 全款未知
      // 一家有兩種比例（最便宜的是 1/6），另一家只賣一種：相減會變成拿 1/6 比 1/4，不放
      {
        a: side(20, 5000, 5000, {
          variants: [
            { label: "預購訂金(需補尾款+國際運費)1/6", price: 2500 },
            { label: "預購訂金(需補尾款+國際運費)1/4", price: 3270 },
            { label: "預購總價(需補國際運費)1/6", price: 5000 },
            { label: "預購總價(需補國際運費)1/4", price: 6530 },
          ],
        }),
        b: side(21, 7580),
        score: 1,
      },
      // 有訂金與全款兩個選項、但全款只有一種價格：不算多版本，照樣比
      {
        a: side(22, 4000, 4000, {
          variants: [
            { label: "訂金(待補尾款+國際運費)", price: 2000 },
            { label: "全額(待補國際運費)", price: 4000 },
          ],
        }),
        b: side(23, 4200),
        score: 1,
      },
    ]);
    expect((await getCachedComparablePairs()).map((p) => p.a.id)).toEqual([15, 1, 22]);
  });

  it("getCachedComparablePairs compares full prices, not the stored list price", async () => {
    // 標價（price）是 400 的訂金；比的是全款 1500 與 2000
    pairs.mockResolvedValue([{ a: side(1, 1500, 400), b: side(2, 2000), score: 1 }]);
    expect((await getCachedComparablePairs()).map((p) => p.a.id)).toEqual([1]);
  });

  it("只有入口頁的查詢走快取：沒搜尋、沒篩選、預設排序、第一頁", () => {
    expect(isLandingQuery(baseQuery)).toBe(true);
    expect(isLandingQuery({ ...baseQuery, series: "海賊王" })).toBe(true);
    expect(isLandingQuery({ ...baseQuery, kind: "decor" })).toBe(true);
    expect(isLandingQuery({ ...baseQuery, contentRating: "adult" })).toBe(true);
    expect(isLandingQuery({ ...baseQuery, q: "魯夫" })).toBe(false);
    expect(isLandingQuery({ ...baseQuery, offset: 24 })).toBe(false);
    expect(isLandingQuery({ ...baseQuery, sort: "price_asc" })).toBe(false);
    expect(isLandingQuery({ ...baseQuery, distributor: "toyer" })).toBe(false);
    expect(isLandingQuery({ ...baseQuery, stock: "in_stock" })).toBe(false);
    expect(isLandingQuery({ ...baseQuery, includeUnavailable: true })).toBe(false);
  });

  it("入口頁與其他查詢查到的是同一種結果（快取只是多一層，不改變查詢條件）", async () => {
    await getListingsPage({ ...baseQuery, series: "海賊王", kind: "decor" });
    expect(queryPage).toHaveBeenLastCalledWith(
      {},
      { ...baseQuery, series: "海賊王", kind: "decor" },
    );
    await getListingsPage({ ...baseQuery, q: "魯夫", sort: "newest" });
    expect(queryPage).toHaveBeenLastCalledWith({}, { ...baseQuery, q: "魯夫", sort: "newest" });
  });
});
