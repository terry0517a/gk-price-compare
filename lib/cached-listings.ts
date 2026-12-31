import { revalidateTag, unstable_cache } from "next/cache";
import type { ProductKind } from "./product-kind";
import {
  getDb,
  getComparablePairs,
  getHomeSections,
  getListingFacets,
  getSeriesOverview,
  queryListingsPage,
} from "./db/client";
import type { ContentRating } from "./matching";
import type { ComparablePair, ListingsQuery, ListingSummary } from "./db/client";
import { GROUP_MIN_SCORE } from "./grouping";
import { isAvailable } from "./popularity";
import { priceDisplay } from "./pricing";

// 「入口頁」讀的資料經過這裡的快取：首頁區塊、篩選選單的件數、各列表不加篩選的第一頁。
// 資料一天才更新一次，這些又是大家進站第一眼看到的，沒必要每個訪客都查一次資料庫。
//
// 這不只是為了快。Neon 免費方案每月只能醒著約 400 小時，而資料庫每被叫醒一次就會醒著至少 5 分鐘。
// 入口頁有快取，「進來看一眼就走」的訪客與搜尋引擎就不會把資料庫叫醒。
//
// 刻意不快取的：搜尋、加了篩選或排序的列表、第二頁以後、商品頁。
// 這些每個人看的都不一樣，快取了也很少有第二個人用到，卻會佔掉快取每月有限的寫入額度（Vercel 免費方案 20 萬單位）；
// 而會去搜尋、往下翻、點進商品的訪客本來就在逛，資料庫為他醒著是應該的。
//
// 什麼時候更新：
// - 排程（GitHub Actions）每次跑完會呼叫 /api/revalidate 讓快取失效，接著把入口頁逐一開一次（lib/site-notify.ts）
// - 後台審核寫入後呼叫 invalidateListingsCache
// - 以上都沒發生時，最久 CACHE_SECONDS 後自動重算。設成比一天長：正常情況每晚都會被上面那一步更新，
//   不該讓它在白天自己到期（到期後第一位訪客會把資料庫叫醒）
export const LISTINGS_TAG = "listings";
const CACHE_SECONDS = 129600;

// 首頁背景裝飾用的招牌角色（海報型素材不適合當背景，耿鬼棚拍圖融合最好）
const ICONIC_CHARACTERS = ["耿鬼", "悟空", "魯夫", "可達鴨", "佐助", "皮卡丘"];
const HOME_PAIRS = 12;

// 首頁「現省多少」只放真的有得省、而且買得到的：
// 配對把握度高、兩家都還有賣、價差至少 100 元且 3% 以上；價差超過 1.6 倍的多半是配錯（不同比例／配件）。
// 任一家有好幾種版本（1/6 與 1/4、標準版與豪華版）的也不放：兩家各自「最便宜的版本」常常不是同一種，
// 拿來相減會變成拿標準版比豪華版，寫出來的「省多少」是假的（這種仍可在商品頁逐家看版本價格）。
// 同一件商品只出現一次，省最多的排前面
export function pickSavingsPairs(pairs: ComparablePair[], limit: number): ComparablePair[] {
  const seen = new Set<number>();
  return pairs
    .flatMap((p) => {
      if (p.a.fullPrice === null || p.b.fullPrice === null || p.score < GROUP_MIN_SCORE) return [];
      if (!isAvailable(p.a.name, p.a.stockStatus) || !isAvailable(p.b.name, p.b.stockStatus)) return [];
      if (priceDisplay(p.a).from || priceDisplay(p.b).from) return [];
      const hi = Math.max(p.a.fullPrice, p.b.fullPrice);
      const lo = Math.min(p.a.fullPrice, p.b.fullPrice);
      const saving = hi - lo;
      if (saving < 100 || saving < hi * 0.03 || hi > lo * 1.6) return [];
      return [{ pair: p, saving }];
    })
    .sort((x, y) => y.saving - x.saving)
    .filter(({ pair }) => {
      if (seen.has(pair.a.id) || seen.has(pair.b.id)) return false;
      seen.add(pair.a.id);
      seen.add(pair.b.id);
      return true;
    })
    .slice(0, limit)
    .map(({ pair }) => pair);
}

export const getCachedFacets = unstable_cache(
  async (contentRating: ContentRating, kind?: ProductKind) =>
    getListingFacets(await getDb(), contentRating, kind),
  ["listing-facets"],
  { revalidate: CACHE_SECONDS, tags: [LISTINGS_TAG] },
);

export const getCachedHomeSections = unstable_cache(
  async () => getHomeSections(await getDb(), ICONIC_CHARACTERS),
  ["home-sections"],
  { revalidate: CACHE_SECONDS, tags: [LISTINGS_TAG] },
);

export const getCachedSeriesOverview = unstable_cache(
  async () => getSeriesOverview(await getDb()),
  ["series-overview"],
  { revalidate: CACHE_SECONDS, tags: [LISTINGS_TAG] },
);

// 兩邊都是全款價（資料庫查詢已排除全款未知者）；全款價差仍超過 3 倍多半是版本不對等
// （例：配件包 vs 本體），比了會誤導
export const getCachedComparablePairs = unstable_cache(
  async () =>
    pickSavingsPairs(await getComparablePairs(await getDb(), HOME_PAIRS * 40), HOME_PAIRS),
  ["home-pairs"],
  { revalidate: CACHE_SECONDS, tags: [LISTINGS_TAG] },
);

// 不加任何篩選的第一頁（只分分級、公仔或周邊、哪個作品）。參數攤平成基本型別：
// 快取用參數當鑰匙，物件的欄位順序不同會被當成不同的鑰匙
const cachedLandingPage = unstable_cache(
  async (contentRating: ContentRating, kind: ProductKind | "", series: string, limit: number) =>
    queryListingsPage(await getDb(), {
      contentRating,
      q: "",
      distributor: "",
      stock: "",
      series,
      sort: "popular",
      offset: 0,
      limit,
      ...(kind ? { kind } : {}),
    }),
  ["listings-landing"],
  { revalidate: CACHE_SECONDS, tags: [LISTINGS_TAG] },
);

/** 是不是「入口頁」的查詢：沒搜尋、沒篩選、預設排序、第一頁 */
export function isLandingQuery(query: ListingsQuery): boolean {
  return (
    query.q === "" &&
    query.distributor === "" &&
    query.stock === "" &&
    query.sort === "popular" &&
    query.offset === 0 &&
    !query.includeUnavailable
  );
}

/** 頁面用的列表第一頁（含總件數）：入口頁走快取，其餘直接查 */
export async function getListingsPage(
  query: ListingsQuery,
): Promise<{ items: ListingSummary[]; total: number }> {
  if (isLandingQuery(query)) {
    return cachedLandingPage(query.contentRating, query.kind ?? "", query.series, query.limit);
  }
  return queryListingsPage(await getDb(), query);
}

// 立即失效（不用 "max" 的「先給舊資料、背景再更新」）：被隱藏或改成成人的商品
// 不能在首頁精選／最新區塊多留一次
export function invalidateListingsCache(): void {
  revalidateTag(LISTINGS_TAG, { expire: 0 });
}
