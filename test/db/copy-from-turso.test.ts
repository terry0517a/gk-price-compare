import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { copyAll } from "../../scripts/lib/copy-from-turso";
import {
  createDb,
  getAllListings,
  getListingById,
  getPriceHistory,
  insertFeedback,
  listFeedback,
  upsertListing,
} from "../../lib/db/client";

// 舊 Turso 資料庫的結構（含早期遺留、已不再使用的 is_adult 欄位）
const OLD_SCHEMA = `
CREATE TABLE listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, distributor TEXT NOT NULL, name TEXT NOT NULL,
  price REAL NOT NULL, currency TEXT NOT NULL DEFAULT 'TWD', stock_status TEXT NOT NULL,
  source_url TEXT NOT NULL, image_url TEXT, scraped_at TEXT NOT NULL, series TEXT,
  is_adult INTEGER NOT NULL DEFAULT 0,
  content_rating TEXT NOT NULL DEFAULT 'general', rating_source TEXT NOT NULL DEFAULT 'auto',
  description TEXT, is_featured INTEGER NOT NULL DEFAULT 0, variants_json TEXT,
  review_status TEXT NOT NULL DEFAULT 'approved', UNIQUE(distributor, source_url));
CREATE TABLE listing_matches (listing_id INTEGER NOT NULL, matched_listing_id INTEGER NOT NULL,
  score REAL NOT NULL, PRIMARY KEY (listing_id, matched_listing_id));
CREATE TABLE feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT NOT NULL, contact TEXT,
  category TEXT NOT NULL DEFAULT 'issue', created_at TEXT NOT NULL);
CREATE TABLE price_history (id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id INTEGER NOT NULL,
  price REAL NOT NULL, stock_status TEXT NOT NULL, recorded_at TEXT NOT NULL);
CREATE TABLE backfill_progress (distributor TEXT PRIMARY KEY, site_total INTEGER NOT NULL, updated_at TEXT NOT NULL);
`;

async function oldDatabase() {
  const source = createClient({ url: ":memory:" });
  await source.executeMultiple(OLD_SCHEMA);
  // 1200 件：超過一次搬的 500 列，確認分批接續沒有漏
  for (let start = 0; start < 1200; start += 300) {
    await source.batch(
      Array.from({ length: 300 }, (_, i) => {
        const n = start + i + 1;
        return {
          sql: `INSERT INTO listings (id, distributor, name, price, stock_status, source_url, scraped_at,
                  content_rating, rating_source, description, is_featured, variants_json, review_status)
                VALUES (?, 'toyer', ?, ?, 'preorder', ?, '2026-11-01T00:00:00.000Z', ?, ?, ?, ?, ?, ?)`,
          // id 刻意不連續（×3），模擬刪過資料的舊庫
          args: [
            n * 3, `商品 ${n}`, 1000.5 + n, `https://example.com/p/${n}`,
            n === 1 ? "adult" : "general", n === 1 ? "manual" : "auto",
            n === 2 ? "比例：1/6\n材質：樹脂" : null, n === 3 ? 1 : 0,
            n === 4 ? JSON.stringify([{ label: "訂金", price: 500 }]) : null,
            n === 5 ? "pending" : "approved",
          ],
        };
      }),
      "write",
    );
  }
  await source.batch(
    [
      "INSERT INTO listing_matches VALUES (3, 6, 0.8), (6, 3, 0.8)",
      "INSERT INTO feedback (id, message, contact, category, created_at) VALUES (7, '想合作', 'a@example.com', 'partnership', '2026-11-02T00:00:00.000Z')",
      "INSERT INTO price_history (id, listing_id, price, stock_status, recorded_at) VALUES (40, 3, 1000, 'preorder', '2026-11-01T00:00:00.000Z'), (41, 3, 1200, 'in_stock', '2026-11-05T00:00:00.000Z')",
      "INSERT INTO backfill_progress VALUES ('toyer', 26000, '2026-11-08T00:00:00.000Z')",
    ],
    "write",
  );
  return source;
}

describe("copyAll (Turso → PostgreSQL)", () => {
  it("copies every table, keeps ids and manual decisions, and can be re-run", async () => {
    const source = await oldDatabase();
    const target = await createDb(process.env.TEST_DATABASE_URL ?? "pglite:memory");
    await target.executeMultiple(
      "TRUNCATE listings, listing_matches, feedback, price_history, backfill_progress RESTART IDENTITY",
    );

    const expected = [
      { table: "listings", source: 1200, target: 1200 },
      { table: "listing_matches", source: 2, target: 2 },
      { table: "feedback", source: 1, target: 1 },
      { table: "price_history", source: 2, target: 2 },
      { table: "backfill_progress", source: 1, target: 1 },
    ];
    expect(await copyAll(source, target)).toEqual(expected);
    // 重跑不會重複也不會出錯
    expect(await copyAll(source, target)).toEqual(expected);

    const first = await getListingById(target, 3);
    expect(first).toMatchObject({
      name: "商品 1", price: 1001.5, contentRating: "adult", ratingSource: "manual", reviewStatus: "approved",
    });
    expect((await getListingById(target, 6))?.description).toBe("比例：1/6\n材質：樹脂");
    expect((await getListingById(target, 9))?.isFeatured).toBe(true);
    expect((await getListingById(target, 12))?.variants).toEqual([{ label: "訂金", price: 500 }]);
    expect((await getListingById(target, 15))?.reviewStatus).toBe("pending");
    // 舊快照多半是訂金價：搬過來標成 legacy，不畫進走勢圖
    const history = await target.execute("SELECT price, basis FROM price_history WHERE listing_id = 3 ORDER BY id");
    expect(history.rows.map((h) => [Number(h.price), h.basis])).toEqual([[1000, "legacy"], [1200, "legacy"]]);
    expect(await getPriceHistory(target, 3)).toEqual([]);
    expect((await listFeedback(target))[0]).toMatchObject({ id: 7, category: "partnership" });

    // 搬完後新增的資料要拿到「接在最大值後面」的編號，不能撞到舊資料
    await upsertListing(target, {
      distributor: "jigk", name: "搬家後的新商品", price: 1, currency: "TWD", stockStatus: "in_stock",
      sourceUrl: "https://example.com/new", imageUrl: null, scrapedAt: "2026-12-01T00:00:00.000Z",
      series: null, contentRating: "general", ratingSource: "auto", description: null,
      isFeatured: false, variants: null, reviewStatus: "pending", fullPrice: 1, depositPrice: null,
    });
    const all = await getAllListings(target);
    expect(all).toHaveLength(1201);
    expect(all.find((l) => l.name === "搬家後的新商品")?.id).toBe(3601);
    await insertFeedback(target, "搬家後的回報", null);
    expect((await listFeedback(target))[0].id).toBe(8);
  });
});
