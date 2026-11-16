import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy, isAdminPath } from "../proxy";

function req(path: string, user?: string, password?: string) {
  const headers = new Headers();
  if (user !== undefined) {
    headers.set("authorization", "Basic " + Buffer.from(`${user}:${password}`).toString("base64"));
  }
  return new NextRequest(`http://localhost${path}`, { headers });
}

describe("proxy", () => {
  const saved = { ...process.env };
  beforeEach(() => {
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
});
