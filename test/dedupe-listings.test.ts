import { beforeEach, describe, expect, it } from "vitest";
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import { getAllListings, getKnownSourceUrls, upsertListing, type Listing } from "../lib/db/client";
import { applyDedupe, applyStockFixes, mergeDuplicates, planDedupe, readDedupePlan, readStockFixes } from "../lib/listing-maintenance";
import { selectRescrapeBatch } from "../lib/price-reparse";
import { enrichAndMatch } from "../lib/scrape-runner";
import { normalizeSourceUrl } from "../lib/source-url";

const BASE = "https://www.toyer-gk.com/products/";
const RAW = `${BASE}∞-rukawa-kaede`;
const ENCODED = `${BASE}%E2%88%9E-rukawa-kaede`;

function listing(o: Partial<Listing> = {}): Listing {
  return {
    distributor: "toyer", name: "【預購】流川楓 灌籃高手", price: 5000, fullPrice: 5000, depositPrice: null,
    currency: "TWD", stockStatus: "preorder", sourceUrl: RAW, imageUrl: "https://e.com/a.jpg",
    scrapedAt: "2026-10-29T00:00:00.000Z", series: null, contentRating: "general", ratingSource: "auto",
    description: null, isFeatured: false, variants: null, reviewStatus: "approved", ...o,
  };
}

