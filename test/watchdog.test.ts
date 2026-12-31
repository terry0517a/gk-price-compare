import { describe, it, expect } from "vitest";
import type { HealthSnapshot, JobRun } from "../lib/db/jobs";
import {
  dbUsage,
  decideMail,
  evaluateHealth,
  nextWatchdogState,
  parseWatchdogState,
  EMPTY_WATCHDOG_STATE,
} from "../lib/watchdog";

// 2026-12-30 是星期三（台北時間 18:00）
const now = new Date("2026-12-30T10:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();

const healthy: HealthSnapshot = {
  newestScrapedAt: hoursAgo(5),
  newestFirstSeenAt: hoursAgo(20),
  approved: 88000,
  pending: 12,
  newThisWeek: 900,
  refreshedLastDay: 20000,
  staleOver30Days: 3000,
  databaseBytes: 400 * 1024 * 1024,
  viewsLast7Days: 1234,
  feedbackLast7Days: 2,
  // 30 天用 120 小時 → 30 單位，遠低於上限
  dbAwakeMinutes: 120 * 60,
  dbMeasuredSince: "2026-12-01T00:00:00.000Z",
};
const texts = (problems: { text: string }[]) => problems.map((p) => p.text).join("\n");
const job = (name: string, o: Partial<JobRun> = {}): JobRun => ({
  job: name, lastRunAt: hoursAgo(5), lastSuccessAt: hoursAgo(5), lastOk: true, summary: null, ...o,
});

describe("evaluateHealth", () => {
  it("一切正常時沒有問題", () => {
    expect(evaluateHealth(healthy, [job("daily-scrape"), job("image-review")], now)).toEqual([]);
  });

  it("超過 36 小時沒有任何商品被更新就示警（排程延遲幾小時不算）", () => {
    expect(evaluateHealth({ ...healthy, newestScrapedAt: hoursAgo(30) }, [], now)).toEqual([]);
    const problems = evaluateHealth({ ...healthy, newestScrapedAt: hoursAgo(50) }, [], now);
    expect(problems).toHaveLength(1);
    expect(problems[0].key).toBe("no-refresh");
    expect(problems[0].text).toContain("50 小時沒有任何商品被更新");
  });

  it("連續好幾天沒有新商品入庫就示警", () => {
    const problems = evaluateHealth({ ...healthy, newestFirstSeenAt: hoursAgo(24 * 6) }, [], now);
    expect(texts(problems)).toContain("6 天沒有新商品入庫");
  });

  it("某支排程太久沒成功、或最近一次失敗，用白話的名稱指出是哪一支", () => {
    const stale = evaluateHealth(healthy, [job("price-rescrape", { lastSuccessAt: hoursAgo(60) })], now);
    expect(stale[0].text).toContain("既有商品輪替更新");
    expect(stale[0].text).toContain("60 小時");
    const failed = evaluateHealth(
      healthy,
      [job("daily-scrape", { lastOk: false, lastSuccessAt: hoursAgo(20), summary: "toyer 列表 0 筆" })],
      now,
    );
    expect(failed[0].text).toContain("每日抓取新商品");
    expect(failed[0].text).toContain("toyer 列表 0 筆");
    const never = evaluateHealth(healthy, [job("image-review", { lastSuccessAt: null, lastOk: false })], now);
    expect(never[0].text).toContain("從來沒有成功");
  });

  it("單一店家：一兩天抓不到不寄信；連續 3 天都不行才示警，寫明是哪家、哪支排程、什麼原因", () => {
    const shop = (name: string, hours: number, o: Partial<JobRun> = {}) =>
      job(name, { lastOk: false, lastSuccessAt: hoursAgo(hours), summary: "被店家擋下", ...o });
    expect(evaluateHealth(healthy, [shop("daily-scrape/toyer", 50)], now)).toEqual([]);

    const problems = evaluateHealth(
      healthy,
      [shop("daily-scrape/toyer", 80), shop("price-rescrape/toyer", 90), shop("daily-scrape/jigk", 5, { lastOk: true })],
      now,
    );
    // 同一家店只列一項，不因為三支排程都抓它就寫三次
    expect(problems).toHaveLength(1);
    expect(problems[0].key).toBe("shop-stale:toyer");
    expect(problems[0].text).toContain("玩具給庫");
    expect(problems[0].text).toContain("3 天");
    expect(problems[0].text).toContain("每日抓取新商品、既有商品輪替更新");
    expect(problems[0].text).toContain("被店家擋下");
  });

  it("已經不再抓的店家（紀錄停在很久以前）不會一直示警", () => {
    const gone = job("daily-scrape/oldshop", { lastOk: false, lastRunAt: hoursAgo(200), lastSuccessAt: hoursAgo(400) });
    expect(evaluateHealth(healthy, [gone], now)).toEqual([]);
  });

  it("等待看圖分級的商品堆太多、資料庫快滿，都會示警", () => {
    expect(texts(evaluateHealth({ ...healthy, pending: 5000 }, [], now))).toContain("5,000 件商品在等看圖分級");
    expect(texts(evaluateHealth({ ...healthy, databaseBytes: 900 * 1024 * 1024 }, [], now))).toContain("900 MB");
  });

  it("排程通知不到網站時示警；通知成功就沒事", () => {
    const failed = evaluateHealth(healthy, [], now, { at: hoursAgo(3), ok: false, detail: "網站回應 HTTP 404" });
    expect(failed.map((p) => p.key)).toEqual(["notify"]);
    expect(failed[0].text).toContain("HTTP 404");
    expect(evaluateHealth(healthy, [], now, { at: hoursAgo(3), ok: true, detail: "" })).toEqual([]);
  });

  it("資料庫的免費運算額度：用掉七成就示警", () => {
    // 290 小時 × 0.25 = 72.5 單位
    const problems = evaluateHealth({ ...healthy, dbAwakeMinutes: 290 * 60 }, [], now);
    expect(problems.map((p) => p.key)).toEqual(["db-hours"]);
    expect(problems[0].text).toContain("73／100");
  });

  it("還沒到七成，但照這個速度月底前會用完，也要提早示警", () => {
    // 12 月 11 日：10 天用了 150 小時 = 37.5 單位 → 到月底約 116
    const early = new Date("2026-12-11T00:00:00Z");
    const snapshot = {
      ...healthy,
      newestScrapedAt: early.toISOString(),
      newestFirstSeenAt: early.toISOString(),
      dbAwakeMinutes: 150 * 60,
    };
    const problems = evaluateHealth(snapshot, [], early);
    expect(problems.map((p) => p.key)).toEqual(["db-hours"]);
    expect(problems[0].text).toContain("月底前用完");
    // 同樣的速度但只有 3 天的紀錄：樣本太少，不預測
    const short = { ...snapshot, dbAwakeMinutes: 45 * 60, dbMeasuredSince: "2026-12-08T00:00:00.000Z" };
    expect(evaluateHealth(short, [], early)).toEqual([]);
  });

  it("這個月中途才開始記錄時，速度只用有紀錄的那幾天來算", () => {
    // 12 月 21 日才開始記，到 30 日 10:00 用了 40 小時 = 10 單位；月底再多 1.6 天 → 不會超過
    const snapshot = { ...healthy, dbAwakeMinutes: 40 * 60, dbMeasuredSince: "2026-12-21T00:00:00.000Z" };
    expect(dbUsage(snapshot, now).projected).toBeLessThan(15);
    expect(evaluateHealth(snapshot, [], now)).toEqual([]);
  });
});

describe("decideMail", () => {
  const problems = [{ key: "no-refresh", text: "已經 50 小時沒有任何商品被更新" }];

  it("有新問題就寄；同樣的問題一天內不重複寄，隔天還在就再提醒", () => {
    const first = decideMail(problems, healthy, EMPTY_WATCHDOG_STATE, now);
    expect(first?.kind).toBe("alert");
    expect(first?.text).toContain("1. 已經 50 小時");
    const state = nextWatchdogState(EMPTY_WATCHDOG_STATE, first, problems, now);
    const soon = new Date(now.getTime() + 3 * 3600_000);
    expect(decideMail(problems, healthy, state, soon)).toBeNull();
    const nextDay = new Date(now.getTime() + 24 * 3600_000);
    expect(decideMail(problems, healthy, state, nextDay)?.kind).toBe("alert");
  });

  it("多了別種問題就立刻再寄，不等一天；同一種問題只是數字變了不算", () => {
    const state = nextWatchdogState(EMPTY_WATCHDOG_STATE, decideMail(problems, healthy, EMPTY_WATCHDOG_STATE, now), problems, now);
    const soon = new Date(now.getTime() + 3600_000);
    const more = [...problems, { key: "db-size", text: "資料庫已經用了 900 MB" }];
    expect(decideMail(more, healthy, state, soon)?.subject).toContain("2 個問題");
    const sameKind = [{ key: "no-refresh", text: "已經 51 小時沒有任何商品被更新" }];
    expect(decideMail(sameKind, healthy, state, soon)).toBeNull();
  });

  it("問題解除後寄一封已恢復，之後就安靜", () => {
    const state = nextWatchdogState(EMPTY_WATCHDOG_STATE, decideMail(problems, healthy, EMPTY_WATCHDOG_STATE, now), problems, now);
    const recovered = decideMail([], healthy, state, now);
    expect(recovered?.kind).toBe("recovered");
    const after = nextWatchdogState(state, recovered, [], now);
    expect(after.alertedKeys).toBe("");
    expect(decideMail([], healthy, after, now)).toBeNull();
  });

  it("沒有問題時，每週一（台北時間）寄一封摘要，同一週不重複", () => {
    expect(decideMail([], healthy, EMPTY_WATCHDOG_STATE, now)).toBeNull(); // 星期三
    // 2027-01-03 22:00 UTC ＝ 台北時間 1 月 4 日（星期一）06:00
    const monday = new Date("2027-01-03T22:00:00Z");
    const digest = decideMail([], healthy, EMPTY_WATCHDOG_STATE, monday);
    expect(digest?.kind).toBe("digest");
    expect(digest?.text).toContain("公開中的商品：88,000 件");
    expect(digest?.text).toContain("資料庫本月運算額度：估計已用 30／100");
    const state = nextWatchdogState(EMPTY_WATCHDOG_STATE, digest, [], monday);
    expect(decideMail([], healthy, state, new Date(monday.getTime() + 6 * 3600_000))).toBeNull();
    expect(decideMail([], healthy, state, new Date(monday.getTime() + 7 * 24 * 3600_000))?.kind).toBe("digest");
  });
});

describe("parseWatchdogState", () => {
  it("壞掉或空的狀態當成全新", () => {
    expect(parseWatchdogState(null)).toEqual(EMPTY_WATCHDOG_STATE);
    expect(parseWatchdogState("{bad")).toEqual(EMPTY_WATCHDOG_STATE);
    expect(parseWatchdogState('{"alertedAt":5}')).toEqual(EMPTY_WATCHDOG_STATE);
  });
});
