import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// 回應送出後才執行的工作：測試裡記下來，需要時手動執行
const afterTasks: (() => unknown)[] = [];
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    afterTasks.push(task);
  },
}));
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

const db = { execute: vi.fn(), batch: vi.fn() };
const queryPage = vi.fn(async () => ({ items: [], total: null }));
// id 是 3 的倍數當作性感系、7 的倍數當作 18+，其餘是一般商品
const ratingOf = (id: number) => (id % 7 === 0 ? "adult" : id % 3 === 0 ? "suggestive" : "general");
const byIds = vi.fn(async (_db: unknown, ids: number[]) => ids.map((id) => ({ id, contentRating: ratingOf(id) })));
vi.mock("@/lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/db/client")>()),
  getDb: async () => db,
  databaseUrl: () => "postgres://u:p@h/d",
  isWriteBlocked: () => false,
  queryListingsPage: (...args: unknown[]) => queryPage(...(args as [])),
  getListingsByIds: (d: unknown, ids: number[]) => byIds(d, ids),
}));
const submit = vi.fn(async (): Promise<"ok" | "throttled" | "duplicate"> => "ok");
const recordViews = vi.fn(async (_db: unknown, hits: unknown[]) => hits.length);
vi.mock("@/lib/db/limits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/db/limits")>()),
  submitFeedback: (...args: unknown[]) => submit(...(args as [])),
  recordItemViews: (d: unknown, hits: unknown[]) => recordViews(d, hits),
}));
const notifyMail = vi.fn(async () => true);
const sendMail = vi.fn(async () => true);
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/email")>()),
  sendFeedbackNotification: (...args: unknown[]) => notifyMail(...(args as [])),
  sendEmail: (...args: unknown[]) => sendMail(...(args as [])),
}));
const snapshot = vi.fn();
const siteState = new Map<string, string>();
vi.mock("@/lib/db/jobs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/db/jobs")>()),
  getHealthSnapshot: (...args: unknown[]) => snapshot(...args),
  listJobRuns: async () => [],
  getSiteState: async (_db: unknown, key: string) => siteState.get(key) ?? null,
  setSiteState: async (_db: unknown, key: string, value: string) => {
    siteState.set(key, value);
  },
}));

import { revalidateTag } from "next/cache";
import { GET as health } from "../app/api/health/route";
import { GET as adminHealth } from "../app/api/admin/health/route";
import { GET as listings } from "../app/api/listings/route";
import { POST as view } from "../app/api/view/route";
import { POST as feedback } from "../app/api/feedback/route";
import { POST as revalidate } from "../app/api/revalidate/route";
import { GET as watchdog } from "../app/api/cron/watchdog/route";
import { GET as testEmailStatus, POST as testEmailSend } from "../app/api/admin/test-email/route";
import { bufferedViewCount, resetViewBuffer } from "../lib/view-buffer";
import { resetDbActivity } from "../lib/db-activity";
import { siteSecret } from "../lib/site-secret";

const ADMIN = `Basic ${Buffer.from("boss:correct-horse").toString("base64")}`;
let ipCounter = 0;
// 每個測試用不同的來源 IP，互不影響限流
const freshIp = () => `203.0.113.${(ipCounter += 1)}`;

