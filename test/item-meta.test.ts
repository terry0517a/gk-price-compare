import { describe, it, expect } from "vitest";
import { buildItemMetadata, freshness } from "../app/item/[id]/item-meta";
import { SITE_URL, SHARE_IMAGE } from "../app/site";

const listing = {
  id: 7,
  name: "【現貨】LD 工作室 皮卡丘 雕像",
  distributor: "toyer",
  imageUrl: "https://example.com/a.jpg",
  stockStatus: "in_stock" as const,
  contentRating: "general" as const,
  price: 1200,
  fullPrice: 1200,
  depositPrice: null,
  variants: null,
};

describe("商品頁 metadata", () => {
  it("一般商品：標題、描述、canonical、含商品圖的分享標籤", () => {
    const m = buildItemMetadata(listing);
    expect(m.title).toBe("LD 工作室 皮卡丘 雕像｜GK 比價");
    expect(m.description).toContain("NT$ 1,200");
    expect(m.alternates?.canonical).toBe("/item/7");
    expect(m.robots).toBeUndefined();
    expect(m.openGraph?.images).toEqual(["https://example.com/a.jpg"]);
    expect(SITE_URL).toBe("https://gk-price-compare.vercel.app");
  });

  it("沒有商品圖時用本站分享圖", () => {
    expect(buildItemMetadata({ ...listing, imageUrl: null }).openGraph?.images).toEqual([SHARE_IMAGE]);
  });

  it("只標訂金時描述要寫訂金", () => {
    const m = buildItemMetadata({ ...listing, fullPrice: null, depositPrice: 500 });
    expect(m.description).toContain("訂金 NT$ 500");
  });

  for (const [rating, title] of [
    ["adult", "18+ 商品｜GK 比價"],
    ["suggestive", "性感系商品｜GK 比價"],
  ] as const) {
    it(`${rating}：不收錄，也不透露品名與商品圖`, () => {
      const m = buildItemMetadata({ ...listing, contentRating: rating });
      expect(m.robots).toEqual({ index: false, follow: false });
      expect(m.title).toBe(title);
      expect(m.alternates).toBeUndefined();
      const json = JSON.stringify(m);
      expect(json).not.toContain("皮卡丘");
      expect(json).not.toContain("example.com");
      expect(m.openGraph?.images).toEqual([SHARE_IMAGE]);
    });
  }
});

describe("資料多久前更新", () => {
  const now = Date.parse("2026-12-31T00:00:00Z");
  const ago = (days: number) => new Date(now - days * 86400000).toISOString();

  it("不到一天、N 天前", () => {
    expect(freshness(ago(0.5), now)).toEqual({ text: "今天更新", stale: false });
    expect(freshness(ago(3.2), now)).toEqual({ text: "3 天前更新", stale: false });
  });

  it("超過 30 天才提醒", () => {
    expect(freshness(ago(30.5), now).stale).toBe(false);
    expect(freshness(ago(31), now).stale).toBe(true);
  });
});
