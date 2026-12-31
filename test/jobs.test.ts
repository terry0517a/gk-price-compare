import { describe, it, expect, beforeEach } from "vitest";
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import { upsertListing, type Listing } from "../lib/db/client";
import {
  getDataMark,
  getHealthSnapshot,
  getLandingSeries,
  getSiteState,
  listJobRuns,
  recordJobRun,
  setSiteState,
} from "../lib/db/jobs";
import { purgeExpiredCounters } from "../lib/db/limits";
import { landingPaths, notifySite, type NotifyResult } from "../lib/site-notify";
import { briefProblems, NOTIFY_STATE_KEY, refreshSite, settleShops } from "../lib/job-finish";
import { newShopStats } from "../lib/scrapers/report";
import { parseNotifyState } from "../lib/watchdog";

const make = (o: Partial<Listing>): Listing => ({
  distributor: "toystation", name: "某工作室 魯夫 海賊王", price: 5000, fullPrice: 5000, depositPrice: null,
  currency: "TWD", stockStatus: "preorder", sourceUrl: `https://e.com/${Math.random()}`,
  imageUrl: "https://e.com/a.jpg", scrapedAt: "2026-12-01T00:00:00.000Z", series: null,
  contentRating: "general", ratingSource: "auto", description: null, isFeatured: false,
  variants: null, reviewStatus: "approved", ...o,
});

describe("排程心跳與全站狀態", () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
  });

  it("記下每支排程最近一次執行；失敗不會蓋掉上次成功的時間", async () => {
    await recordJobRun(db, "daily-scrape", true, "成功 250", new Date("2026-12-29T10:00:00Z"));
    await recordJobRun(db, "daily-scrape", false, "toyer 列表 0 筆", new Date("2026-12-30T10:00:00Z"));
    await recordJobRun(db, "image-review", false, null, new Date("2026-12-30T11:00:00Z"));
    expect(await listJobRuns(db)).toEqual([
      {
        job: "daily-scrape",
        lastRunAt: "2026-12-30T10:00:00.000Z",
        lastSuccessAt: "2026-12-29T10:00:00.000Z",
        lastOk: false,
        summary: "toyer 列表 0 筆",
      },
      { job: "image-review", lastRunAt: "2026-12-30T11:00:00.000Z", lastSuccessAt: null, lastOk: false, summary: null },
    ]);
  });

  it("每家店各記一筆；剛開始記就失敗時從現在起算，不會立刻變成「很久沒成功」", async () => {
    const shops = [{ ...newShopStats("toyer", 40), ok: 30 }, newShopStats("jigk", 0)];
    const first = await settleShops(db, "daily-scrape", shops, {}, new Date("2026-12-29T10:00:00Z"));
    expect(first).toEqual({ fatal: [], minor: ["jigk：列表 0 筆（店家可能改版）"] });
    await settleShops(db, "daily-scrape", shops, {}, new Date("2026-12-30T10:00:00Z"));
    expect(await listJobRuns(db)).toEqual([
      {
        job: "daily-scrape/jigk",
        lastRunAt: "2026-12-30T10:00:00.000Z",
        lastSuccessAt: "2026-12-29T10:00:00.000Z",
        lastOk: false,
        summary: "列表 0 筆（店家可能改版）",
      },
      {
        job: "daily-scrape/toyer",
        lastRunAt: "2026-12-30T10:00:00.000Z",
        lastSuccessAt: "2026-12-30T10:00:00.000Z",
        lastOk: true,
        summary: null,
      },
    ]);
  });

  it("過半店家同時出問題時算整支失敗", async () => {
    const shops = [{ ...newShopStats("toyer", 40), ok: 30 }, newShopStats("jigk", 0), newShopStats("scctoys", 0)];
    const { fatal, minor } = await settleShops(db, "daily-scrape", shops);
    expect(fatal).toHaveLength(2);
    expect(minor).toEqual([]);
  });

  it("全站狀態可以存取與覆寫", async () => {
    expect(await getSiteState(db, "watchdog")).toBeNull();
    await setSiteState(db, "watchdog", "a");
    await setSiteState(db, "watchdog", "b");
    expect(await getSiteState(db, "watchdog")).toBe("b");
  });

  it("健康快照算出看門狗要用的數字", async () => {
    const now = new Date("2026-12-30T10:00:00Z");
    await upsertListing(db, make({ name: "剛更新", scrapedAt: "2026-12-30T05:00:00.000Z" }));
    await upsertListing(db, make({ name: "很久沒更新", scrapedAt: "2026-11-01T00:00:00.000Z" }));
    await upsertListing(db, make({ name: "待審", scrapedAt: "2026-12-29T00:00:00.000Z", reviewStatus: "pending" }));
    const snapshot = await getHealthSnapshot(db, now);
    expect(snapshot).toMatchObject({
      newestScrapedAt: "2026-12-30T05:00:00.000Z",
      approved: 2,
      pending: 1,
      refreshedLastDay: 1,
      staleOver30Days: 1,
      viewsLast7Days: 0,
      feedbackLast7Days: 0,
    });
    expect(snapshot.databaseBytes).toBeGreaterThan(0);
  });
});

