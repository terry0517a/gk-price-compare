import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BACKUP_TABLES, BackupError, inspectBackup, restoreBackup, writeBackup } from "../lib/backup";
import { createDb, upsertListing, type Listing } from "../lib/db/client";
import type { Db } from "../lib/db/driver";
import { siteSecret, siteSecretFor } from "../lib/site-secret";

const SECRET = "test-secret-one";
const make = (n: number, extra: Partial<Listing> = {}): Listing => ({
  distributor: n % 2 ? "toystation" : "toyer",
  // 品名裡放進 JSON 容易出錯的字：引號、反斜線、換行、U+2028、表情符號
  name: `工作室 ${n} "引號" \\ 斜線\n換行\u2028分隔 😀`,
  price: 1000 + n, fullPrice: 2000 + n, depositPrice: n % 3 ? null : 500, currency: "TWD",
  stockStatus: "preorder", sourceUrl: `https://e.com/p/${n}`, imageUrl: `https://e.com/${n}.jpg`,
  scrapedAt: "2026-12-01T00:00:00.000Z", series: n % 2 ? "海賊王" : null, contentRating: "general", ratingSource: "auto",
  description: `很長的商品介紹 ${n}`, isFeatured: n === 1, variants: null, reviewStatus: "approved", ...extra,
});

const dump = async (db: Db, table: string, order: string) =>
  (await db.execute(`SELECT * FROM ${table} ORDER BY ${order}`)).rows;

describe("每週備份", () => {
  let dir: string;
  let source: Db;
  let file: string;
  // 超過一批（2000 筆）才測得到「分批讀取有沒有接好」
  const LISTINGS = 2105;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "gk-backup-test-"));
    file = join(dir, "backup.bin");
    source = await createDb("pglite:memory");
    for (let n = 1; n <= 5; n++) await upsertListing(source, make(n));
    // 其餘的直接大量寫入（一筆一筆寫太慢）
    await source.execute({
      sql: `INSERT INTO listings (distributor, name, price, stock_status, source_url, scraped_at, full_price)
            SELECT 'toyer', '大量 ' || g, g, 'sold_out', 'https://e.com/bulk/' || g, '2026-12-02T00:00:00.000Z', g
            FROM generate_series(1, ?) g`,
      args: [LISTINGS - 5],
    });
    await source.execute(`UPDATE listings SET image_rating = 'blocked', review_status = 'hidden', image_scores = '{"loli":0.9}' WHERE source_url = 'https://e.com/p/2'`);
    await source.execute(`INSERT INTO price_history (listing_id, price, stock_status, recorded_at, basis)
                          SELECT id, full_price, stock_status, '2026-12-03T00:00:00.000Z', 'full' FROM listings WHERE id <= 40`);
    await source.execute(`INSERT INTO backfill_progress (distributor, site_total, updated_at) VALUES ('toyer', 123, '2026-12-01')`);
    await source.execute(`INSERT INTO backfill_skipped (source_url, distributor, skipped_at) VALUES ('https://e.com/skip', 'toyer', '2026-12-01')`);
    await source.execute(`INSERT INTO item_views (listing_id, day, views) VALUES (1, '2026-12-01', 3), (1, '2026-12-02', 5), (2, '2026-12-01', 1)`);
    // 這些不該出現在備份裡
    await source.execute(`INSERT INTO feedback (message, contact, created_at) VALUES ('留言內容不可外流', 'someone@example.com', '2026-12-01')`);
    await source.execute(`INSERT INTO view_hits (day, listing_id, visitor) VALUES ('2026-12-01', 1, 'visitor-hash')`);
  }, 120000);

  afterAll(async () => {
    await source.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("寫出來的檔案是加密的：看不到品名、網址，也沒有回報表單與訪客資料", async () => {
    const { counts, bytes } = await writeBackup(source, file, SECRET, new Date("2026-12-31T00:00:00.000Z"));
    expect(counts).toEqual({ listings: LISTINGS, price_history: 40, backfill_progress: 1, backfill_skipped: 1, item_views: 3 });
    const raw = await readFile(file);
    expect(raw.length).toBe(bytes);
    expect(raw.subarray(0, 6).toString()).toBe("GKBAK1");
    for (const needle of ["工作室", "e.com", "listings", "someone@example.com", "visitor-hash", "留言內容"]) {
      expect(raw.includes(Buffer.from(needle))).toBe(false);
    }
    const { header, counts: verified } = await inspectBackup(file, SECRET);
    expect(header).toMatchObject({ format: "gk-backup", version: 1, createdAt: "2026-12-31T00:00:00.000Z" });
    expect(header.tables).toEqual(BACKUP_TABLES.map((t) => t.name));
    expect(verified).toEqual(counts);
  }, 120000);

  it("金鑰不對、檔案被改過或不完整，一律解不開", async () => {
    await expect(inspectBackup(file, "another-secret")).rejects.toBeInstanceOf(BackupError);

    const raw = await readFile(file);
    const tampered = Buffer.from(raw);
    tampered[Math.floor(raw.length / 2)] ^= 0x01;
    const tamperedFile = join(dir, "tampered.bin");
    await writeFile(tamperedFile, tampered);
    await expect(inspectBackup(tamperedFile, SECRET)).rejects.toBeInstanceOf(BackupError);

    // 只改最後的驗證碼（內容本身完全沒動）：也要擋下來，證明真的有在驗
    const badTag = Buffer.from(raw);
    badTag[raw.length - 1] ^= 0x01;
    const badTagFile = join(dir, "bad-tag.bin");
    await writeFile(badTagFile, badTag);
    await expect(inspectBackup(badTagFile, SECRET)).rejects.toBeInstanceOf(BackupError);

    const truncatedFile = join(dir, "truncated.bin");
    await writeFile(truncatedFile, raw.subarray(0, raw.length - 500));
    await expect(inspectBackup(truncatedFile, SECRET)).rejects.toBeInstanceOf(BackupError);

    const notBackup = join(dir, "not-a-backup.bin");
    await writeFile(notBackup, Buffer.alloc(4096, 7));
    await expect(inspectBackup(notBackup, SECRET)).rejects.toThrow("這不是備份檔");
    await writeFile(notBackup, Buffer.alloc(10, 7));
    await expect(inspectBackup(notBackup, SECRET)).rejects.toThrow("這不是備份檔");
  }, 120000);

  it("還原到空的資料庫之後，內容和原本一模一樣（商品介紹除外），之後新增的商品不會撞號", async () => {
    const target = await createDb("pglite:memory");
    try {
      const counts = await restoreBackup(target, file, SECRET);
      expect(counts.listings).toBe(LISTINGS);

      const strip = (rows: Record<string, unknown>[]) => rows.map((row) => ({ ...row, description: null }));
      expect(await dump(target, "listings", "id")).toEqual(strip(await dump(source, "listings", "id")));
      expect((await target.execute("SELECT COUNT(*)::int AS n FROM listings WHERE description IS NOT NULL")).rows[0].n).toBe(0);
      for (const [table, order] of [
        ["price_history", "id"],
        ["backfill_progress", "distributor"],
        ["backfill_skipped", "source_url"],
        ["item_views", "listing_id, day"],
      ]) {
        expect(await dump(target, table, order)).toEqual(await dump(source, table, order));
      }
      // 不收錄的商品還原後仍然是不收錄
      expect(
        (await target.execute(`SELECT image_rating, review_status FROM listings WHERE source_url = 'https://e.com/p/2'`)).rows[0],
      ).toEqual({ image_rating: "blocked", review_status: "hidden" });
      // 個資不在備份裡，所以還原後是空的
      expect((await target.execute("SELECT COUNT(*)::int AS n FROM feedback")).rows[0].n).toBe(0);
      expect((await target.execute("SELECT COUNT(*)::int AS n FROM view_hits")).rows[0].n).toBe(0);

      const maxId = Number((await target.execute("SELECT MAX(id) AS m FROM listings")).rows[0].m);
      await upsertListing(target, make(999999));
      const added = Number((await target.execute(`SELECT id FROM listings WHERE source_url = 'https://e.com/p/999999'`)).rows[0].id);
      expect(added).toBeGreaterThan(maxId);
      await target.execute(`INSERT INTO price_history (listing_id, price, stock_status, recorded_at, basis) VALUES (1, 1, 'preorder', '2027-01-01', 'full')`);
      expect(Number((await target.execute("SELECT MAX(id) AS m FROM price_history")).rows[0].m)).toBe(41);
    } finally {
      await target.close();
    }
  }, 180000);

  it("資料庫裡已經有資料就拒絕還原，原本的資料不會被動到", async () => {
    const target = await createDb("pglite:memory");
    try {
      await upsertListing(target, make(7, { name: "原本就在的商品" }));
      await expect(restoreBackup(target, file, SECRET)).rejects.toThrow("已經有資料");
      expect((await target.execute("SELECT name FROM listings")).rows).toEqual([{ name: "原本就在的商品" }]);
      // 金鑰不對時在碰資料庫之前就停下來
      const empty = await createDb("pglite:memory");
      try {
        await expect(restoreBackup(empty, file, "another-secret")).rejects.toBeInstanceOf(BackupError);
        expect((await empty.execute("SELECT COUNT(*)::int AS n FROM listings")).rows[0].n).toBe(0);
      } finally {
        await empty.close();
      }
    } finally {
      await target.close();
    }
  }, 180000);

  it("同一份資料每次備份出來的檔案內容都不同（每次用新的隨機值加密）", async () => {
    const again = join(dir, "again.bin");
    await writeBackup(source, again, SECRET, new Date("2026-12-31T00:00:00.000Z"));
    expect((await readFile(again)).equals(await readFile(file))).toBe(false);
    expect((await inspectBackup(again, SECRET)).counts.listings).toBe(LISTINGS);
  }, 120000);
});

