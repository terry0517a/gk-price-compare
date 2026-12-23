import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/cache", () => ({
  // 測試時快取直通：只驗證包在裡面的邏輯與失效呼叫
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

const pairs = vi.fn();
vi.mock("../lib/db/client", () => ({
  getDb: async () => ({}),
  getComparablePairs: (...args: unknown[]) => pairs(...args),
  getListingFacets: vi.fn(),
  getHomeSections: vi.fn(),
}));

import { revalidateTag } from "next/cache";
import { invalidateListingsCache, getCachedComparablePairs, LISTINGS_TAG } from "../lib/cached-listings";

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
    ]);
    expect((await getCachedComparablePairs()).map((p) => p.a.id)).toEqual([15, 1]);
  });

  it("getCachedComparablePairs compares full prices, not the stored list price", async () => {
    // 標價（price）是 400 的訂金；比的是全款 1500 與 2000
    pairs.mockResolvedValue([{ a: side(1, 1500, 400), b: side(2, 2000), score: 1 }]);
    expect((await getCachedComparablePairs()).map((p) => p.a.id)).toEqual([1]);
  });
});
