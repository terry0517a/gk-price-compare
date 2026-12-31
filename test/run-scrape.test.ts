import { afterAll, beforeAll, expect, it, vi } from "vitest";

// runScrape 用預設連線：指到記憶體裡的資料庫
const before = process.env.DATABASE_URL;
beforeAll(() => {
  process.env.DATABASE_URL = "pglite:memory";
});
afterAll(() => {
  if (before === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = before;
});

import { getAllListings, getDb } from "../lib/db/client";
import { runScrape } from "../lib/scrape-runner";
import { HttpError } from "../lib/scrapers/fetch";
import { shopProblems } from "../lib/scrapers/report";

it("一家列表 0 筆、一家被擋、一家正常：各自回報，正常的照樣入庫，結尾整理照跑", async () => {
  const ld = (name: string) =>
    `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", name, image: "https://e.com/a.jpg", offers: { price: "5000", availability: "InStock" } })}</script>`;
  const summary = await runScrape({
    limit: 2,
    session: {
      throttleMs: 0,
      sleep: async () => {},
      log: vi.fn(),
      fetchPage: async (url) => {
        const page = (html: string) => ({ html, finalUrl: url });
        if (url.endsWith("/robots.txt")) return page(url.includes("jigk") ? "User-agent: *\nDisallow: /item/" : "");
        if (url === "https://www.toyer-gk.com/sitemap.xml") {
          // 同一頁的兩種寫法只算一個
          return page(["%E4%B8%AD", "中", "b", "c"].map((s) => `<loc>https://www.toyer-gk.com/products/${s}</loc>`).join(""));
        }
        if (url.startsWith("https://www.toyer-gk.com/products/")) return page(ld(`【預購】商品 ${url.slice(-1)}`));
        if (url === "https://jigk.com.tw/sitemap.xml") return page("<url><loc>https://jigk.com.tw/item/a</loc></url>");
        if (url.includes("toystation")) return page("<html>改版了</html>");
        throw new HttpError(url, 403);
      },
    },
  });
  const of = (id: string) => summary.shops.find((s) => s.distributor === id)!;
  expect(summary.shops).toHaveLength(9);
  expect(of("toyer")).toMatchObject({ found: 3, ok: 2, failed: 0 });
  expect(shopProblems(of("toyer"))).toEqual([]);
  expect(shopProblems(of("toystation"))).toEqual(["列表 0 筆（店家可能改版）"]);
  expect(shopProblems(of("notwogk"))[0]).toContain("列表抓取失敗");
  expect(of("jigk")).toMatchObject({ found: 1, disallowed: 1, ok: 0 });
  expect(summary.enrichment).not.toHaveProperty("error");
  expect((await getAllListings(await getDb())).map((l) => l.sourceUrl).sort()).toEqual([
    "https://www.toyer-gk.com/products/b",
    "https://www.toyer-gk.com/products/中",
  ]);
});
