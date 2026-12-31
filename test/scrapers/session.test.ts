import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fetchPage, HttpError, parseRetryAfter, USER_AGENT } from "../../lib/scrapers/fetch";
import { isAllowedByRobots, parseRobots } from "../../lib/scrapers/robots";
import { isRedirectedHome, MAX_CONSECUTIVE_REFUSALS, RobotsDisallowedError, ShopSession, ShopStoppedError } from "../../lib/scrapers/session";
import { jobBroken, newShopStats, reportShops, shopProblems } from "../../lib/scrapers/report";

const URL_A = "https://shop.test/products/a";

describe("fetchPage", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stub(...responses: (Response | Error)[]) {
    const mock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => {
      const next = responses.length > 1 ? responses.shift()! : responses[0];
      if (next instanceof Error) throw next;
      return next.clone();
    });
    vi.stubGlobal("fetch", mock);
    return mock;
  }

  it.each([400, 403, 404, 410])("HTTP %d 只送一次，不重試", async (status) => {
    const mock = stub(new Response("", { status }));
    await expect(fetchPage(URL_A, { sleep: async () => {} })).rejects.toMatchObject({ status });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("5xx、逾時與連線錯誤最多送三次", async () => {
    const down = stub(new Response("", { status: 504 }));
    await expect(fetchPage(URL_A, { sleep: async () => {} })).rejects.toThrow("504");
    expect(down).toHaveBeenCalledTimes(3);
    const flaky = stub(new Error("socket hang up"), new Response("ok"));
    expect((await fetchPage(URL_A, { sleep: async () => {} })).html).toBe("ok");
    expect(flaky).toHaveBeenCalledTimes(2);
  });

  it("429／503 依 Retry-After 等待；要求等太久就不再試", async () => {
    const waits: number[] = [];
    const sleep = async (ms: number) => void waits.push(ms);
    stub(new Response("", { status: 503, headers: { "Retry-After": "45" } }), new Response("ok"));
    await fetchPage(URL_A, { sleep });
    expect(waits).toEqual([45_000]);
    const mock = stub(new Response("", { status: 429, headers: { "Retry-After": "3600" } }));
    await expect(fetchPage(URL_A, { sleep })).rejects.toMatchObject({ retryAfterMs: 3_600_000 });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("用誠實的 User-Agent；Retry-After 也接受日期", async () => {
    const mock = stub(new Response("ok"));
    await fetchPage(URL_A);
    expect(mock.mock.calls[0][1]?.headers).toEqual({ "User-Agent": USER_AGENT });
    expect(parseRetryAfter("Wed, 30 Dec 2026 00:01:00 GMT", Date.parse("2026-12-30T00:00:00Z"))).toBe(60_000);
    expect(parseRetryAfter("看心情")).toBeNull();
  });
});

describe("robots.txt", () => {
  const allowed = (txt: string, p: string) => isAllowedByRobots(parseRobots(txt), `https://shop.test${p}`);

  it("最長符合規則優先，一樣長時 Allow 優先", () => {
    const txt = "User-agent: *\nDisallow: /products/\nAllow: /products/public\nDisallow: /x\nAllow: /x";
    expect(allowed(txt, "/products/secret")).toBe(false);
    expect(allowed(txt, "/products/public-1")).toBe(true);
    expect(allowed(txt, "/x")).toBe(true);
    expect(allowed(txt, "/item/1")).toBe(true);
  });

  it("只看 * 或指名我們的段落；指名的優先；多個 User-agent 共用一段", () => {
    const other = "User-agent: MJ12bot\nDisallow: /\n\nUser-agent: *\nDisallow: /cart";
    expect(allowed(other, "/products/a")).toBe(true);
    const named = "User-agent: *\nDisallow: /cart\n\nUser-agent: Foo\nUser-agent: GKPriceCompareBot\nDisallow: /item/";
    expect(allowed(named, "/item/1")).toBe(false);
    expect(allowed(named, "/cart")).toBe(true);
  });

  it("支援 * 與 $、問號規則不誤傷商品頁、中文與編碼視為相同", () => {
    const txt = "User-agent: *\nDisallow: /products*?*query=*\nDisallow: /*.json$\nDisallow: /分類/\nDisallow:";
    expect(allowed(txt, "/products/a29826")).toBe(true);
    expect(allowed(txt, "/products?query=x")).toBe(false);
    expect(allowed(txt, "/products/a.json")).toBe(false);
    expect(allowed(txt, "/products/a.json5")).toBe(true);
    expect(allowed(txt, "/%E5%88%86%E9%A1%9E/a")).toBe(false);
  });

  it("讀出 Crawl-delay（SCC 是 5 秒），中間夾 Sitemap 不影響", () => {
    const r = parseRobots("User-agent: *\nCrawl-delay: 5\n\nSitemap: https://s/x.xml\nDisallow: /closed");
    expect(r.crawlDelayMs).toBe(5000);
    expect(isAllowedByRobots(r, "https://s/closed")).toBe(false);
  });
});

describe("ShopSession", () => {
  function session(handler: (url: string) => string | Error, extra: { budgetMs?: number; cost?: number } = {}) {
    let clock = 0;
    const requests: { url: string; at: number }[] = [];
    const logs: string[] = [];
    const s = new ShopSession("shop", {
      throttleMs: 1000,
      budgetMs: extra.budgetMs,
      now: () => clock,
      sleep: async (ms) => void (clock += ms),
      log: (m) => void logs.push(m),
      fetchPage: async (url) => {
        requests.push({ url, at: clock });
        clock += extra.cost ?? 0;
        const r = handler(url);
        if (r instanceof Error) throw r;
        return { html: r, finalUrl: url };
      },
    });
    return { s, requests, logs };
  }

  it("robots.txt 只讀一次；不允許的路徑不送出請求；Crawl-delay 會拉長間隔", async () => {
    const { s, requests } = session((u) => (u.endsWith("robots.txt") ? "User-agent: *\nCrawl-delay: 5\nDisallow: /item/" : "ok"));
    await s.page(URL_A);
    await s.page(URL_A);
    await expect(s.page("https://shop.test/item/1")).rejects.toBeInstanceOf(RobotsDisallowedError);
    expect(requests.map((r) => r.at)).toEqual([0, 5000, 10000]);
  });

  it("讀不到 robots.txt 視為允許，但要印出來", async () => {
    const { s, logs } = session((u) => (u.endsWith("robots.txt") ? new HttpError(u, 404) : "ok"));
    expect((await s.page(URL_A)).html).toBe("ok");
    expect(logs[0]).toContain("視為允許");
  });

  it.each([
    ["403", () => new HttpError(URL_A, 403)],
    ["逾時", () => new DOMException("timeout", "TimeoutError")],
  ])("連續被擋（%s）就停手，之後不再送請求", async (_, error) => {
    const { s, requests } = session((u) => (u.endsWith("robots.txt") ? "" : (error() as Error)));
    for (let i = 0; i < MAX_CONSECUTIVE_REFUSALS; i++) await expect(s.page(URL_A)).rejects.toThrow();
    expect(s.stopKind).toBe("blocked");
    const sent = requests.length;
    await expect(s.page(URL_A)).rejects.toBeInstanceOf(ShopStoppedError);
    expect(requests).toHaveLength(sent);
  });

  it("404 不算被擋；中間成功一次就重新計數", async () => {
    let n = 0;
    const { s } = session((u) => {
      if (u.endsWith("robots.txt")) return "";
      n++;
      return n % 3 === 0 ? "ok" : new HttpError(u, n % 3 === 1 ? 403 : 404);
    });
    for (let i = 0; i < 12; i++) await s.page(URL_A).catch(() => {});
    expect(s.stopKind).toBeNull();
  });

  it("Retry-After 太久：立刻停手", async () => {
    const { s } = session((u) => (u.endsWith("robots.txt") ? "" : new HttpError(u, 429, 3_600_000)));
    await expect(s.page(URL_A)).rejects.toThrow("429");
    expect(s.stopKind).toBe("blocked");
  });

  it("時間預算用完就停", async () => {
    const { s } = session(() => "", { budgetMs: 5000, cost: 2000 });
    await s.page(URL_A);
    await s.page(URL_A).catch(() => {});
    await expect(s.page(URL_A)).rejects.toBeInstanceOf(ShopStoppedError);
    expect(s.stopKind).toBe("budget");
  });
});

describe("isRedirectedHome", () => {
  it("只有從商品頁被轉到首頁才算下架", () => {
    expect(isRedirectedHome(URL_A, "https://shop.test/")).toBe(true);
    expect(isRedirectedHome(URL_A, "https://shop.test/zh-hant")).toBe(true);
    expect(isRedirectedHome(URL_A, "https://shop.test/products/b")).toBe(false);
  });
});

describe("shop report", () => {
  it("列表 0 筆、失敗率過三成、資料庫錯誤、被擋都要亮紅燈；件數太少不看比例", () => {
    const s = (o: object) => shopProblems({ ...newShopStats("x", 10), ...o });
    expect(s({ ok: 10 })).toEqual([]);
    expect(s({ found: 0 })).toHaveLength(1);
    expect(s({ ok: 6, failed: 4 })).toHaveLength(1);
    expect(s({ ok: 7, failed: 3 })).toEqual([]);
    expect(s({ failed: 2 })).toEqual([]);
    expect(s({ ok: 100, dbErrors: 1 })).toHaveLength(1);
    expect(s({ ok: 100, stopKind: "blocked", stopReason: "被擋" })).toEqual(["被擋"]);
    expect(s({ ok: 100, stopKind: "budget" })).toEqual([]);
  });

  it("單一店家出狀況不算整支排程失敗；資料庫寫不進去、或過半店家同時出問題才算", () => {
    const good = (id: string) => ({ ...newShopStats(id, 40), ok: 30 });
    const bad = (id: string) => newShopStats(id, 0);
    expect(jobBroken([good("a"), good("b"), bad("c")])).toBe(false);
    expect(jobBroken([good("a"), bad("b")])).toBe(false);
    expect(jobBroken([good("a"), bad("b"), bad("c")])).toBe(true);
    // 手動只跑一家時，那一家失敗就是整支失敗
    expect(jobBroken([bad("a")])).toBe(true);
    expect(jobBroken([])).toBe(false);
    // 幾千次寫入裡偶爾斷線一次不算；連續寫不進去而停手才算
    expect(jobBroken([good("a"), good("b"), { ...good("c"), dbErrors: 1 }])).toBe(false);
    expect(jobBroken([good("a"), good("b"), { ...good("c"), dbErrors: 3, stopKind: "database" }])).toBe(true);
    // 時間用完要不要算問題，由各排程決定
    const late = { ...good("a"), stopKind: "budget" as const };
    expect(jobBroken([late])).toBe(false);
    expect(jobBroken([late], { budgetIsProblem: true })).toBe(true);
  });

  it("每家一列寫進執行摘要，回傳問題清單", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gk-")), "summary.md");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const problems = reportShops("每日抓取", [{ ...newShopStats("toyer", 40), ok: 30 }, newShopStats("jigk", 0)], { summaryPath: file });
    vi.restoreAllMocks();
    expect(problems).toEqual(["jigk：列表 0 筆（店家可能改版）"]);
    expect(fs.readFileSync(file, "utf8")).toMatch(/\| toyer \| 40 \| 30 .*✅[\s\S]*\| jigk \| 0 .*❌/);
  });
});
