import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseProductPage as parseEasyStore, extractProductJson } from "../../lib/scrapers/kytoyscollection";
import { extractProductUrls as extractOnegotoysUrls } from "../../lib/scrapers/onegotoys";
import {
  parseProductPage as parseScc,
  extractProductUrlsFromSitemap as sccSitemapUrls,
  fetchProductSitemap as fetchSccSitemap,
} from "../../lib/scrapers/scctoys";
import { parseProductPage as parseJigk, extractItemUrlsFromSitemap as jigkSitemapUrls } from "../../lib/scrapers/jigk";
import { parseSitemapEntries, newestByLastmod } from "../../lib/scrapers/sitemap";

const fx = (name: string) => fs.readFileSync(path.join(__dirname, "..", "fixtures", name), "utf-8");

// 2026-10-29 名單（Terry 10-25 給的代理商）：不二GK、GK國度、玩購三家是 EasyStore，
// 與夢迴玩物、無人島同一套嵌入 JSON；SCC 玩具屋是 Shopline，吉Toys 是 bvshop，
// 兩者商品頁都有 schema.org Product 的 JSON-LD。

describe("EasyStore 嵌入 JSON 截取（不二GK / GK國度）", () => {
  it("不二GK：描述裡含 '},' 也能完整截到 product 物件", () => {
    // 舊的懶惰正規式在這頁會在描述中途截斷，JSON.parse 失敗
    const data = extractProductJson(fx("notwogk-product.html")) as { name: string; price: number };
    expect(data.name).toContain("凱多");
    expect(data.price).toBe(6000);
  });

  it("不二GK：單一版本 → variants 為 null，價格 6000", () => {
    const p = parseEasyStore(fx("notwogk-product.html"));
    expect(p.price).toBe(6000);
    expect(p.variants).toBeNull();
    expect(p.imageUrl).toMatch(/^https?:\/\//);
    expect(p.stockStatus).toBe("in_stock");
  });

  it("GK國度：全款／訂金兩個版本，價格取最低（訂金）", () => {
    const p = parseEasyStore(fx("gknation-product.html"));
    expect(p.name).toContain("時崎狂三");
    expect(p.price).toBe(2330);
    expect(p.stockStatus).toBe("preorder"); // 名稱無「預購」，但版本是訂金／全款
    expect(p.variants).toEqual([
      { label: expect.stringContaining("全款"), price: 5660 },
      { label: expect.stringContaining("訂金"), price: 2330 },
    ]);
  });
});

describe("玩購 onegotoys", () => {
  it("從『人氣推薦』分類頁抽出商品網址（去掉 collection 前綴與查詢字串）", () => {
    const urls = extractOnegotoysUrls(fx("onegotoys-collection.html"));
    expect(urls.length).toBeGreaterThanOrEqual(40);
    for (const u of urls) {
      expect(u).toMatch(/^https:\/\/onegotoys\.easy\.co\/products\/[^/?#]+$/);
    }
    expect(new Set(urls).size).toBe(urls.length);
  });
});

describe("SCC 玩具屋 scctoys（Shopline）", () => {
  it("商品頁：從 Product JSON-LD 取名稱、價格、圖片；名稱含預購 → preorder", () => {
    const p = parseScc(fx("scctoys-product.html"));
    expect(p.name).toContain("性轉馬份");
    expect(p.price).toBe(7080);
    expect(p.stockStatus).toBe("preorder");
    expect(p.imageUrl).toMatch(/^https:\/\/img\.shoplineapp\.com\//);
  });

  it("商品頁：內嵌 variations 取出訂金與全款版本", () => {
    expect(parseScc(fx("scctoys-product.html")).variants).toEqual([
      { label: "先行優惠價, 全款（未含國際運費）", price: 7080 },
      { label: "先行優惠價, 訂金（未含國際運費）", price: 2830 },
      { label: "原價, 全款（未含國際運費）", price: 7590 },
      { label: "原價, 訂金（未含國際運費）", price: 3040 },
    ]);
  });

  it("sitemap：只取商品頁，依 lastmod 新→舊", () => {
    const urls = sccSitemapUrls(fx("scctoys-sitemap.xml"), 5);
    expect(urls).toHaveLength(5);
    for (const u of urls) expect(u).toMatch(/^https:\/\/www\.scctoys\.com\.tw\/products\//);
  });

  it("sitemap 變成索引時改抓繁中子 sitemap", async () => {
    const index = `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://www.scctoys.com.tw/sitemap.xml?locale=zh-hant</loc></sitemap>
  <sitemap><loc>https://www.scctoys.com.tw/sitemap.xml?locale=default</loc></sitemap>
</sitemapindex>`;
    const requested: string[] = [];
    const xml = await fetchSccSitemap(async (u) => {
      requested.push(u);
      return u.endsWith("sitemap.xml") ? index : fx("scctoys-sitemap.xml");
    });
    expect(requested).toEqual([
      "https://www.scctoys.com.tw/sitemap.xml",
      "https://www.scctoys.com.tw/sitemap.xml?locale=zh-hant",
    ]);
    expect(sccSitemapUrls(xml, 5)).toHaveLength(5);
  });

  it("sitemap 不是索引時直接用", async () => {
    const xml = await fetchSccSitemap(async () => fx("scctoys-sitemap.xml"));
    expect(sccSitemapUrls(xml, 5)).toHaveLength(5);
  });
});

describe("吉Toys jigk（bvshop）", () => {
  it("商品頁：Product JSON-LD，現貨 → in_stock", () => {
    const p = parseJigk(fx("jigk-product.html"));
    expect(p.name).toContain("XY皮卡丘噴火龍");
    expect(p.price).toBe(14500);
    expect(p.stockStatus).toBe("in_stock");
    expect(p.imageUrl).toMatch(/^https:\/\/image\.bvshop\.tw\//);
    // 描述來自 og:description（JSON-LD 的 description 是 null）
    expect(p.description).toContain("寶可夢研究所");
  });

  it("商品頁：Nuxt payload 的 specs 取出各版本實際售價（buy_price）", () => {
    expect(parseJigk(fx("jigk-product.html")).variants).toEqual([
      { label: "X噴", price: 8000 },
      { label: "Y噴", price: 8000 },
      { label: "XY噴一套", price: 14500 },
    ]);
  });

  it("商品頁沒有版本時，從說明文字讀出產品價格與定金", () => {
    const html = `<html><head>
      <meta property="og:description" content="限量：不限量產品價格：9200元產品定金：2000元(以上不含國際運費)">
      <script type="application/ld+json">{"@type":"Product","name":"【預購】鬼刀 海琴煙","offers":{"price":"2000","availability":"InStock"}}</script>
      </head></html>`;
    expect(parseJigk(html).variants).toEqual([
      { label: "全款", price: 9200 },
      { label: "訂金", price: 2000 },
    ]);
  });

  it("sitemap：取 /item/ 網址", () => {
    const xml = `<urlset><url><loc>https://jigk.com.tw/</loc></url>
      <url><loc>https://jigk.com.tw/item/pd1</loc><lastmod>2026-10-29</lastmod></url>
      <url><loc>https://jigk.com.tw/category/x</loc></url>
      <url><loc>https://jigk.com.tw/item/pd2</loc><lastmod>2026-10-29</lastmod></url></urlset>`;
    expect(jigkSitemapUrls(xml)).toEqual(["https://jigk.com.tw/item/pd1", "https://jigk.com.tw/item/pd2"]);
  });
});

describe("sitemap 工具", () => {
  const xml = `<urlset>
    <url><loc>https://x/products/a</loc><lastmod>2026-10-01T00:00:00+00:00</lastmod></url>
    <url><loc>https://x/products/b</loc><lastmod>2026-10-28T00:00:00+00:00</lastmod></url>
    <url><loc>https://x/pages/about</loc><lastmod>2026-10-29</lastmod></url>
    <url><loc>https://x/products/c</loc></url>
  </urlset>`;

  it("parseSitemapEntries 回傳 loc 與 lastmod（缺 lastmod 給空字串）", () => {
    expect(parseSitemapEntries(xml)).toEqual([
      { url: "https://x/products/a", lastmod: "2026-10-01T00:00:00+00:00" },
      { url: "https://x/products/b", lastmod: "2026-10-28T00:00:00+00:00" },
      { url: "https://x/pages/about", lastmod: "2026-10-29" },
      { url: "https://x/products/c", lastmod: "" },
    ]);
  });

  it("newestByLastmod 依 lastmod 新→舊、無日期排最後、可過濾與限量", () => {
    const picked = newestByLastmod(parseSitemapEntries(xml), 2, (u) => u.includes("/products/"));
    expect(picked).toEqual(["https://x/products/b", "https://x/products/a"]);
  });
});