describe("備份金鑰", () => {
  it("同一個資料庫的直連與連線池網址算出同一把；不同資料庫、不同用途都不同", () => {
    const direct = "postgresql://owner:pw-abc@ep-test-1.aws.neon.tech/neondb?sslmode=require";
    const pooled = "postgresql://owner:pw-abc@ep-test-1-pooler.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
    expect(siteSecretFor(direct, "backup")).toBe(siteSecretFor(pooled, "backup"));
    expect(siteSecretFor(direct, "backup")).not.toBe(siteSecretFor(direct.replace("pw-abc", "pw-xyz"), "backup"));
    expect(siteSecretFor(direct, "backup")).not.toBe(siteSecretFor(direct, "notify"));
    expect(siteSecretFor(` ${direct}\n`, "backup")).toBe(siteSecretFor(direct, "backup"));
  });

  it("沒有另外指定網址時，用的就是目前這個資料庫的帳密", () => {
    const before = process.env.DATABASE_URL;
    const site = process.env.SITE_SECRET;
    delete process.env.SITE_SECRET;
    process.env.DATABASE_URL = "postgresql://owner:pw-abc@ep-test-1.aws.neon.tech/neondb";
    try {
      expect(siteSecret("backup")).toBe(siteSecretFor(process.env.DATABASE_URL, "backup"));
    } finally {
      if (before === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = before;
      if (site !== undefined) process.env.SITE_SECRET = site;
    }
  });
});
