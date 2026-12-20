import { describe, it, expect } from "vitest";
import { freshDb } from "./db/helpers";
import {
  upsertListing,
  getAllListings,
  getMatchesForListing,
  getListingById,
  setManualRating,
  type Listing,
} from "../lib/db/client";
import { enrichAndMatch, reviewStatusFor } from "../lib/scrape-runner";

function listing(distributor: string, name: string): Listing {
  return {
    distributor,
    name,
    price: 1000,
    fullPrice: 1000,
    depositPrice: null,
    currency: "TWD",
    stockStatus: "in_stock",
    sourceUrl: `https://example.com/${distributor}/${encodeURIComponent(name)}`,
    imageUrl: null,
    scrapedAt: "2026-10-08T00:00:00.000Z",
    series: null,
    contentRating: "general" as const,
    ratingSource: "auto" as const,
    description: null,
    isFeatured: false,
    variants: null,
    reviewStatus: "approved" as const,
  };
}

describe("enrichAndMatch", () => {
  it("fills series/is_adult and rebuilds matches", async () => {
    const db = await freshDb();
    await upsertListing(db, listing("kytoyscollection", "【海外現貨】抽象 002 卡卡西阿尼 火影忍者 間諜家家酒"));
    await upsertListing(db, listing("toyer", "【預購】抽象 002 卡卡西阿尼 火影忍者"));
    await upsertListing(db, listing("toystation", "【可動預購】可色色 ROSEIDOL ROSE005"));

    const result = await enrichAndMatch(db);
    expect(result.enriched).toBe(3);
    expect(result.matchPairs).toBeGreaterThanOrEqual(2);

    const rows = await getAllListings(db);
    const kakashi = rows.find((r) => r.distributor === "kytoyscollection")!;
    const adult = rows.find((r) => r.distributor === "toystation")!;
    expect(kakashi.series).toBe("火影忍者");
    expect(adult.contentRating).toBe("adult");

    const matches = await getMatchesForListing(db, kakashi.id);
    expect(matches.some((m) => m.distributor === "toyer")).toBe(true);
  });

  it("never overwrites a manual rating", async () => {
    const db = await freshDb();
    // 名稱看起來無害（自動分級會判 general），但人工已標為性感系
    await upsertListing(db, listing("toyer", "【預購】某工作室 1/6 角色雕像"));
    const [row] = await getAllListings(db);
    await setManualRating(db, row.id, "suggestive");

    await enrichAndMatch(db);

    const after = await getListingById(db, row.id);
    expect(after?.contentRating).toBe("suggestive");
    expect(after?.ratingSource).toBe("manual");
  });
});

describe("reviewStatusFor — 新商品該不該先隱藏", () => {
  it("一般分級的新商品一律待審（人工看圖才放行）", () => {
    expect(reviewStatusFor("general")).toBe("pending");
  });

  it("關鍵字判為性感系仍須人工確認——可能其實是全裸，會落在較寬鬆的閘門後", () => {
    expect(reviewStatusFor("suggestive")).toBe("pending");
  });

  it("關鍵字判為 18+ 直接進最嚴格的專區，無低估風險", () => {
    expect(reviewStatusFor("adult")).toBe("approved");
  });
});
