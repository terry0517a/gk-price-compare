import { describe, it, expect, beforeEach } from "vitest";
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import {
  upsertListing,
  selectImageReviewQueue,
  countImageReviewQueue,
  applyImageReview,
  approveImagelessPending,
  markImageReviewFailed,
  applyReviewBatch,
  type Listing,
} from "../lib/db/client";
import { rateImage, stricterRating, type ImageScores } from "../lib/image-review";
import { enrichAndMatch } from "../lib/scrape-runner";

const scores = (o: Partial<ImageScores>): ImageScores => ({
  general: 0.9, sensitive: 0.1, questionable: 0, explicit: 0, tags: {}, ...o,
});

describe("rateImage", () => {
  it("keeps ordinary figures general", () => {
    expect(rateImage(scores({}))).toBe("general");
    expect(rateImage(scores({ questionable: 0.04, explicit: 0.01 }))).toBe("general");
  });

  it("sends underwear / swimsuit level images to suggestive", () => {
    expect(rateImage(scores({ questionable: 0.07 }))).toBe("suggestive");
    expect(rateImage(scores({ questionable: 0.6, explicit: 0.05 }))).toBe("suggestive");
  });

  it("sends explicit images to adult", () => {
    expect(rateImage(scores({ explicit: 0.3 }))).toBe("adult");
    expect(rateImage(scores({ questionable: 0.4, tags: { nipples: 0.6 } }))).toBe("adult");
    expect(rateImage(scores({ questionable: 0.92, tags: { nude: 0.7 } }))).toBe("adult");
    // 高度可疑但沒有露點標籤：性感系，不是 18+
    expect(rateImage(scores({ questionable: 0.92 }))).toBe("suggestive");
  });
});

describe("stricterRating", () => {
  it("never downgrades", () => {
    expect(stricterRating("adult", "general")).toBe("adult");
    expect(stricterRating("general", "suggestive")).toBe("suggestive");
    expect(stricterRating("suggestive", "adult")).toBe("adult");
    expect(stricterRating("suggestive", null)).toBe("suggestive");
  });
});

const make = (o: Partial<Listing>): Listing => ({
  distributor: "toystation", name: "某工作室 魯夫 海賊王", price: 5000, fullPrice: 5000, depositPrice: null,
  currency: "TWD", stockStatus: "preorder", sourceUrl: `https://e.com/${Math.random()}`,
  imageUrl: "https://e.com/a.jpg", scrapedAt: "2026-12-01T00:00:00.000Z", series: null,
  contentRating: "general", ratingSource: "auto", description: null, isFeatured: false,
  variants: null, reviewStatus: "pending", ...o,
});

const NOW = "2026-12-29T00:00:00.000Z";

