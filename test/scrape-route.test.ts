import { describe, it, expect, vi, beforeEach } from "vitest";

const invalidate = vi.fn();
vi.mock("@/lib/cached-listings", () => ({ invalidateListingsCache: () => invalidate() }));
vi.mock("@/lib/db/client", () => ({ getDb: async () => ({}) }));
vi.mock("@/lib/scrape-runner", () => ({
  runScrape: vi.fn(async () => ({ ok: true })),
  enrichAndMatch: vi.fn(async () => ({ ok: true })),
}));

import { GET } from "../app/api/scrape/route";

// 抓取與重算分級可能把已上架商品改成成人／性感，首頁快取必須立即失效
describe("scrape route", () => {
  beforeEach(() => invalidate.mockClear());

  it("invalidates the listings cache after a scrape", async () => {
    await GET(new Request("http://localhost/api/scrape?limit=5"));
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("invalidates the listings cache after enrich", async () => {
    await GET(new Request("http://localhost/api/scrape?mode=enrich"));
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it.each(["0", "-1", "abc", "1.5", ""])("limit=%s 不抓取，回 400", async (v) => {
    const res = await GET(new Request(`http://localhost/api/scrape?limit=${v}`));
    expect(res.status).toBe(400);
    expect(invalidate).not.toHaveBeenCalled();
  });
});
