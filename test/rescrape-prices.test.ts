import { describe, it, expect, beforeEach } from "vitest";
import type { Client } from "@libsql/client";
import { createDb, upsertListing, getAllListings, type Listing } from "../lib/db/client";
import {
  selectRescrapeBatch,
  applyReparsedPrices,
  markPriceParsed,
  recomputeStoredPrices,
} from "../lib/price-reparse";

function makeListing(overrides: Partial<Listing> = {}): Listing {
  return {
    distributor: "toyer",
    name: "測試商品",
    price: 820,
    fullPrice: 820,
    depositPrice: null,
    currency: "TWD",
    stockStatus: "preorder",
    sourceUrl: `https://example.com/${Math.random()}`,
    imageUrl: null,
    scrapedAt: "2026-10-08T00:00:00.000Z",
    series: null,
    contentRating: "general",
    ratingSource: "auto",
    description: null,
    isFeatured: false,
    variants: null,
    reviewStatus: "approved",
    ...overrides,
  };
}

// 模擬遷移後的既有資料：新欄位都是 NULL、尚未重新解析
async function asLegacy(db: Client): Promise<void> {
  await db.execute("UPDATE listings SET full_price = NULL, deposit_price = NULL, price_parsed_at = NULL");
}

const NOW = "2026-11-09T00:00:00.000Z";

describe("selectRescrapeBatch", () => {
  let db: Client;
  beforeEach(async () => {
    db = await createDb(":memory:");
  });

  it("只挑該代理商尚未重新解析者，依 id 排序", async () => {
    for (const u of ["a", "b", "c"]) await upsertListing(db, makeListing({ sourceUrl: `https://t/${u}` }));
    await upsertListing(db, makeListing({ distributor: "scctoys", sourceUrl: "https://s/x" }));
    await asLegacy(db);
    await db.execute("UPDATE listings SET price_parsed_at = 'x' WHERE source_url = 'https://t/b'");

    const batch = await selectRescrapeBatch(db, "toyer", 10);
    expect(batch.map((t) => t.sourceUrl)).toEqual(["https://t/a", "https://t/c"]);
    expect((await selectRescrapeBatch(db, "toyer", 1)).map((t) => t.sourceUrl)).toEqual(["https://t/a"]);
  });

  it("處理過的不再出現；抓取失敗（未標記）者留在下一批；已下架者標記後不再重抓", async () => {
    for (const u of ["a", "b", "c"]) await upsertListing(db, makeListing({ sourceUrl: `https://t/${u}` }));
    await asLegacy(db);
    const [a, , c] = await selectRescrapeBatch(db, "toyer", 10);

    await applyReparsedPrices(db, a.id, { name: "測試商品", description: null, price: 820, variants: [{ label: "全款(補運費)", price: 2220 }, { label: "訂金(補尾款+運費)", price: 820 }] }, NOW);
    // b 抓取失敗：什麼都不做
    await markPriceParsed(db, c.id, NOW); // 404 已下架

    expect((await selectRescrapeBatch(db, "toyer", 10)).map((t) => t.sourceUrl)).toEqual(["https://t/b"]);
    const row = (await getAllListings(db)).find((l) => l.id === a.id)!;
    expect([row.price, row.fullPrice, row.depositPrice]).toEqual([2220, 2220, 820]);
    expect(row.variants).toHaveLength(2);
  });
});

describe("recomputeStoredPrices", () => {
  let db: Client;
  beforeEach(async () => {
    db = await createDb(":memory:");
  });

  it("預設只統計不寫入；--apply 才寫入，且只處理有版本、尚未解析者", async () => {
    await upsertListing(db, makeListing({ distributor: "kytoyscollection", sourceUrl: "https://k/1", price: 4320, variants: [{ label: "訂金", price: 4320 }, { label: "全款", price: 9120 }] }));
    await upsertListing(db, makeListing({ distributor: "kytoyscollection", sourceUrl: "https://k/2", price: 500, variants: [{ label: "訂金", price: 500 }, { label: "訂金(含運)", price: 600 }] }));
    await upsertListing(db, makeListing({ distributor: "kytoyscollection", sourceUrl: "https://k/3", price: 1000, variants: null }));
    await asLegacy(db);

    const dry = await recomputeStoredPrices(db, { apply: false, now: NOW });
    expect(dry.stats.kytoyscollection).toEqual({ full: 1, depositOnly: 1, unknown: 0 });
    expect(dry.updated).toBe(0);
    expect((await getAllListings(db)).every((l) => l.fullPrice === null)).toBe(true);

    const applied = await recomputeStoredPrices(db, { apply: true, now: NOW });
    expect(applied.updated).toBe(2);
    const rows = await getAllListings(db);
    const k1 = rows.find((l) => l.sourceUrl === "https://k/1")!;
    const k2 = rows.find((l) => l.sourceUrl === "https://k/2")!;
    expect([k1.price, k1.fullPrice, k1.depositPrice]).toEqual([9120, 9120, 4320]);
    expect([k2.price, k2.fullPrice, k2.depositPrice]).toEqual([500, null, 500]);
    // 沒有版本資料的留給重抓
    expect((await selectRescrapeBatch(db, "kytoyscollection", 10)).map((t) => t.sourceUrl)).toEqual(["https://k/3"]);

    // 重跑無事可做
    expect((await recomputeStoredPrices(db, { apply: true, now: NOW })).updated).toBe(0);
  });

  it("all 模式：已解析過的也依新規則重算（規則修正後補救）；【補款】賣場不給全款", async () => {
    await upsertListing(db, makeListing({ distributor: "toystation", sourceUrl: "https://ts/1", name: "某商品", price: 150, variants: [{ label: "代購總價(需補國際運費)全新未拆", price: 2950 }, { label: "需補國際運費-楊*崴全新未拆", price: 150 }] }));
    await upsertListing(db, makeListing({ distributor: "toystation", sourceUrl: "https://ts/2", name: "【補款】某商品", price: 1600, variants: [{ label: "原預購總價", price: 1900 }, { label: "原預購訂金", price: 1600 }] }));
    // 模擬舊規則已寫入錯誤結果
    await db.execute(`UPDATE listings SET full_price = 150, price = 150, price_parsed_at = 'old'`);

    expect((await recomputeStoredPrices(db, { apply: true, now: NOW })).updated).toBe(0);
    const r = await recomputeStoredPrices(db, { apply: true, now: NOW, all: true });
    expect(r.updated).toBe(2);
    const rows = await getAllListings(db);
    expect(rows.find((l) => l.sourceUrl === "https://ts/1")?.fullPrice).toBe(2950);
    expect(rows.find((l) => l.sourceUrl === "https://ts/2")?.fullPrice).toBeNull();
  });
});
