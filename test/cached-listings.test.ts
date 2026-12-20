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

const side = (id: number, fullPrice: number, price = fullPrice) => ({ id, price, fullPrice });

describe("cached listings", () => {
  beforeEach(() => vi.clearAllMocks());

  it("invalidateListingsCache expires the listings tag immediately", () => {
    invalidateListingsCache();
    expect(LISTINGS_TAG).toBe("listings");
    expect(revalidateTag).toHaveBeenCalledWith("listings", { expire: 0 });
  });

  it("getCachedComparablePairs drops pairs whose prices differ more than 3x", async () => {
    pairs.mockResolvedValue([
      { a: side(1, 1000), b: side(2, 3000), score: 1 },
      { a: side(3, 1000), b: side(4, 3001), score: 1 },
    ]);
    const result = await getCachedComparablePairs();
    expect(result.map((p) => p.a.id)).toEqual([1]);
  });

  it("getCachedComparablePairs compares full prices, not the stored list price", async () => {
    // 標價（price）是 400 的訂金；全款 1000 與 2000 在 3 倍內 → 保留
    pairs.mockResolvedValue([{ a: side(1, 1000, 400), b: side(2, 2000), score: 1 }]);
    expect((await getCachedComparablePairs()).map((p) => p.a.id)).toEqual([1]);
  });
});
