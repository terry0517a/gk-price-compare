import { describe, it, expect, beforeEach } from "vitest";
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import { getBackfillSkippedUrls, markBackfillSkipped } from "../lib/db/client";

describe("backfill skipped urls", () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
  });

  it("remembers urls the backfill decided not to store", async () => {
    await markBackfillSkipped(db, "notwogk", "https://e.com/balance-1");
    await markBackfillSkipped(db, "notwogk", "https://e.com/balance-1");
    expect(await getBackfillSkippedUrls(db)).toEqual(new Set(["https://e.com/balance-1"]));
  });

  it("forgets them after 90 days so a renamed page gets another look", async () => {
    await markBackfillSkipped(db, "notwogk", "https://e.com/old");
    await db.execute({
      sql: "UPDATE backfill_skipped SET skipped_at = :t",
      args: { t: new Date(Date.now() - 91 * 86400_000).toISOString() },
    });
    expect((await getBackfillSkippedUrls(db)).size).toBe(0);
  });
});

import { isPrivateOrderListing, isUnlistable } from "../lib/pricing";
import { usableImageUrl } from "../lib/db/client";
import { parseProductPage } from "../lib/scrapers/kytoyscollection";

describe("private order pages", () => {
  it("flags one-customer order pages and test pages", () => {
    expect(isPrivateOrderListing("代購 DM 寶可夢冰淇淋 卡比獸 客戶 王小明專屬")).toBe(true);
    expect(isPrivateOrderListing('代購 洛姬工作室 真紅眼黑龍 顧客"王小明"專屬')).toBe(true);
    expect(isPrivateOrderListing("〘 代購 〙 專人專拍")).toBe(true);
    expect(isPrivateOrderListing("測試用品")).toBe(true);
    expect(isUnlistable("【補款】某商品")).toBe(true);
  });

  it("leaves real products whose name merely contains 專屬", () => {
    expect(isPrivateOrderListing("皇呱《花之冠明日香》二號機專屬駕駛員裝飾畫")).toBe(false);
    expect(isPrivateOrderListing("【VIP專屬】G5 WCF白星公主 No.400紀念款")).toBe(false);
    expect(isPrivateOrderListing("FWS方文社 1/6 你的專屬秘書 調月莉音")).toBe(false);
  });
});

describe("usableImageUrl", () => {
  it("treats the shop placeholder and relative paths as no image", () => {
    expect(usableImageUrl("/assets/images/products/no_image.png")).toBeNull();
    expect(usableImageUrl("https://cdn.example.com/no_image.png")).toBeNull();
    expect(usableImageUrl("")).toBeNull();
    expect(usableImageUrl("https://cdn.example.com/a.jpg")).toBe("https://cdn.example.com/a.jpg");
  });
});

describe("EasyStore image fallback", () => {
  it("uses og:image when the first variant has no picture", () => {
    const html = `<html><head><meta property="og:image" content="https://cdn.example.com/main.jpg"></head><body>
      <script>var x = { product: {"name":"測試雕像","available":true,"price":"100.0","variants":[{"title":"全款","price":10000}]} };</script></body></html>`;
    expect(parseProductPage(html).imageUrl).toBe("https://cdn.example.com/main.jpg");
  });
});
