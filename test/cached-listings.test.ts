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

const side = (id: number, price: number) => ({ id, price });

describe("cached listings", () => {
  beforeEach(() => vi.clearAllMocks());

  it("invalidateListingsCache revalidates the listings tag with the max profile", () => {
    invalidateListingsCache();
    expect(LISTINGS_TAG).toBe("listings");
    expect(revalidateTag).toHaveBeenCalledWith("listings", "max");
  });

  it("getCachedComparablePairs drops pairs whose prices differ more than 3x", async () => {
    pairs.mockResolvedValue([
      { a: side(1, 1000), b: side(2, 3000), score: 1 },
      { a: side(3, 1000), b: side(4, 3001), score: 1 },
    ]);
    const result = await getCachedComparablePairs();
    expect(result.map((p) => p.a.id)).toEqual([1]);
  });
});