function json(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": freshIp(), ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const get = (url: string, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${url}`, { headers: { "x-real-ip": freshIp(), ...headers } });

beforeEach(() => {
  vi.clearAllMocks();
  afterTasks.length = 0;
  siteState.clear();
  resetViewBuffer();
  resetDbActivity();
  process.env.ADMIN_USER = "boss";
  process.env.ADMIN_PASSWORD = "correct-horse";
  delete process.env.CRON_SECRET;
  delete process.env.SITE_SECRET;
});

describe("/api/health（公開）", () => {
  it("只回報網站活著，不查資料庫、不透露任何內部狀態", async () => {
    const response = health();
    expect(await response.json()).toEqual({ ok: true });
    expect(db.execute).not.toHaveBeenCalled();
    expect(db.batch).not.toHaveBeenCalled();
  });
});

describe("/api/admin/health", () => {
  it("沒帶後台帳密就當作不存在", async () => {
    expect((await adminHealth(get("/api/admin/health"))).status).toBe(404);
    expect(db.batch).not.toHaveBeenCalled();
  });

  it("帶對帳密才給診斷資訊", async () => {
    db.batch.mockResolvedValueOnce([
      { rows: [{ count: 10 }] },
      { rows: [{ count: 2 }] },
      { rows: [{ bytes: 50 * 1024 * 1024 }] },
    ]);
    const response = await adminHealth(get("/api/admin/health", { authorization: ADMIN }));
    expect(await response.json()).toMatchObject({ ok: true, listingCount: 10, pendingReview: 2, databaseMb: 50 });
  });
});

describe("/api/listings", () => {
  it("載入更多：結果可以讓 CDN 短暫共用", async () => {
    const response = await listings(get("/api/listings?rating=general&offset=24"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("s-maxage=300");
    expect(queryPage).toHaveBeenCalledWith(db, expect.objectContaining({ offset: 24, contentRating: "general" }), false);
  });

  it("分級參數不對回 400（待審商品沒有對應的分級，怎麼改網址都拿不到）", async () => {
    expect((await listings(get("/api/listings?rating=pending"))).status).toBe(400);
    expect((await listings(get("/api/listings"))).status).toBe(400);
  });

  it("搜尋字夾帶 NUL 字元不會讓查詢失敗", async () => {
    await listings(get("/api/listings?rating=general&q=%E9%AD%AF%00%E5%A4%AB"));
    const query = (queryPage.mock.calls[0] as unknown[])[1] as { q: string };
    expect(query.q).not.toContain("\u0000");
  });

  it("收藏清單：只收合理的 id，一次最多 48 件，而且不放共用快取", async () => {
    const ids = [...Array.from({ length: 60 }, (_, i) => i + 1), 1, 2].join(",");
    const response = await listings(get(`/api/listings?ids=${ids},abc,-5,99999999999,1.5`));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const asked = byIds.mock.calls[0][1];
    expect(asked).toHaveLength(48);
    expect(asked.every((id) => Number.isInteger(id) && id > 0)).toBe(true);
    expect(new Set(asked).size).toBe(48);
  });

  it("同一個來源短時間內請求太多次會被擋", async () => {
    const ip = freshIp();
    let last = 200;
    for (let i = 0; i < 301; i++) {
      last = (await listings(get("/api/listings?rating=general", { "x-real-ip": ip }))).status;
    }
    expect(last).toBe(429);
  });

  it("沒聲明過年滿 18 歲：性感系與 18+ 一件都不給，也不查資料庫", async () => {
    for (const rating of ["suggestive", "adult"]) {
      const response = await listings(get(`/api/listings?rating=${rating}&offset=0`));
      expect(response.status, rating).toBe(403);
      expect(response.headers.get("cache-control"), rating).toBe("private, no-store");
    }
    // 亂填的 cookie 值不算
    expect((await listings(get("/api/listings?rating=adult", { cookie: "gk_age=yes" }))).status).toBe(403);
    expect(queryPage).not.toHaveBeenCalled();
  });

  it("聲明過才給性感系與 18+，而且結果不放共用快取（不然沒聲明的人會從 CDN 拿到）", async () => {
    for (const rating of ["suggestive", "adult"]) {
      const response = await listings(get(`/api/listings?rating=${rating}&offset=24`, { cookie: "theme=dark; gk_age=1" }));
      expect(response.status, rating).toBe(200);
      expect(response.headers.get("cache-control"), rating).toBe("private, no-store");
    }
    expect(queryPage).toHaveBeenCalledTimes(2);
  });

  it("收藏清單：沒聲明過只給一般商品，並回報有幾件沒給", async () => {
    const hidden = await (await listings(get("/api/listings?ids=1,2,3,6,7,14"))).json();
    expect(hidden.items.map((l: { id: number }) => l.id)).toEqual([1, 2]);
    expect(hidden.held).toBe(4);
    const open = await (await listings(get("/api/listings?ids=1,2,3,6,7,14", { cookie: "gk_age=1" }))).json();
    expect(open.items).toHaveLength(6);
    expect(open.held).toBe(0);
  });
});

describe("/api/view", () => {
  it("記進緩衝；資料庫沒醒著時每小時最多主動寫一次", async () => {
    expect((await view(json("/api/view", { id: 7 }))).status).toBe(200);
    expect(bufferedViewCount()).toBe(1);
    expect(afterTasks).toHaveLength(1);
    await afterTasks[0]();
    expect(recordViews).toHaveBeenCalledTimes(1);
    expect(recordViews.mock.calls[0][1]).toEqual([
      { listingId: 7, visitor: expect.stringMatching(/^[\w-]{22}$/), day: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) },
    ]);
    expect(bufferedViewCount()).toBe(0);

    await view(json("/api/view", { id: 8 }));
    expect(bufferedViewCount()).toBe(1);
    // 這次沒有排寫入：剛才那次寫入不算「資料庫醒著」的依據
    expect(afterTasks).toHaveLength(1);
  });

  it("不存原始 IP：同一個來源同一天看同一件只留一筆", async () => {
    const headers = { "x-real-ip": "198.51.100.7" };
    await view(json("/api/view", { id: 7 }, headers));
    await view(json("/api/view", { id: 7 }, headers));
    expect(bufferedViewCount()).toBe(1);
    await afterTasks[0]();
    expect(JSON.stringify(recordViews.mock.calls)).not.toContain("198.51.100.7");
  });

  it("格式不對的請求直接拒絕", async () => {
    expect((await view(json("/api/view", { id: "abc" }))).status).toBe(400);
    expect((await view(json("/api/view", { id: 99999999999 }))).status).toBe(400);
    expect((await view(json("/api/view", "{}", { "content-type": "text/plain" }))).status).toBe(415);
    expect((await view(json("/api/view", { id: 1, pad: "x".repeat(600) }))).status).toBe(413);
    expect(bufferedViewCount()).toBe(0);
  });
});

describe("/api/feedback", () => {
  it("存進資料庫後才寄通知信，而且是在回應送出之後", async () => {
    const response = await feedback(json("/api/feedback", { message: "價格怪怪的", contact: "" }));
    expect(response.status).toBe(200);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(notifyMail).not.toHaveBeenCalled();
    await afterTasks[0]();
    expect(notifyMail).toHaveBeenCalledWith("issue", "價格怪怪的", null);
  });

  it("蜜罐欄位有填：假裝成功，不存也不寄", async () => {
    const response = await feedback(json("/api/feedback", { message: "買粉絲", website: "http://spam.example" }));
    expect(response.status).toBe(200);
    expect(submit).not.toHaveBeenCalled();
    expect(afterTasks).toHaveLength(0);
  });

  it("內容裡的 NUL 字元會被去掉（PostgreSQL 不接受）", async () => {
    await feedback(json("/api/feedback", { message: "價格\u0000有問題" }));
    expect((submit.mock.calls[0] as unknown[])[1]).toMatchObject({ message: "價格有問題" });
  });

  it("被限流或內容重複時不寄信", async () => {
    submit.mockResolvedValueOnce("throttled");
    expect((await feedback(json("/api/feedback", { message: "a" }))).status).toBe(429);
    submit.mockResolvedValueOnce("duplicate");
    expect((await feedback(json("/api/feedback", { message: "a" }))).status).toBe(200);
    expect(afterTasks).toHaveLength(0);
  });

  it("同一個來源連續送太多次，還沒碰資料庫就擋下", async () => {
    const headers = { "x-real-ip": freshIp() };
    let last = 200;
    for (let i = 0; i < 11; i++) {
      last = (await feedback(json("/api/feedback", { message: `第 ${i} 則` }, headers))).status;
    }
    expect(last).toBe(429);
    expect(submit).toHaveBeenCalledTimes(10);
  });

  it("太大、不是 JSON、空白內容都拒絕", async () => {
    expect((await feedback(json("/api/feedback", { message: "x".repeat(20000) }))).status).toBe(413);
    expect((await feedback(json("/api/feedback", "message=hi", { "content-type": "text/plain" }))).status).toBe(415);
    expect((await feedback(json("/api/feedback", { message: "   " }))).status).toBe(400);
    expect((await feedback(json("/api/feedback", { message: "合作", category: "partnership", contact: "不是信箱" }))).status).toBe(400);
    expect(submit).not.toHaveBeenCalled();
  });
});

describe("/api/revalidate", () => {
  const call = (token: string | null) =>
    revalidate(
      new NextRequest("http://localhost/api/revalidate", {
        method: "POST",
        headers: token === null ? {} : { authorization: `Bearer ${token}` },
      }),
    );

  it("帶對通行碼才會讓快取失效", async () => {
    expect((await call(siteSecret("revalidate"))).status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledWith("listings", { expire: 0 });
  });

  it("沒帶或帶錯通行碼：看起來就像這支不存在", async () => {
    expect((await call(null)).status).toBe(404);
    expect((await call("guess")).status).toBe(404);
    // 別種用途的通行碼不能拿來用
    expect((await call(siteSecret("visitor"))).status).toBe(404);
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});

describe("/api/cron/watchdog", () => {
  const healthy = {
    newestScrapedAt: new Date().toISOString(),
    newestFirstSeenAt: new Date().toISOString(),
    approved: 100,
    pending: 0,
    newThisWeek: 5,
    refreshedLastDay: 50,
    staleOver30Days: 0,
    databaseBytes: 1024,
    viewsLast7Days: 0,
    feedbackLast7Days: 0,
    dbAwakeMinutes: 0,
    dbMeasuredSince: null,
  };

  it("發現問題就寄信，並記下已經通知過", async () => {
    snapshot.mockResolvedValue({ ...healthy, newestScrapedAt: new Date(Date.now() - 60 * 3600_000).toISOString() });
    const response = await watchdog(get("/api/cron/watchdog"));
    expect(await response.json()).toEqual({ ok: true });
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect((sendMail.mock.calls[0] as unknown[])[0]).toContain("自動流程有 1 個問題");
    expect(JSON.parse(siteState.get("watchdog")!).alertedKeys).toBe("no-refresh");
    // 同樣的問題再檢查一次：不重複寄
    await watchdog(get("/api/cron/watchdog"));
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("信寄不出去時不記成已通知，下次還會再試", async () => {
    snapshot.mockResolvedValue({ ...healthy, pending: 9999 });
    sendMail.mockResolvedValueOnce(false);
    await watchdog(get("/api/cron/watchdog"));
    expect(siteState.has("watchdog")).toBe(false);
  });

  it("排程通知網站失敗的紀錄也會變成告警", async () => {
    snapshot.mockResolvedValue(healthy);
    siteState.set("notify", JSON.stringify({ at: new Date().toISOString(), ok: false, detail: "網站回應 HTTP 404" }));
    await watchdog(get("/api/cron/watchdog"));
    expect((sendMail.mock.calls[0] as unknown[])[1]).toContain("HTTP 404");
  });

  it("有設 CRON_SECRET 時必須帶對", async () => {
    snapshot.mockResolvedValue(healthy);
    process.env.CRON_SECRET = "s3cret-value";
    expect((await watchdog(get("/api/cron/watchdog"))).status).toBe(404);
    expect((await watchdog(get("/api/cron/watchdog", { authorization: "Bearer nope" }))).status).toBe(404);
    expect(snapshot).not.toHaveBeenCalled();
    expect((await watchdog(get("/api/cron/watchdog", { authorization: "Bearer s3cret-value" }))).status).toBe(200);
  });

  it("回應不含任何內部資訊", async () => {
    snapshot.mockResolvedValue({ ...healthy, pending: 9999 });
    const body = await (await watchdog(get("/api/cron/watchdog"))).text();
    expect(body).toBe('{"ok":true}');
  });
});

describe("/api/admin/test-email", () => {
  it("沒帶後台帳密就當作不存在", async () => {
    expect((await testEmailStatus(get("/api/admin/test-email?id=abc"))).status).toBe(404);
    expect((await testEmailSend(json("/api/admin/test-email", {}))).status).toBe(404);
  });

  it("查寄送狀態時，信件編號只收合理的格式", async () => {
    process.env.RESEND_API_KEY = "test-key";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    for (const id of ["../domains", "abc?x=1", "a/b", ""]) {
      const response = await testEmailStatus(
        get(`/api/admin/test-email?id=${encodeURIComponent(id)}`, { authorization: ADMIN }),
      );
      expect(response.status).toBe(400);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    delete process.env.RESEND_API_KEY;
  });
});