describe("資料庫用量估算", () => {
  let db: Db;
  const now = new Date("2026-12-30T10:00:00Z");
  const slot = (iso: string) => Math.floor(Date.parse(iso) / 300_000);
  beforeEach(async () => {
    db = await freshDb();
  });

  it("連續用到的區間算一段，每段另加等休眠的 5 分鐘；只算這個月", async () => {
    const slots = [
      // 上個月的不算
      slot("2026-11-30T23:50:00Z"),
      // 連續三格 → 15 + 5 = 20 分鐘
      slot("2026-12-05T01:00:00Z"),
      slot("2026-12-05T01:05:00Z"),
      slot("2026-12-05T01:10:00Z"),
      // 單獨一格 → 5 + 5 = 10 分鐘
      slot("2026-12-20T08:00:00Z"),
    ];
    for (const value of slots) {
      await db.execute({ sql: "INSERT INTO db_slots (slot) VALUES (?)", args: [value] });
    }
    const snapshot = await getHealthSnapshot(db, now);
    expect(snapshot.dbAwakeMinutes).toBe(30);
    expect(snapshot.dbMeasuredSince).toBe("2026-12-05T01:00:00.000Z");
  });

  it("沒有紀錄時是 0", async () => {
    const snapshot = await getHealthSnapshot(db, now);
    expect(snapshot.dbAwakeMinutes).toBe(0);
    expect(snapshot.dbMeasuredSince).toBeNull();
  });

  it("兩個月前的紀錄會被清掉", async () => {
    await db.execute({ sql: "INSERT INTO db_slots (slot) VALUES (?), (?)", args: [slot("2026-10-01T00:00:00Z"), slot("2026-12-29T00:00:00Z")] });
    await purgeExpiredCounters(db, now);
    const left = await db.execute("SELECT slot FROM db_slots");
    expect(left.rows.map((r) => Number(r.slot))).toEqual([slot("2026-12-29T00:00:00Z")]);
  });
});

describe("getLandingSeries", () => {
  it("挑一般分級、買得到的公仔件數最多的作品；太少的不列", async () => {
    const db = await freshDb();
    const add = (series: string | null, n: number, o: Partial<Listing> = {}) =>
      Promise.all(Array.from({ length: n }, (_, i) => upsertListing(db, make({ series, name: `${series ?? "無"} 公仔 ${i} ${Math.random()}`, ...o }))));
    await add("海賊王", 4);
    await add("七龍珠", 3);
    await add("冷門作品", 1);
    await add("成人作品", 5, { contentRating: "adult" });
    await add("賣完的作品", 5, { stockStatus: "sold_out" });
    await add(null, 6);
    expect(await getLandingSeries(db, 10, 2)).toEqual(["海賊王", "七龍珠"]);
    expect(await getLandingSeries(db, 1, 2)).toEqual(["海賊王"]);
  });
});

describe("資料沒變就不重複通知網站", () => {
  let db: Db;
  let notified: string[][];
  const notify = (result: NotifyResult = { status: "ok", detail: "已通知" }) => async (series: string[]) => {
    notified.push(series);
    return result;
  };
  beforeEach(async () => {
    db = await freshDb();
    notified = [];
  });

  it("資料記號會跟著訪客看得到的變化而變", async () => {
    const empty = await getDataMark(db);
    await upsertListing(db, make({ name: "甲", sourceUrl: "https://e.com/a" }));
    const one = await getDataMark(db);
    expect(one).not.toBe(empty);
    expect(await getDataMark(db)).toBe(one);
    // 同一批商品重抓到新資料（價格、庫存可能變了）
    await upsertListing(db, make({ name: "甲", sourceUrl: "https://e.com/a", scrapedAt: "2026-12-02T00:00:00.000Z" }));
    const rescraped = await getDataMark(db);
    expect(rescraped).not.toBe(one);
    // 分級改了：件數一樣，但商品換了分頁
    await db.execute("UPDATE listings SET content_rating = 'suggestive'");
    const rerated = await getDataMark(db);
    expect(rerated).not.toBe(rescraped);
    // 下架
    await db.execute("UPDATE listings SET review_status = 'hidden'");
    expect(await getDataMark(db)).not.toBe(rerated);
  });

  it("第一次會通知並記下當時的資料記號；資料沒變就略過，變了再通知", async () => {
    await upsertListing(db, make({ name: "甲", sourceUrl: "https://e.com/a" }));
    expect(await refreshSite(db, { notify: notify() })).toBe("已通知");
    const state = parseNotifyState(await getSiteState(db, NOTIFY_STATE_KEY));
    expect(state).toMatchObject({ ok: true, detail: "已通知", mark: await getDataMark(db) });

    expect(await refreshSite(db, { notify: notify() })).toContain("不必再通知");
    expect(notified).toHaveLength(1);

    await upsertListing(db, make({ name: "乙", sourceUrl: "https://e.com/b" }));
    await refreshSite(db, { notify: notify() });
    expect(notified).toHaveLength(2);
  });

  it("上次通知失敗的話，資料沒變也會再試；--force 一定通知", async () => {
    await upsertListing(db, make({ name: "甲", sourceUrl: "https://e.com/a" }));
    await refreshSite(db, { notify: notify({ status: "failed", detail: "網站回應 HTTP 500" }) });
    expect(parseNotifyState(await getSiteState(db, NOTIFY_STATE_KEY))).toMatchObject({ ok: false });
    await refreshSite(db, { notify: notify() });
    expect(notified).toHaveLength(2);
    await refreshSite(db, { notify: notify() });
    expect(notified).toHaveLength(2);
    await refreshSite(db, { force: true, notify: notify() });
    expect(notified).toHaveLength(3);
  });

  it("跑本機測試庫（不通知）時不留紀錄；通知過程出錯也不丟例外", async () => {
    await refreshSite(db, { notify: notify({ status: "skipped", detail: "本機資料庫，不通知網站" }) });
    expect(await getSiteState(db, NOTIFY_STATE_KEY)).toBeNull();
    const result = await refreshSite(db, {
      notify: async () => {
        throw new Error("boom");
      },
    });
    expect(result).toBe("通知網站時發生錯誤");
  });

  it("把問題濃縮成一句", () => {
    expect(briefProblems(["甲：列表 0 筆"])).toBe("甲：列表 0 筆");
    expect(briefProblems(["a", "b", "c", "d", "e"])).toBe("a；b；c…等 5 項");
  });
});

