import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
}));
const series = vi.fn(async (): Promise<string[]> => ["海賊王", "七龍珠 Z"]);
vi.mock("../lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/db/client")>()),
  getDb: async () => ({}),
}));
vi.mock("../lib/db/jobs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/db/jobs")>()),
  getLandingSeries: () => series(),
}));

import robots from "../app/robots";
import sitemap from "../app/sitemap";

describe("robots.txt", () => {
  beforeEach(() => series.mockClear());

  it("只開放入口頁與熱門作品頁；商品頁、後台、API、分級專區、其他篩選都不開放", async () => {
    const all = await robots();
    const rules = Array.isArray(all.rules) ? all.rules : [all.rules];
    const everyone = rules.find((r) => r.userAgent === "*")!;
    for (const path of ["/api/", "/admin", "/adult", "/spicy", "/favorites", "/item/", "/*?"]) {
      expect(everyone.disallow).toContain(path);
    }
    // 作品頁要寫成編碼後的網址，而且用 $ 結尾（後面再接別的篩選就不算）
    expect(everyone.allow).toContain("/?series=%E6%B5%B7%E8%B3%8A%E7%8E%8B$");
    expect(everyone.allow).toContain("/?series=%E4%B8%83%E9%BE%8D%E7%8F%A0%20Z$");
    expect(all.sitemap).toBe("https://gk-price-compare.vercel.app/sitemap.xml");
  });

  it("分享連結的預覽機器人可以讀商品頁；爬得兇又沒幫助的整站不給", async () => {
    const all = await robots();
    const rules = Array.isArray(all.rules) ? all.rules : [all.rules];
    const preview = rules.find((r) => [r.userAgent].flat().includes("facebookexternalhit"))!;
    expect(preview.allow).toContain("/");
    const blocked = rules.find((r) => [r.userAgent].flat().includes("AhrefsBot"))!;
    expect(blocked.disallow).toEqual(["/"]);
  });

  it("讀不到作品清單時照樣產生（只是不含作品頁）", async () => {
    series.mockRejectedValueOnce(new Error("資料庫連不上"));
    const all = await robots();
    const rules = Array.isArray(all.rules) ? all.rules : [all.rules];
    expect(rules.find((r) => r.userAgent === "*")!.allow).toEqual(["/$"]);
  });
});

describe("網站地圖", () => {
  it("只列開放給搜尋引擎的頁面：固定頁面與熱門作品頁，不含商品頁", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain("https://gk-price-compare.vercel.app/");
    expect(urls).toContain("https://gk-price-compare.vercel.app/decor");
    expect(urls).toContain("https://gk-price-compare.vercel.app/?series=%E6%B5%B7%E8%B3%8A%E7%8E%8B");
    expect(urls.some((url) => url.includes("/item/"))).toBe(false);
    expect(urls.some((url) => /adult|spicy|admin/.test(url))).toBe(false);
  });
});
