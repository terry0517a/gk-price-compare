// 各條規則「接在一起」之後的行為：價格清理接進爬蟲寫入、不收錄規則接進寫入與每晚整理、
// 同款分級一致接進每晚整理。各規則本身的測試在 pricing／rating／same-product 等檔案
import { describe, it, expect, beforeEach } from "vitest";
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import {
  applyImageReview,
  setManualRating,
  upsertListing,
  type Listing,
} from "../lib/db/client";
import { mergeDuplicates } from "../lib/listing-maintenance";
import { applyReparsedPrices, recomputeStoredPrices } from "../lib/price-reparse";
import { variantsToStore } from "../lib/pricing";
import { isExplicitChildName } from "../lib/rerate";
import { enrichAndMatch } from "../lib/scrape-runner";
import { toProductFields } from "../lib/scrapers/product-fields";
import type { ScrapedProduct } from "../lib/scrapers/types";
import { isHttpUrl } from "../lib/source-url";

const NOW = "2026-12-31T00:00:00.000Z";
// 品名就寫明是兒童角色的成人向商品
const BLOCKED_NAME = "【預購】某工作室 伊莉雅 R18 可脫";

const product = (over: Partial<ScrapedProduct>): ScrapedProduct => ({
  name: "某工作室 某角色 1/6",
  price: 150,
  stockStatus: "preorder",
  imageUrl: null,
  description: null,
  variants: null,
  ...over,
});

describe("爬蟲寫入前清掉客人專屬的版本", () => {
  const personal = { label: "需補國際運費-楊*崴全新未拆", price: 150 };

  it("價格用清掉之後的版本算，存的也是清過的", () => {
    const deposit = { label: "預購訂金(需補尾款+國際運費)", price: 1470 };
    const full = { label: "預購總價(需補國際運費)", price: 12250 };
    const fields = toProductFields(product({ variants: [deposit, full, personal] }));
    expect(fields.variants).toEqual([deposit, full]);
    expect([fields.price, fields.fullPrice, fields.depositPrice]).toEqual([12250, 12250, 1470]);
  });

  it("只剩一個一般版本就不存版本清單；只剩訂金要留著", () => {
    const full = { label: "代購總價(需補國際運費)全新未拆", price: 2950 };
    const one = toProductFields(product({ variants: [full, personal] }));
    expect(one.variants).toBeNull();
    expect(one.fullPrice).toBe(2950);

    const deposit = { label: "訂金", price: 500 };
    const kept = toProductFields(product({ price: 500, variants: [deposit, personal] }));
    expect(kept.variants).toEqual([deposit]);
    expect([kept.price, kept.fullPrice, kept.depositPrice]).toEqual([500, null, 500]);
  });

  it("全部都是客人專屬項目：不存版本，也不把某位客人的款項當成全款", () => {
    const fields = toProductFields(product({ variants: [personal, { label: "需補國際運費-王*明全新未拆", price: 300 }] }));
    expect(fields.variants).toBeNull();
    expect(fields.fullPrice).toBeNull();
  });

  it("主標價是佔位價時，不會拿客人的補款金額當售價", () => {
    const styles = [{ label: "A款", price: 3000 }, { label: "B款", price: 3500 }];
    const fields = toProductFields(product({ price: 99999, variants: [...styles, personal] }));
    expect(fields.variants).toEqual(styles);
    expect([fields.price, fields.fullPrice]).toEqual([3000, 3000]);
  });

  it("沒有客人專屬項目的原樣存", () => {
    const variants = [{ label: "A款", price: 3000 }, { label: "B款", price: 3500 }];
    expect(variantsToStore(variants)).toBe(variants);
    expect(variantsToStore(null)).toBeNull();
  });
});

describe("商品網址只收 http／https", () => {
  it("isHttpUrl", () => {
    expect(isHttpUrl("https://example.com/p/1")).toBe(true);
    expect(isHttpUrl("HTTP://example.com")).toBe(true);
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpUrl("data:text/html,x")).toBe(false);
    expect(isHttpUrl("//example.com/p")).toBe(false);
    expect(isHttpUrl("https://")).toBe(false);
  });
});