describe("notifySite", () => {
  const calls: { url: string; method: string; auth: string | undefined }[] = [];
  const fetcher = (statusFor: (url: string) => number = () => 200) => async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: String(init.method),
      auth: (init.headers as Record<string, string>).Authorization,
    });
    const status = statusFor(url);
    return { ok: status < 400, status };
  };
  const site = { settleMs: 0, siteUrl: "https://site.example/" };
  beforeEach(() => {
    calls.length = 0;
    process.env.DATABASE_URL = "postgres://user:secret@db.example/neondb";
    delete process.env.SITE_SECRET;
  });

  it("跑本機測試庫時不通知線上網站", async () => {
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    const result = await notifySite(["海賊王"], { ...site, fetcher: fetcher() });
    expect(result.status).toBe("skipped");
    expect(calls).toHaveLength(0);
  });

  it("先通知快取失效，再把每個入口頁開一次", async () => {
    const result = await notifySite(["海賊王"], { ...site, fetcher: fetcher() });
    expect(result.status).toBe("ok");
    expect(calls[0]).toMatchObject({ url: "https://site.example/api/revalidate", method: "POST" });
    expect(calls[0].auth).toMatch(/^Bearer [0-9a-f]{64}$/);
    expect(calls.slice(1).map((c) => c.url)).toEqual(landingPaths(["海賊王"]).map((p) => `https://site.example${p}`));
    expect(calls.at(-1)?.url).toBe("https://site.example/?series=%E6%B5%B7%E8%B3%8A%E7%8E%8B");
    // 開頁面時不帶通行碼
    expect(calls.slice(1).every((c) => c.auth === undefined)).toBe(true);
    expect(result.detail).toContain("6 個入口頁");
  });

  it("網站還有全站密碼時，通知完就停（開不了頁面，也不需要）", async () => {
    const result = await notifySite(["海賊王"], {
      ...site,
      fetcher: fetcher((url) => (url.endsWith("/api/revalidate") ? 200 : 401)),
    });
    expect(result.status).toBe("ok");
    expect(result.detail).toContain("全站密碼");
    expect(calls).toHaveLength(2);
  });

  it("網站拒絕或連不上時回報失敗，不丟例外、不繼續開頁面", async () => {
    const rejected = await notifySite([], { ...site, fetcher: fetcher(() => 404) });
    expect(rejected).toEqual({ status: "failed", detail: "網站回應 HTTP 404" });
    expect(calls).toHaveLength(1);
    const down = await notifySite([], {
      ...site,
      fetcher: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    });
    expect(down.status).toBe("failed");
    expect(down.detail).toContain("ECONNREFUSED");
  });

  it("個別入口頁失敗不算通知失敗", async () => {
    const result = await notifySite([], { ...site, fetcher: fetcher((url) => (url.endsWith("/finder") ? 500 : 200)) });
    expect(result.status).toBe("ok");
    expect(result.detail).toContain("1 個失敗");
  });

  it("通行碼不含資料庫密碼，直連與連線池網址算出同一個", async () => {
    await notifySite([], { ...site, fetcher: fetcher() });
    const direct = calls[0].auth;
    calls.length = 0;
    process.env.DATABASE_URL = "postgres://user:secret@db-pooler.example/neondb?sslmode=require";
    await notifySite([], { ...site, fetcher: fetcher() });
    expect(calls[0].auth).toBe(direct);
    expect(direct).not.toContain("secret");
  });
});
