import { revalidateTag, unstable_cache } from "next/cache";
import type { ProductKind } from "./product-kind";
import {
  getDb,
  getComparablePairs,
  getHomeSections,
  getListingFacets,
  getSeriesOverview,
} from "./db/client";
import type { ContentRating } from "./matching";
import type { ComparablePair } from "./db/client";
import { GROUP_MIN_SCORE } from "./grouping";
import { isAvailable } from "./popularity";

// 首頁區塊與篩選選單計數：資料一天才抓一次，不必每個訪客都重查資料庫。
// 一天自動重算一次（每次重算都要掃過全部公開商品，沒必要每小時做一次）；
// 後台審核寫入後呼叫 invalidateListingsCache 立即更新
export const LISTINGS_TAG = "listings";
// 2026-12-20 由一天改為一小時：排程（GitHub Actions）直接寫資料庫、通知不到網站清快取，
// 一天的快取會讓首頁區塊與「更新時間」落後抓取結果最多 24 小時
const CACHE_SECONDS = 3600;

// 首頁背景裝飾用的招牌角色（海報型素材不適合當背景，耿鬼棚拍圖融合最好）
const ICONIC_CHARACTERS = ["耿鬼", "悟空", "魯夫", "可達鴨", "佐助", "皮卡丘"];
const HOME_PAIRS = 12;

// 首頁「現省多少」只放真的有得省、而且買得到的：
// 配對把握度高、兩家都還有賣、價差至少 100 元且 3% 以上；價差超過 1.6 倍的多半是配錯（不同比例／配件）。
// 同一件商品只出現一次，省最多的排前面
export function pickSavingsPairs(pairs: ComparablePair[], limit: number): ComparablePair[] {
  const seen = new Set<number>();
  return pairs
    .flatMap((p) => {
      if (p.a.fullPrice === null || p.b.fullPrice === null || p.score < GROUP_MIN_SCORE) return [];
      if (!isAvailable(p.a.name, p.a.stockStatus) || !isAvailable(p.b.name, p.b.stockStatus)) return [];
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

// 立即失效（不用 "max" 的「先給舊資料、背景再更新」）：被隱藏或改成成人的商品
// 不能在首頁精選／最新區塊多留一次
export function invalidateListingsCache(): void {
  revalidateTag(LISTINGS_TAG, { expire: 0 });
}