describe("資料庫", () => {
  let db: Db;
  let serial = 0;
  const make = (over: Partial<Listing> = {}): Listing => ({
    distributor: "toyer",
    name: "測試商品",
    price: 1000,
    fullPrice: 1000,
    depositPrice: null,
    currency: "TWD",
    stockStatus: "in_stock",
    sourceUrl: `https://example.com/p/${++serial}`,
    imageUrl: "https://example.com/a.jpg",
    scrapedAt: "2026-12-01T00:00:00.000Z",
    series: null,
    contentRating: "general",
    ratingSource: "auto",
    description: null,
    isFeatured: false,
    variants: null,
    reviewStatus: "approved",
    ...over,
  });
  const get = async (url: string) =>
    (
      await db.execute({
        sql: `SELECT id, name, price, content_rating AS rating, review_status AS status, image_rating AS image
              FROM listings WHERE source_url = ?`,
        args: [url],
      })
    ).rows[0];

  beforeEach(async () => {
    db = await freshDb();
  });

  it("寫入時擋掉不是 http／https 的商品網址", async () => {
    await expect(upsertListing(db, make({ sourceUrl: "javascript:alert(1)" }))).rejects.toThrow("http");
    expect((await db.execute("SELECT COUNT(*) AS n FROM listings")).rows[0].n).toBe(0);
  });

  it("品名寫明是兒童角色的成人向商品：新商品一入庫就隱藏，重抓也不會放出來", async () => {
    expect(isExplicitChildName(BLOCKED_NAME)).toBe(true);
    const listing = make({ name: BLOCKED_NAME, contentRating: "adult", reviewStatus: "approved" });
    await upsertListing(db, listing);
    expect(await get(listing.sourceUrl)).toMatchObject({ status: "hidden", image: "blocked" });
    await upsertListing(db, { ...listing, scrapedAt: NOW });
    expect(await get(listing.sourceUrl)).toMatchObject({ status: "hidden", image: "blocked" });
  });

  it("看圖判定不收錄的商品被重抓：維持隱藏（原本會照新商品的規則變回公開）", async () => {
    const listing = make({ name: "某工作室 可色色 泳裝角色", contentRating: "adult", reviewStatus: "approved" });
    await upsertListing(db, listing);
    const id = Number((await get(listing.sourceUrl)).id);
    await applyImageReview(db, { id, imageUrl: "https://example.com/a.jpg", imageRating: "blocked", scores: null, now: NOW });
    expect(await get(listing.sourceUrl)).toMatchObject({ status: "hidden" });
    await upsertListing(db, { ...listing, scrapedAt: NOW });
    expect(await get(listing.sourceUrl)).toMatchObject({ status: "hidden", image: "blocked" });
  });

  it("站長人工放行過的不自動隱藏；佔位價仍照舊隱藏", async () => {
    const listing = make({ name: "某工作室 角色" });
    await upsertListing(db, listing);
    const id = Number((await get(listing.sourceUrl)).id);
    await setManualRating(db, id, "adult");
    // 店家後來把品名改成寫明 R18 的兒童角色
    await upsertListing(db, { ...listing, name: BLOCKED_NAME, contentRating: "adult", scrapedAt: NOW });
    expect(await get(listing.sourceUrl)).toMatchObject({ status: "approved", rating: "adult" });
    await upsertListing(db, { ...listing, name: BLOCKED_NAME, price: 99999, reviewStatus: "hidden", scrapedAt: NOW });
    expect(await get(listing.sourceUrl)).toMatchObject({ status: "hidden" });
  });

  it("輪替重抓時品名改成不收錄的寫法：隱藏；人工放行過的不動", async () => {
    const auto = make({ name: "某工作室 角色甲" });
    const manual = make({ name: "某工作室 角色乙" });
    await upsertListing(db, auto);
    await upsertListing(db, manual);
    await setManualRating(db, Number((await get(manual.sourceUrl)).id), "adult");
    for (const l of [auto, manual]) {
      const id = Number((await get(l.sourceUrl)).id);
      await applyReparsedPrices(db, id, { name: BLOCKED_NAME, price: 1000, variants: null, description: null }, NOW);
    }
    expect(await get(auto.sourceUrl)).toMatchObject({ status: "hidden", image: "blocked", rating: "adult" });
    expect(await get(manual.sourceUrl)).toMatchObject({ status: "approved" });
  });

  it("每晚整理：規則上線前就在庫裡的不收錄商品會被隱藏", async () => {
    const old = make({ name: "某工作室 角色丙" });
    const kept = make({ name: "某工作室 角色丁" });
    await upsertListing(db, old);
    await upsertListing(db, kept);
    await setManualRating(db, Number((await get(kept.sourceUrl)).id), "adult");
    // 模擬舊資料：繞過寫入時的檢查
    await db.execute({ sql: "UPDATE listings SET name = ?", args: [BLOCKED_NAME] });

    const result = await enrichAndMatch(db);
    expect(result.blockedHidden).toBe(1);
    expect(await get(old.sourceUrl)).toMatchObject({ status: "hidden", image: "blocked", rating: "adult" });
    expect(await get(kept.sourceUrl)).toMatchObject({ status: "approved" });
    // 重跑不會再算一次
    expect((await enrichAndMatch(db)).blockedHidden).toBe(0);
  });

  it("每晚整理：同一件商品在別家的分級較嚴，這一家跟著調高", async () => {
    const strict = make({ distributor: "kytoyscollection", name: "【海外現貨】抽象 002 卡卡西阿尼 火影忍者 間諜家家酒" });
    const loose = make({ distributor: "toyer", name: "【預購】抽象 002 卡卡西阿尼 火影忍者" });
    await upsertListing(db, strict);
    await upsertListing(db, loose);
    const review = async (l: Listing, imageRating: "general" | "suggestive", scores: string) =>
      applyImageReview(db, { id: Number((await get(l.sourceUrl)).id), imageUrl: "https://example.com/a.jpg", imageRating, scores, now: NOW });
    await review(strict, "suggestive", '{"v":2,"r":[0.01,0.5,0.3,0],"t":{}}');
    await review(loose, "general", '{"v":2,"r":[0.9,0.1,0,0],"t":{}}');
    expect(await get(loose.sourceUrl)).toMatchObject({ rating: "general" });

    const result = await enrichAndMatch(db);
    expect(result.ratingsRaised).toBe(1);
    expect(await get(loose.sourceUrl)).toMatchObject({ rating: "suggestive", status: "approved" });
    // 隔天再整理不會還原，也不會重複計算
    expect((await enrichAndMatch(db)).ratingsRaised).toBe(0);
    expect(await get(loose.sourceUrl)).toMatchObject({ rating: "suggestive" });
  });

  it("重算既有價格：全款不明時標價放訂金，和新抓時一致", async () => {
    const listing = make({ price: 9999999, fullPrice: null, variants: [{ label: "訂金", price: 500 }, { label: "訂金(含運)", price: 600 }] });
    await upsertListing(db, listing);
    await db.execute("UPDATE listings SET price = 4320, price_parsed_at = NULL");
    await recomputeStoredPrices(db, { apply: true, now: NOW });
    expect(await get(listing.sourceUrl)).toMatchObject({ price: 500 });
  });
});

