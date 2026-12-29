import { describe, it, expect, beforeEach } from "vitest";
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import { upsertListing, queryListingsPage, getListingFacets, getHomeSections, type Listing } from "../lib/db/client";
import { parseListingsParams } from "../lib/listings-query";
import { productKind } from "../lib/product-kind";

const listing = (name: string, over: Partial<Listing> = {}): Listing => ({
  distributor: "toyer",
  name,
  price: 1000,
  fullPrice: 1000,
  depositPrice: null,
  currency: "TWD",
  stockStatus: "in_stock",
  sourceUrl: `https://e.com/${encodeURIComponent(name)}`,
  imageUrl: "https://e.com/a.jpg",
  scrapedAt: "2026-12-01T00:00:00.000Z",
  series: null,
  contentRating: "general",
  ratingSource: "auto",
  description: null,
  isFeatured: false,
  variants: [],
  reviewStatus: "approved",
  ...over,
});

describe("productKind", () => {
  it("separates wall art and small goods from figures", () => {
    expect(productKind("【框畫預購】皇呱《夜遊月讀》裝飾畫")).toBe("decor");
    expect(productKind("【公仔周邊工作室現貨】黑白畫映 冰箱貼")).toBe("decor");
    expect(productKind("【GK預購】新世紀 黑鬍子2.0｜海賊王")).toBe("figure");
    expect(productKind("【PVC正版授權】壽屋 1/6 緒山真尋 T恤Ver.")).toBe("figure");
  });
});

describe("kind filter", () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
    await upsertListing(db, listing("【GK預購】黑鬍子雕像"));
    await upsertListing(db, listing("【框畫預購】魯夫裝飾畫"));
    await upsertListing(db, listing("兔女郎裝飾畫", { contentRating: "suggestive" }));
  });

  const names = async (params: Record<string, string>, rating: "general" | "suggestive", kind?: "decor") =>
    (await queryListingsPage(db, parseListingsParams(params, rating, kind))).items.map((i) => i.name);

  it("keeps decor out of the default figure list and in its own tab", async () => {
    expect(await names({}, "general")).toEqual(["【GK預購】黑鬍子雕像"]);
    expect(await names({}, "general", "decor")).toEqual(["【框畫預購】魯夫裝飾畫"]);
  });

  it("still finds decor when the visitor searches for it", async () => {
    expect(await names({ q: "魯夫" }, "general")).toEqual(["【框畫預購】魯夫裝飾畫"]);
  });

  it("leaves the suggestive and adult zones unsplit", async () => {
    expect(await names({}, "suggestive")).toEqual(["兔女郎裝飾畫"]);
  });

  it("counts each tab separately and keeps decor off the home page", async () => {
    expect((await getListingFacets(db, "general")).total).toBe(1);
    expect((await getListingFacets(db, "general", "decor")).total).toBe(1);
    const home = await getHomeSections(db, []);
    expect(JSON.stringify(home)).not.toContain("裝飾畫");
  });
});
