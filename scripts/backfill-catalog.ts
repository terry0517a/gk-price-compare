// 全目錄回填：把各代理商還沒收錄的商品抓進資料庫（每晚每家一批，各家並行、各自節流），最後統一彙整配對。
// 用法：npx tsx scripts/backfill-catalog.ts [--distributor=ID] [--batch=2000] [--minutes=240] [--skip-enrich]
// --skip-enrich：後面緊接著輪替重抓時用，讓重抓的結尾一次整理就好（每次整理都要把全庫讀一遍，吃免費流量）
import {
  getDb,
  getBackfillGivenUpUrls,
  getBackfillSkippedUrls,
  getKnownSourceUrls,
  isWriteBlocked,
} from "../lib/db/client";
import { backfillShop, type CatalogSource } from "../lib/backfill";
import { enrichAndMatch } from "../lib/scrape-runner";
import { reportShops } from "../lib/scrapers/report";
import { briefProblems, exitJob, settleShops } from "../lib/job-finish";
import { ShopSession } from "../lib/scrapers/session";
import { fetchEasystoreIndex } from "../lib/scrapers/sitemap";
import * as kytoyscollection from "../lib/scrapers/kytoyscollection";
import * as toyer from "../lib/scrapers/toyer";
import * as toystation from "../lib/scrapers/toystation";
import * as uninhabitedisland from "../lib/scrapers/uninhabitedisland";
import * as notwogk from "../lib/scrapers/notwogk";
import * as gknation from "../lib/scrapers/gknation";
import * as onegotoys from "../lib/scrapers/onegotoys";
import * as scctoys from "../lib/scrapers/scctoys";
import * as jigk from "../lib/scrapers/jigk";

// 看門狗認這個名字（lib/watchdog.ts 的 JOB_MAX_HOURS）
const JOB = "catalog-backfill";
// Neon 免費方案每個專案 1 GB（官方文件 2026-12-23 版）；留兩成給每天的價格更新與快照
const MAX_DB_MB = 800;
const THROTTLE_MS = 1200; // 全量回填用更慢的節流，對店家更禮貌
const DEFAULT_BATCH = 2000;
const DEFAULT_MINUTES = 240; // 每家各自計時；SCC 的 robots.txt 要求每頁隔 5 秒，4 小時約抓 2,000 件

type Get = (url: string) => Promise<string>;

// EasyStore 系：sitemap_products 索引 → 全部商品網址
async function easystoreAllUrls(get: Get, origin: string): Promise<string[]> {
  const index = await fetchEasystoreIndex(get, origin);
  const sheets = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const urls: string[] = [];
  for (const sheet of sheets) {
    const xml = await get(sheet);
    for (const m of xml.matchAll(/<loc>([^<]*\/products\/[^<]+)<\/loc>/g)) urls.push(m[1]);
  }
  return [...new Set(urls)];
}

// Shopline 系（玩驛）：sitemap.xml 是索引，指向多份 sitemap_products.xml?page=N
async function shoplineAllUrls(get: Get, origin: string): Promise<string[]> {
  const index = await get(`${origin}/sitemap.xml`);
  const sheets = [...index.matchAll(/<loc>([^<]+sitemap_products[^<]+)<\/loc>/g)].map((m) =>
    m[1].replace(/&amp;/g, "&"),
  );
  const urls: string[] = [];
  for (const sheet of sheets) {
    const xml = await get(sheet);
    for (const m of xml.matchAll(/<loc>([^<]*\/products\/[^<]+)<\/loc>/g)) urls.push(m[1]);
  }
  return [...new Set(urls)];
}

const SOURCES: CatalogSource[] = [
  {
    id: "toystation",
    allUrls: (get) => shoplineAllUrls(get, "https://www.toystation.com.tw"),
    parse: toystation.parseProductPage,
  },
  {
    id: "kytoyscollection",
    allUrls: (get) => easystoreAllUrls(get, "https://kytoyscollection.easy.co"),
    parse: kytoyscollection.parseProductPage,
  },
  {
    id: "uninhabitedisland",
    allUrls: (get) => easystoreAllUrls(get, "https://theuninhabitedisland.com"),
    parse: uninhabitedisland.parseProductPage,
    shouldSkip: (p) => uninhabitedisland.isBalancePaymentListing(p.name),
  },
  {
    id: "toyer",
    allUrls: async (get) =>
      toyer.extractProductUrlsFromSitemap(await get("https://www.toyer-gk.com/sitemap.xml")),
    parse: toyer.parseProductPage,
  },
  // ── 2026-10-29 新增五家 ──
  {
    id: "jigk",
    allUrls: async (get) => jigk.extractItemUrlsFromSitemap(await get("https://jigk.com.tw/sitemap.xml")),
    parse: jigk.parseProductPage,
  },
  {
    id: "notwogk",
    allUrls: (get) => easystoreAllUrls(get, notwogk.ORIGIN),
    parse: notwogk.parseProductPage,
  },
  {
    id: "gknation",
    allUrls: (get) => easystoreAllUrls(get, gknation.ORIGIN),
    parse: gknation.parseProductPage,
  },
  {
    id: "onegotoys",
    allUrls: (get) => easystoreAllUrls(get, "https://onegotoys.easy.co"),
    parse: onegotoys.parseProductPage,
  },
  {
    id: "scctoys",
    allUrls: async (get) =>
      scctoys.extractProductUrlsFromSitemap(await scctoys.fetchProductSitemap(get)),
    parse: scctoys.parseProductPage,
  },
];

