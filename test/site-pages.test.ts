import { describe, it, expect, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const current = vi.hoisted(() => ({ listing: null as unknown, ageConfirmed: false, members: [] as unknown[] }));
const calls = vi.hoisted(() => ({ group: 0, page: 0, facets: 0 }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  useRouter: () => ({ back: () => {}, refresh: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../app/item/[id]/listing", () => ({ loadPublicListing: async () => current.listing }));
vi.mock("@/lib/db/client", () => ({
  getDb: async () => ({}),
  getGroupMembers: async () => {
    calls.group += 1;
    return current.members;
  },
}));
// 訪客有沒有聲明過年滿 18 歲（正式環境讀 cookie）
vi.mock("@/lib/age-server", () => ({ ageConfirmed: async () => current.ageConfirmed }));
vi.mock("@/lib/cached-listings", () => ({
  getListingsPage: async () => {
    calls.page += 1;
    return { items: [{ ...sample, id: 9, name: "專區裡的商品" }], total: 1 };
  },
  getCachedFacets: async () => {
    calls.facets += 1;
    return { total: 1, series: [], distributors: [], stock: [] };
  },
}));

import ItemPage, { generateMetadata as itemMetadata } from "../app/item/[id]/page";
import AdultPage from "../app/adult/page";
import SpicyPage from "../app/spicy/page";
import NotFound from "../app/not-found";
import ErrorPage from "../app/error";
import GlobalError from "../app/global-error";
import PrivacyPage from "../app/privacy/page";
import AboutPage from "../app/about/page";
import SiteFooter from "../app/site-footer";

const html = (el: ReactElement) => renderToStaticMarkup(el);

const sample = vi.hoisted(() => ({
  id: 5,
  name: "測試雕像",
  distributor: "toyer",
  imageUrl: "https://example.com/a.jpg",
  stockStatus: "in_stock",
  contentRating: "general",
  series: null,
  variants: null,
  description: null,
  sourceUrl: "https://example.com/p",
  price: 1000,
  fullPrice: 1000,
  depositPrice: null,
  scrapedAt: "2020-01-01T00:00:00.000Z",
}));

const base = {
  id: 5,
  name: "測試雕像",
  distributor: "toyer",
  imageUrl: "https://example.com/a.jpg",
  stockStatus: "in_stock",
  contentRating: "general",
  series: null,
  variants: null,
  description: null,
  sourceUrl: "https://example.com/p",
  price: 1000,
  fullPrice: 1000,
  depositPrice: null,
  scrapedAt: "2020-01-01T00:00:00.000Z",
};

async function itemHtml(patch: object = {}) {
  current.listing = { ...base, ...patch };
  return html(await ItemPage({ params: Promise.resolve({ id: "5" }) }));
}

describe("商品頁", () => {
  it("大圖完整顯示，不裁切", async () => {
    expect(await itemHtml()).toContain('class="h-full w-full object-contain"');
  });

  it("舊資料提醒價格可能已變動", async () => {
    expect(await itemHtml()).toContain("價格與庫存可能已變動");
  });

  it("回報連結帶商品 id", async () => {
    expect(await itemHtml()).toContain('href="/feedback?item=5"');
  });

  it("售完時按鈕不暗示還買得到", async () => {
    const sold = await itemHtml({ stockStatus: "sold_out" });
    expect(sold).toContain("查看 ");
    expect(sold).toContain("店家頁面");
    expect(sold).not.toContain("購買");
    expect(await itemHtml()).toContain("購買");
  });

  it("版本表有訂金與全款兩欄", async () => {
    const out = await itemHtml({
      variants: [
        { label: "A款, 訂金", price: 300 },
        { label: "A款, 全款", price: 1000 },
      ],
    });
    expect(out).toMatch(/<th[^>]*>訂金/);
    expect(out).toMatch(/<th[^>]*>全款/);
    expect(out.match(/<tbody[\s\S]*<\/tbody>/)?.[0].match(/<tr/g)).toHaveLength(1);
  });

  it("同款比價：有好幾種版本的店家價格標「起」，只有一種價格的不標", async () => {
    // 這一家賣 1/6 與 1/4 兩種比例，列的是最便宜的 1/6；另一家只賣一種
    const multi = {
      ...base,
      distributor: "toystation",
      price: 5000,
      fullPrice: 5000,
      variants: [
        { label: "預購總價(需補國際運費)1/6", price: 5000 },
        { label: "預購總價(需補國際運費)1/4", price: 6530 },
      ],
    };
    const single = { ...base, id: 6, distributor: "uninhabitedisland", name: "另一家的同款", price: 7580, fullPrice: 7580 };
    current.members = [multi, single];
    try {
      const out = await itemHtml(multi);
      // 只看「同款比價」那一段的每一列（頁面上方的主要價格也會寫「起」，不能算進來）
      const section = out.slice(out.indexOf("同款比價"));
      const rows = section.match(/<li[ >][\s\S]*?<\/li>/g)?.filter((row) => row.includes("NT$")) ?? [];
      expect(rows).toHaveLength(2);
      expect(rows[0]).toContain("5,000");
      expect(rows[0]).toMatch(/5,000[\s\S]{0,120}起/);
      expect(rows[1]).toContain("7,580");
      expect(rows[1]).not.toContain("起");
      expect(out).toContain("標「起」的店家有多種版本");
    } finally {
      current.members = [];
    }
  });
});

describe("年齡聲明由伺服器把關", () => {
  const secret = { name: "不該外流的品名", imageUrl: "https://example.com/secret.jpg", sourceUrl: "https://example.com/secret-page" };

  it("商品頁：沒聲明過，性感系與 18+ 商品的品名、圖片、連結都不送出去，也不多查資料庫", async () => {
    for (const contentRating of ["suggestive", "adult"]) {
      current.ageConfirmed = false;
      calls.group = 0;
      const out = await itemHtml({ ...secret, contentRating });
      expect(out, contentRating).toContain("我已滿 18 歲");
      // 聲明畫面也要有頁尾（關於本站、隱私權政策）
      expect(out, contentRating).toContain("<footer");
      expect(out, contentRating).toContain('href="/privacy"');
      expect(out, contentRating).not.toContain("不該外流的品名");
      expect(out, contentRating).not.toContain("secret.jpg");
      expect(out, contentRating).not.toContain("secret-page");
      expect(calls.group, contentRating).toBe(0);
    }
  });

  it("商品頁：聲明過之後才送出內容；一般商品不受影響", async () => {
    current.ageConfirmed = true;
    const out = await itemHtml({ ...secret, contentRating: "adult" });
    expect(out).toContain("不該外流的品名");
    expect(out).not.toContain("我已滿 18 歲");
    current.ageConfirmed = false;
    expect(await itemHtml()).toContain("測試雕像");
  });

  it("性感系與 18+ 專區：沒聲明過就不查資料庫、不送商品", async () => {
    for (const Page of [AdultPage, SpicyPage]) {
      current.ageConfirmed = false;
      calls.page = 0;
      calls.facets = 0;
      const gated = html(await Page({ searchParams: Promise.resolve({}) }));
      expect(gated).toContain("我已滿 18 歲");
      expect(gated).toContain("<footer");
      expect(gated).toContain("<main");
      expect(gated).not.toContain("專區裡的商品");
      expect(calls.page + calls.facets).toBe(0);

      current.ageConfirmed = true;
      const open = html(await Page({ searchParams: Promise.resolve({}) }));
      expect(open).toContain("專區裡的商品");
      expect(open).not.toContain("我已滿 18 歲");
    }
    current.ageConfirmed = false;
  });
});

describe("錯誤頁與站台頁面", () => {
  it("404 有頁首搜尋與頁尾", () => {
    const out = html(createElement(NotFound));
    expect(out).toContain('type="search"');
    expect(out).toContain("<footer");
  });

  it("查不到的商品：分頁標題是「找不到頁面」，不是首頁的標題，也不讓搜尋引擎收錄", async () => {
    current.listing = null;
    const meta = await itemMetadata({ params: Promise.resolve({ id: "99999999" }) });
    expect(meta).toMatchObject({ title: "找不到頁面｜GK 比價", robots: { index: false } });
    // 查得到的商品照舊用品名當標題
    current.listing = { ...base };
    expect(await itemMetadata({ params: Promise.resolve({ id: "5" }) })).toMatchObject({ title: "測試雕像｜GK 比價" });
  });

  it("錯誤頁是中文，可再試一次或回首頁", () => {
    for (const C of [ErrorPage, GlobalError]) {
      const out = html(createElement(C, { error: new Error("secret detail"), retry: () => {} }));
      expect(out).toContain("再試一次");
      expect(out).toContain("回到首頁");
      expect(out).toContain('href="/"');
      expect(out).not.toContain("secret detail");
    }
  });

  it("頁尾有隱私權政策、沒有版本號", () => {
    const out = html(createElement(SiteFooter));
    expect(out).toContain('href="/privacy"');
    expect(out).not.toContain("v1.3");
  });

  it("隱私權政策寫出必要事項", () => {
    const out = html(createElement(PrivacyPage));
    for (const word of ["回報表單", "雜湊", "2 天", "localStorage", "Cookie", "IP", "tslw.team@gmail.com", "2026-12-31"]) {
      expect(out).toContain(word);
    }
  });

  it("關於本站不再宣稱人工審核", () => {
    const out = html(createElement(AboutPage));
    expect(out).not.toContain("人工審核");
    expect(out).not.toContain("來源引用與節錄");
    expect(out).toContain("誤判");
  });
});
