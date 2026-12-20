import { describe, it, expect } from "vitest";
import { popularityScore, type PopularityInput } from "../lib/popularity";
import { freshDb } from "./db/helpers";
import { upsertListing, queryListingsPage, type Listing } from "../lib/db/client";
import { enrichAndMatch } from "../lib/scrape-runner";

const base: PopularityInput = {
  name: "某工作室 七龍珠 悟空 雕像",
  series: "七龍珠",
  stockStatus: "preorder",
  hasImage: true,
  fullPrice: 5000,
  otherSellers: 0,
};
const score = (o: Partial<PopularityInput>) => popularityScore({ ...base, ...o });

describe("popularityScore", () => {
  it("rewards items several stores carry, licensed pieces and renowned makers", () => {
    expect(score({ otherSellers: 2 })).toBeGreaterThan(score({ otherSellers: 1 }));
    expect(score({ otherSellers: 1 })).toBeGreaterThan(score({}));
    expect(score({ otherSellers: 9 })).toBe(score({ otherSellers: 3 }));
    expect(score({ name: "七龍珠 悟空 正版授權" })).toBeGreaterThan(score({}));
    expect(score({ name: "Prime 1 Studio 七龍珠 悟空" })).toBeGreaterThan(score({}));
  });

  it("prefers popular series and higher-priced (larger, finer) pieces", () => {
    expect(score({ series: "海賊王" })).toBeGreaterThan(score({ series: "Fate" }));
    expect(score({ series: "Fate" })).toBeGreaterThan(score({ series: "冷門作品" }));
    expect(score({ series: "冷門作品" })).toBeGreaterThan(score({ series: null }));
    expect(score({ fullPrice: 25000 })).toBeGreaterThan(score({ fullPrice: 9000 }));
    expect(score({ fullPrice: 9000 })).toBeGreaterThan(score({ fullPrice: 5000 }));
    expect(score({ fullPrice: 5000 })).toBeGreaterThan(score({ fullPrice: 500 }));
  });

  it("pushes down what a visitor cannot see or buy, and non-statue accessories", () => {
    expect(score({ hasImage: false })).toBeLessThan(score({ stockStatus: "sold_out" }));
    expect(score({ stockStatus: "sold_out" })).toBeLessThan(score({}));
    expect(score({ name: "【已結單需要請洽客服】七龍珠 悟空" })).toBeLessThan(score({}));
    expect(score({ name: "七龍珠 悟空 裝飾畫" })).toBeLessThan(score({}));
    expect(score({ fullPrice: null })).toBeLessThan(score({}));
    expect(score({ stockStatus: "in_stock" })).toBeGreaterThan(score({}));
  });
});

describe("popular sort uses the stored score", () => {
  it("orders the first page by score after enrichment, featured still on top", async () => {
    const db = await freshDb();
    const add = (o: Partial<Listing>) =>
      upsertListing(db, {
        distributor: "toystation", name: "商品", price: 5000, fullPrice: 5000, depositPrice: null,
        currency: "TWD", stockStatus: "preorder", sourceUrl: `https://e.com/${Math.random()}`,
        imageUrl: "https://e.com/a.jpg", scrapedAt: "2026-12-01T00:00:00.000Z", series: null,
        contentRating: "general", ratingSource: "auto", description: null, isFeatured: false,
        variants: null, reviewStatus: "approved", ...o,
      });
    await add({ name: "冷門小物 冰箱貼", price: 200, fullPrice: 200 });
    await add({ name: "海賊王 魯夫 四檔 正版授權 雕像", price: 22000, fullPrice: 22000, stockStatus: "in_stock" });
    await add({ name: "海賊王 索隆 雕像 無圖", imageUrl: null });
    await add({ name: "七龍珠 悟空 雕像", price: 6000, fullPrice: 6000 });
    await add({ name: "【已結單】七龍珠 貝吉塔 雕像", price: 30000, fullPrice: 30000 });
    await add({ name: "手動精選的普通商品", isFeatured: true });

    await enrichAndMatch(db);
    const page = await queryListingsPage(db, {
      contentRating: "general", q: "", distributor: "", stock: "", series: "", sort: "popular", offset: 0, limit: 24,
      includeUnavailable: true,
    });
    expect(page.items.map((i) => i.name)).toEqual([
      "手動精選的普通商品",
      "海賊王 魯夫 四檔 正版授權 雕像",
      "七龍珠 悟空 雕像",
      "【已結單】七龍珠 貝吉塔 雕像",
      "冷門小物 冰箱貼",
      "海賊王 索隆 雕像 無圖",
    ]);
  });
});