async function main() {
  const distArg = process.argv.find((a) => a.startsWith("--distributor="))?.split("=")[1];
  const batch = Number(process.argv.find((a) => a.startsWith("--batch="))?.split("=")[1] ?? DEFAULT_BATCH);
  const budgetMs = Number(process.argv.find((a) => a.startsWith("--minutes="))?.split("=")[1] ?? DEFAULT_MINUTES) * 60_000;
  const skipEnrich = process.argv.includes("--skip-enrich");
  const sources = distArg ? SOURCES.filter((s) => s.id === distArg) : SOURCES;
  if (sources.length === 0) throw new Error(`未知的代理商：${distArg}`);

  const db = await getDb();
  if (isWriteBlocked(db)) {
    console.error("資料庫是唯讀狀態，本批回填不會存進任何資料，直接以失敗結束。");
    process.exit(1);
  }
  // 快滿時先停止收新商品，否則滿了之後連每天的價格更新都寫不進去。
  // 要亮紅燈：以成功結束的話，沒有人會發現新商品已經不再收錄
  const sizeMb = Number((await db.execute("SELECT pg_database_size(current_database()) AS b")).rows[0].b) / 1048576;
  if (sizeMb > MAX_DB_MB) {
    console.error(
      `資料庫已用 ${sizeMb.toFixed(0)} MB，超過自訂上限 ${MAX_DB_MB} MB（免費方案上限 1 GB）：停止收錄新商品，以失敗結束。\n` +
        "既有商品的價格與庫存更新不受影響。要繼續收新商品，得先清出空間，再調整 scripts/backfill-catalog.ts 的 MAX_DB_MB。",
    );
    await exitJob(JOB, false, `資料庫已用 ${sizeMb.toFixed(0)} MB，超過上限 ${MAX_DB_MB} MB，已停止收錄新商品`);
  }

  const known = await getKnownSourceUrls(db);
  // 之前已判定不收錄的（補款賣場等）、以及連續抓不成功的，都不再重抓，否則每晚都卡在同一批
  for (const url of await getBackfillSkippedUrls(db)) known.add(url);
  for (const url of await getBackfillGivenUpUrls(db)) known.add(url);

  const results = await Promise.all(
    sources.map((source) =>
      backfillShop(db, new ShopSession(source.id, { throttleMs: THROTTLE_MS, budgetMs }), source, known, batch),
    ),
  );
  const shops = results.map((r) => r.stats);
  const saved = shops.reduce((sum, s) => sum + s.ok, 0);

  // 統一彙整（作品標記、同款配對、價格快照）
  const notes = results.map((r) => `${r.stats.distributor}：全站 ${r.stats.found ?? "？"}、本次之前未入庫 ${r.missing ?? "？"}`);
  let enrichError: string | null = null;
  if (saved > 0 && !skipEnrich) {
    try {
      notes.push(`整理：${JSON.stringify(await enrichAndMatch(db))}`);
    } catch (err) {
      enrichError = `整理步驟失敗：${err instanceof Error ? err.message : err}`;
      notes.push(enrichError);
    }
  }

  reportShops("目錄補抓", shops, { notes });
  const { fatal } = await settleShops(db, JOB, shops);
  if (enrichError) fatal.push(enrichError);
  if (fatal.length > 0) {
    console.error(`本批補抓有問題，以失敗結束：\n  ${fatal.join("\n  ")}`);
    await exitJob(JOB, false, briefProblems(fatal));
  }
  // 每家的列表都成功讀到、而且都沒有待抓的，才算真的收完
  const complete = results.every((r) => r.missing === 0);
  if (complete) console.log("全部來源都已入庫完畢 ✅");
  await exitJob(JOB, true, complete ? "各家都已收錄完畢" : `新收錄 ${saved} 件`);
}

main().catch(async (err) => {
  console.error(err);
  await exitJob(JOB, false, err instanceof Error ? err.message : String(err));
});