describe("dedupe", () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
  });

  // 模擬統一寫法之前留下的資料：直接把網址改成店家當時給的樣子
  async function legacy(o: Partial<Listing>, url: string): Promise<number> {
    await upsertListing(db, listing({ ...o, sourceUrl: `${BASE}tmp` }));
    const { rows } = await db.execute({ sql: "UPDATE listings SET source_url = ? WHERE source_url = ? RETURNING id", args: [url, `${BASE}tmp`] });
    return Number(rows[0].id);
  }
  const row = async (id: number) => (await db.execute({ sql: "SELECT * FROM listings WHERE id = ?", args: [id] })).rows[0];

  it("寫入時就統一網址：同一頁換個寫法不會多一筆", async () => {
    await upsertListing(db, listing({ sourceUrl: RAW }));
    await upsertListing(db, listing({ sourceUrl: ENCODED, price: 4800 }));
    const rows = await getAllListings(db);
    expect(rows.map((r) => [r.sourceUrl, r.price])).toEqual([[RAW, 4800]]);
  });

  it("保留編號小的、併入較新的資料；重複列隱藏、不再重抓也不會被重新收錄", async () => {
    const old = await legacy({ isFeatured: true }, RAW);
    const dup = await legacy({ price: 4500, fullPrice: 4500, stockStatus: "sold_out", scrapedAt: "2026-12-28T00:00:00.000Z" }, ENCODED);
    await db.execute({ sql: "UPDATE listings SET group_lead_id = ?", args: [dup] });

    await applyDedupe(db, await readDedupePlan(db));

    expect(await row(old)).toMatchObject({
      source_url: RAW, price: 4500, stock_status: "sold_out", scraped_at: "2026-12-28T00:00:00.000Z",
      first_seen_at: "2026-10-29T00:00:00.000Z", review_status: "approved", is_featured: 1, group_lead_id: null, duplicate_of: null,
    });
    expect(await row(dup)).toMatchObject({ review_status: "hidden", duplicate_of: old, group_lead_id: null });
    expect((await selectRescrapeBatch(db, "toyer", 10, new Date("2027-06-01"))).map((t) => t.id)).toEqual([old]);
    expect((await getKnownSourceUrls(db)).has(normalizeSourceUrl(ENCODED))).toBe(true);

    // 之後又抓到同一頁：更新保留列，重複列維持隱藏
    await upsertListing(db, listing({ sourceUrl: ENCODED, price: 4300 }));
    expect((await getAllListings(db)).length).toBe(2);
    expect((await row(old)).price).toBe(4300);
    expect((await row(dup)).review_status).toBe("hidden");
    // 重跑無事可做
    expect(await readDedupePlan(db)).toEqual({ groups: [], renames: [] });
  });

  it("較新的那筆已經占著統一寫法的網址時也能對調（SCC、夢迴玩物）", async () => {
    const scc = { distributor: "scctoys" };
    const old = await legacy(scc, "https://www.scctoys.com.tw/zh-hant/products/a29826");
    const dup = await legacy(scc, "https://www.scctoys.com.tw/products/a29826");
    const alone = await legacy(scc, "https://www.scctoys.com.tw/zh-hant/products/a1");
    await applyDedupe(db, await readDedupePlan(db));
    expect((await row(old)).source_url).toBe("https://www.scctoys.com.tw/products/a29826");
    expect((await row(dup)).duplicate_of).toBe(old);
    expect((await row(alone)).source_url).toBe("https://www.scctoys.com.tw/products/a1");
  });

  it("重複列不參與同款配對", async () => {
    const name = "【預購】抽象 002 卡卡西阿尼 火影忍者";
    const old = await legacy({ name }, RAW);
    await legacy({ name }, ENCODED);
    const other = await legacy({ name, distributor: "toystation" }, "https://www.toystation.com.tw/products/1");
    await applyDedupe(db, await readDedupePlan(db));
    await enrichAndMatch(db);
    const { rows } = await db.execute("SELECT DISTINCT listing_id FROM listing_matches ORDER BY 1");
    expect(rows.map((r) => Number(r.listing_id))).toEqual([old, other]);
  });

  it("不同店家的相同路徑不算重複", () => {
    const rows = [
      { id: 1, distributor: "a", sourceUrl: "https://a.com/products/x" },
      { id: 2, distributor: "b", sourceUrl: "https://b.com/products/x" },
    ];
    expect(planDedupe(rows)).toEqual({ groups: [], renames: [] });
  });

  it("人工分級、看圖結果與隱藏狀態的合併規則", () => {
    const r = (o: object) => ({
      id: 1, name: "x", image_url: "a.jpg", scraped_at: "2026-10-01", rating_source: "auto", content_rating: "general",
      review_status: "approved", is_featured: 0, first_seen_at: "2026-10-01", image_reviewed_at: null, image_review_url: null,
      image_rating: null, image_scores: null, ...o,
    });
    // 自動分級取較嚴格的
    expect(mergeDuplicates([r({}), r({ content_rating: "suggestive" })]).content_rating).toBe("suggestive");
    // 人工決定（下架）優先
    expect(mergeDuplicates([r({ rating_source: "manual", review_status: "pending" }), r({ content_rating: "adult" })])).toMatchObject({
      rating_source: "manual", review_status: "pending", content_rating: "general",
    });
    // 保留列因為沒有真實價格而隱藏，新的那列有價格了
    expect(mergeDuplicates([r({ review_status: "hidden" }), r({ scraped_at: "2026-12-01" })]).review_status).toBe("approved");
    // 換了圖：看圖結果跟著看過那張圖的列走
    const seen = r({ scraped_at: "2026-12-01", image_url: "b.jpg", image_reviewed_at: "2026-12-02", image_review_url: "b.jpg", image_rating: "suggestive" });
    expect(mergeDuplicates([r({}), seen])).toMatchObject({ image_url: "b.jpg", image_rating: "suggestive" });
    // 待審的要能重新排進看圖佇列
    const pending = { review_status: "pending", image_reviewed_at: "2026-12-02", image_review_url: "a.jpg" };
    expect(mergeDuplicates([r(pending), r(pending)]).image_reviewed_at).toBeNull();
  });
});

describe("既有商品的庫存修正", () => {
  it("品名寫明買不到 → 售完；預購標成現貨 → 預購；重跑無事可做", async () => {
    const db = await freshDb();
    const add = (name: string, stockStatus: Listing["stockStatus"]) =>
      upsertListing(db, listing({ name, stockStatus, sourceUrl: `${BASE}${encodeURIComponent(name)}` }));
    await add("【已結單需要請洽客服】A", "preorder");
    await add("【預購】B", "in_stock");
    await add("【現貨】C", "in_stock");
    await add("【預購】D 隨時結單", "preorder");
    const fixes = await readStockFixes(db);
    expect(fixes.map((f) => [f.name, f.to])).toEqual([["【已結單需要請洽客服】A", "sold_out"], ["【預購】B", "preorder"]]);
    await applyStockFixes(db, fixes);
    expect(await readStockFixes(db)).toEqual([]);
  });
});