describe("合併重複收錄", () => {
  const row = (over: Record<string, string | number | null>) => ({
    id: 1, name: "x", price: 1, currency: "TWD", stock_status: "in_stock", image_url: "https://e/a.jpg",
    scraped_at: "2026-12-01T00:00:00.000Z", series: null, description: null, variants_json: null, full_price: 1,
    deposit_price: null, price_parsed_at: null, fail_count: 0, last_checked_at: null, image_rating: null,
    image_reviewed_at: null, image_review_url: null, image_scores: null, rating_source: "auto",
    content_rating: "general", review_status: "approved", is_featured: 0, first_seen_at: null,
    ...over,
  });

  it("不收錄的商品合併後照樣隱藏；站長人工放行過的不動", () => {
    const blocked = row({
      id: 1, image_rating: "blocked", image_reviewed_at: "2026-12-02T00:00:00.000Z", image_review_url: "https://e/a.jpg",
      content_rating: "adult", review_status: "hidden",
    });
    const fresh = row({ id: 2, scraped_at: "2026-12-20T00:00:00.000Z", content_rating: "adult" });
    expect(mergeDuplicates([blocked, fresh])).toMatchObject({ review_status: "hidden", image_rating: "blocked" });
    const allowed = { ...blocked, rating_source: "manual", review_status: "approved" };
    expect(mergeDuplicates([allowed, fresh])).toMatchObject({ review_status: "approved" });
  });
});