describe("image review in the database", () => {
  let db: Db;
  const row = async (name: string) =>
    (await db.execute({ sql: `SELECT id, content_rating AS rating, review_status AS status, image_rating AS image,
                                     group_lead_id AS lead FROM listings WHERE name = ?`, args: [name] })).rows[0];

  beforeEach(async () => {
    db = await freshDb();
  });

  it("queues unreviewed images, pending first, and skips hidden and imageless ones", async () => {
    await upsertListing(db, make({ name: "公開", reviewStatus: "approved" }));
    await upsertListing(db, make({ name: "待審" }));
    await upsertListing(db, make({ name: "隱藏", reviewStatus: "hidden" }));
    await upsertListing(db, make({ name: "沒圖", imageUrl: null }));
    const queue = await selectImageReviewQueue(db, 10);
    expect(queue.map((q) => q.reviewStatus)).toEqual(["pending", "approved"]);
    expect(await countImageReviewQueue(db)).toBe(2);
  });

  it("approves a pending item and applies the stricter rating", async () => {
    await upsertListing(db, make({ name: "乾淨" }));
    await upsertListing(db, make({ name: "露點" }));
    await upsertListing(db, make({ name: "名稱寫明 R18", contentRating: "adult" }));
    for (const [name, imageRating] of [["乾淨", "general"], ["露點", "adult"], ["名稱寫明 R18", "general"]] as const) {
      const r = await row(name);
      await applyImageReview(db, { id: Number(r.id), imageUrl: "https://e.com/a.jpg", imageRating, scores: null, now: NOW });
    }
    expect(await row("乾淨")).toMatchObject({ rating: "general", status: "approved", image: "general" });
    expect(await row("露點")).toMatchObject({ rating: "adult", status: "approved", image: "adult" });
    // 圖片乾淨不會讓名稱判定的 18+ 降級
    expect(await row("名稱寫明 R18")).toMatchObject({ rating: "adult", status: "approved" });
    expect(await countImageReviewQueue(db)).toBe(0);
  });

  it("re-rates an already public item without touching manual decisions", async () => {
    await upsertListing(db, make({ name: "已公開", reviewStatus: "approved" }));
    await upsertListing(db, make({ name: "人工下架" }));
    const taken = await row("人工下架");
    await applyReviewBatch(db, [Number(taken.id)], "hide");
    for (const name of ["已公開", "人工下架"]) {
      const r = await row(name);
      await applyImageReview(db, { id: Number(r.id), imageUrl: "https://e.com/a.jpg", imageRating: "suggestive", scores: null, now: NOW });
    }
    expect(await row("已公開")).toMatchObject({ rating: "suggestive", status: "approved" });
    // 人工下架的：分級不動、也不會被放回去
    expect(await row("人工下架")).toMatchObject({ rating: "general", status: "pending", image: "suggestive" });
  });

  it("queues the item again when the shop swaps the image", async () => {
    const listing = make({ name: "換圖", reviewStatus: "approved" });
    await upsertListing(db, listing);
    const r = await row("換圖");
    await applyImageReview(db, { id: Number(r.id), imageUrl: "https://e.com/a.jpg", imageRating: "general", scores: null, now: NOW });
    expect(await countImageReviewQueue(db)).toBe(0);
    await upsertListing(db, { ...listing, imageUrl: "https://e.com/new.jpg" });
    expect(await countImageReviewQueue(db)).toBe(1);
  });

  it("keeps the image-based rating when the item is scraped again", async () => {
    const listing = make({ name: "重抓", reviewStatus: "approved" });
    await upsertListing(db, listing);
    const r = await row("重抓");
    await applyImageReview(db, { id: Number(r.id), imageUrl: "https://e.com/a.jpg", imageRating: "adult", scores: null, now: NOW });
    await upsertListing(db, { ...listing, price: 6000 });
    expect(await row("重抓")).toMatchObject({ rating: "adult" });
    await enrichAndMatch(db);
    expect(await row("重抓")).toMatchObject({ rating: "adult" });
  });

  it("treats a missing image as nothing to review, and pushes failures to the back", async () => {
    await upsertListing(db, make({ name: "圖片 404" }));
    await upsertListing(db, make({ name: "逾時" }));
    await upsertListing(db, make({ name: "還沒看" }));
    const gone = await row("圖片 404");
    await applyImageReview(db, { id: Number(gone.id), imageUrl: "https://e.com/a.jpg", imageRating: null, scores: null, now: NOW });
    expect(await row("圖片 404")).toMatchObject({ rating: "general", status: "approved", image: null });
    const failed = await row("逾時");
    await markImageReviewFailed(db, Number(failed.id), NOW);
    expect(await row("逾時")).toMatchObject({ status: "pending" });
    const queue = await selectImageReviewQueue(db, 10);
    expect(queue.map((q) => q.id)).toEqual([Number((await row("還沒看")).id), Number(failed.id)]);
  });

  it("approves pending items that have no image at all", async () => {
    await upsertListing(db, make({ name: "沒圖", imageUrl: null }));
    await upsertListing(db, make({ name: "有圖" }));
    expect(await approveImagelessPending(db)).toBe(1);
    expect(await row("沒圖")).toMatchObject({ status: "approved" });
    expect(await row("有圖")).toMatchObject({ status: "pending" });
  });

  it("no longer approves by studio reputation: unreviewed items stay pending", async () => {
    for (let i = 0; i < 8; i++) {
      await upsertListing(db, make({ name: `好工作室 角色${i} 海賊王`, reviewStatus: "approved" }));
    }
    await upsertListing(db, make({ name: "好工作室 新角色 海賊王" }));
    await enrichAndMatch(db);
    expect(await row("好工作室 新角色 海賊王")).toMatchObject({ status: "pending" });
  });
});

