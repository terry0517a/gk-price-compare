import { describe, expect, it } from "vitest";
import { fetchEasystoreIndex } from "../../lib/scrapers/sitemap";

const ORIGIN = "https://shop.example";
const PLAIN = `${ORIGIN}/sitemap_products.xml`;
const WITH_PARAMS = `${ORIGIN}/sitemap_products.xml?page=1&limit=500`;

// EasyStore 的商品清單索引是即時產生的，偶爾慢到逾時；兩個網址內容相同但各自快取。
// 2026-12-31 實測 GK國度：帶參數的 60 秒後回 504，不帶參數的 14 秒就有
describe("fetchEasystoreIndex", () => {
  it("用店家 sitemap 裡列的網址（不帶參數），抓得到就不再多抓", async () => {
    const asked: string[] = [];
    const xml = await fetchEasystoreIndex(async (url) => {
      asked.push(url);
      return "<sitemapindex/>";
    }, ORIGIN);
    expect(xml).toBe("<sitemapindex/>");
    expect(asked).toEqual([PLAIN]);
  });

  it("第一個網址逾時就改用另一個", async () => {
    const asked: string[] = [];
    const xml = await fetchEasystoreIndex(async (url) => {
      asked.push(url);
      if (url === PLAIN) throw new Error("The operation was aborted due to timeout");
      return "<ok/>";
    }, ORIGIN);
    expect(xml).toBe("<ok/>");
    expect(asked).toEqual([PLAIN, WITH_PARAMS]);
  });

  it("兩個都抓不到才算失敗", async () => {
    await expect(
      fetchEasystoreIndex(async () => {
        throw new Error("HTTP 504");
      }, ORIGIN),
    ).rejects.toThrow("HTTP 504");
  });
});
