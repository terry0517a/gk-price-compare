import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy, isAdminPath, isCrossSiteWrite, resetLoginThrottle, LOGIN_MAX_FAILURES } from "../proxy";

function req(
  path: string,
  user?: string,
  password?: string,
  init: { method?: string; headers?: Record<string, string> } = {},
) {
  const headers = new Headers(init.headers);
  if (user !== undefined) {
    headers.set("authorization", "Basic " + Buffer.from(`${user}:${password}`).toString("base64"));
  }
  return new NextRequest(`http://localhost${path}`, { headers, method: init.method ?? "GET" });
}

describe("proxy", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    resetLoginThrottle();
    process.env.AUTH_USER = "site";
    process.env.AUTH_PASSWORD = "site-pw";
    process.env.ADMIN_USER = "admin";
    process.env.ADMIN_PASSWORD = "admin-pw";
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it("把手動抓取列為後台路徑", () => {
    expect(isAdminPath("/api/scrape")).toBe(true);
    expect(isAdminPath("/admin/review")).toBe(true);
    expect(isAdminPath("/api/listings")).toBe(false);
  });

  it("站台密碼不能觸發 /api/scrape", () => {
    expect(proxy(req("/api/scrape", "site", "site-pw")).status).toBe(401);
  });

  it("後台密碼可以觸發 /api/scrape", () => {
    expect(proxy(req("/api/scrape", "admin", "admin-pw")).status).toBe(200);
  });

  it("未設定後台密碼時 /api/scrape 回 404", () => {
    delete process.env.ADMIN_USER;
    expect(proxy(req("/api/scrape", "site", "site-pw")).status).toBe(404);
  });

  it("站台頁面：密碼對才放行，錯或缺都回 401", () => {
    expect(proxy(req("/", "site", "site-pw")).status).toBe(200);
    expect(proxy(req("/", "site", "wrong")).status).toBe(401);
    expect(proxy(req("/", "wrong", "site-pw")).status).toBe(401);
    expect(proxy(req("/")).status).toBe(401);
  });

  // 後台用的是 Basic 驗證：瀏覽器會替「任何網站發出的請求」自動附上已記住的帳密，
  // 所以別的網頁可以偷偷用站長的身分送出請求。有副作用的請求必須確定是從本站發出的
  describe("跨站請求", () => {
    it("別的網站送來的寫入請求一律擋下，即使帶著正確的後台帳密", () => {
      const crossSite = req("/api/admin/review", "admin", "admin-pw", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site", origin: "https://evil.example" },
      });
      expect(proxy(crossSite).status).toBe(403);
      // 同一個註冊網域的其他子網域（same-site）也不算自己人
      const sameSite = req("/api/admin/review", "admin", "admin-pw", {
        method: "POST",
        headers: { "sec-fetch-site": "same-site" },
      });
      expect(proxy(sameSite).status).toBe(403);
    });

    it("舊瀏覽器沒有 Sec-Fetch-Site 時改看 Origin", () => {
      const evil = req("/api/admin/review", "admin", "admin-pw", {
        method: "POST",
        headers: { origin: "https://evil.example" },
      });
      expect(proxy(evil).status).toBe(403);
      const own = req("/api/admin/review", "admin", "admin-pw", {
        method: "POST",
        headers: { origin: "http://localhost", host: "localhost" },
      });
      expect(proxy(own).status).toBe(200);
    });

    it("本站自己送出的寫入、以及不是瀏覽器的工具（沒有這些標頭）照常放行", () => {
      const sameOrigin = req("/api/admin/review", "admin", "admin-pw", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" },
      });
      expect(proxy(sameOrigin).status).toBe(200);
      expect(proxy(req("/api/admin/review", "admin", "admin-pw", { method: "POST" })).status).toBe(200);
    });

    it("公開的寫入端點（回報表單、瀏覽計數）也擋跨站請求", () => {
      const crossSite = req("/api/feedback", "site", "site-pw", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
      });
      expect(proxy(crossSite).status).toBe(403);
    });

    it("讀取（GET）不受影響：從別的網站點連結進來是正常的", () => {
      const nav = req("/", "site", "site-pw", { headers: { "sec-fetch-site": "cross-site" } });
      expect(proxy(nav).status).toBe(200);
      expect(isCrossSiteWrite(nav)).toBe(false);
    });
  });

  describe("密碼猜測限流", () => {
    const from = (ip: string) => ({ headers: { "x-real-ip": ip } });

    it("同一個來源連續猜錯後台密碼太多次就暫時鎖住，連正確密碼也不受理", () => {
      for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
        expect(proxy(req("/admin", "admin", `guess-${i}`, from("203.0.113.9"))).status).toBe(401);
      }
      const locked = proxy(req("/admin", "admin", "admin-pw", from("203.0.113.9")));
      expect(locked.status).toBe(429);
      expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    });

    it("不影響其他來源，也不會把「還沒輸入密碼」算成猜錯", () => {
      for (let i = 0; i < LOGIN_MAX_FAILURES; i++) proxy(req("/admin", "admin", "x", from("203.0.113.9")));
      expect(proxy(req("/admin", "admin", "admin-pw", from("198.51.100.4"))).status).toBe(200);
      resetLoginThrottle();
      for (let i = 0; i < LOGIN_MAX_FAILURES + 5; i++) {
        expect(proxy(req("/admin", undefined, undefined, from("203.0.113.9"))).status).toBe(401);
      }
      expect(proxy(req("/admin", "admin", "admin-pw", from("203.0.113.9"))).status).toBe(200);
    });

    it("登入成功後重新計數", () => {
      for (let i = 0; i < LOGIN_MAX_FAILURES - 1; i++) proxy(req("/admin", "admin", "x", from("203.0.113.9")));
      expect(proxy(req("/admin", "admin", "admin-pw", from("203.0.113.9"))).status).toBe(200);
      for (let i = 0; i < LOGIN_MAX_FAILURES - 1; i++) proxy(req("/admin", "admin", "x", from("203.0.113.9")));
      expect(proxy(req("/admin", "admin", "admin-pw", from("203.0.113.9"))).status).toBe(200);
    });
  });

  describe("不需要站台密碼的機器端點", () => {
    it("排程通知與看門狗有自己的驗證，不套站台密碼", () => {
      expect(proxy(req("/api/revalidate", undefined, undefined, { method: "POST" })).status).toBe(200);
      expect(proxy(req("/api/cron/watchdog")).status).toBe(200);
    });

    it("名稱相近的其他路徑仍然要密碼", () => {
      expect(proxy(req("/api/revalidate-all")).status).toBe(401);
      expect(proxy(req("/api/cronjob")).status).toBe(401);
    });
  });
});