describe("吉Toys product title", () => {
  const page = (ldName: string, h1: string) => `<html><head>
    <script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: ldName, image: "https://e.com/a.jpg", offers: { price: "9200", availability: "https://schema.org/InStock" } })}</script>
    </head><body><h1 class="product-title">${h1}</h1></body></html>`;

  it("uses the page heading when the structured name is a list of search tags", async () => {
    const { parseProductPage } = await import("../lib/scrapers/jigk");
    const product = parseProductPage(page("火影忍者,正版授權,X1art,鳴人", "【預購】X1Art正版授權 漩渦鳴人·六道仙人模式 火影忍者"));
    expect(product.name).toBe("【預購】X1Art正版授權 漩渦鳴人·六道仙人模式 火影忍者");
    expect(product.stockStatus).toBe("preorder");
  });

  it("marks titles that say sold out as sold out even when the shop still lists stock", async () => {
    const { parseProductPage } = await import("../lib/scrapers/jigk");
    const product = parseProductPage(page("火影忍者,鳴人", "【售罄展示有需要請私客服】X1Art 漩渦鳴人 火影忍者"));
    expect(product.stockStatus).toBe("sold_out");
  });
});

describe("small fixes", () => {
  it("counts real versions, not payment options", async () => {
    const { versionCount } = await import("../lib/pricing");
    expect(versionCount([{ label: "訂金" }, { label: "全款" }])).toBe(0);
    expect(versionCount([{ label: "1/6比例版, 訂金" }, { label: "1/6比例版, 全款" }, { label: "1/4比例版, 全款" }])).toBe(2);
    expect(versionCount([{ label: "普通版 全款" }, { label: "豪華版 全款" }, { label: "補國際運費" }])).toBe(2);
    expect(versionCount(null)).toBe(0);
  });

  it("sorts by full price and puts unknown full prices last", async () => {
    const db = await freshDb();
    const { queryListingsPage } = await import("../lib/db/client");
    await upsertListing(db, make({ name: "貴 A 海賊王", reviewStatus: "approved", price: 9000, fullPrice: 9000 }));
    await upsertListing(db, make({ name: "便宜 B 火影", reviewStatus: "approved", price: 3000, fullPrice: 3000 }));
    await upsertListing(db, make({ name: "只有訂金 C 死神", reviewStatus: "approved", price: 500, fullPrice: null, depositPrice: 500 }));
    const names = async (sort: "price_asc" | "price_desc") =>
      (await queryListingsPage(db, { contentRating: "general", q: "", distributor: "", stock: "", series: "", sort, limit: 10, offset: 0, includeUnavailable: false })).items.map((l) => l.name[0]);
    expect(await names("price_asc")).toEqual(["便", "貴", "只"]);
    expect(await names("price_desc")).toEqual(["貴", "便", "只"]);
  });

  it("does not repeat the same product in the featured row", async () => {
    const db = await freshDb();
    const { getHomeSections } = await import("../lib/db/client");
    await upsertListing(db, make({ name: "【現貨】獵人 尼特羅vs梅路艾姆 X 石油場 正版授權", reviewStatus: "approved", isFeatured: true }));
    await upsertListing(db, make({ name: "【現貨】石油場 獵人 尼特羅vs梅路艾姆 正版授權", reviewStatus: "approved", isFeatured: true }));
    await upsertListing(db, make({ name: "【現貨】進擊的巨人 艾連vs萊納 X 石油場", reviewStatus: "approved", isFeatured: true }));
    const { featured } = await getHomeSections(db, []);
    expect(featured).toHaveLength(2);
  });
});
