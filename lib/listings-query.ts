import type { ListingsQuery, ListingSort, StockStatus } from "./db/client";
import type { ContentRating } from "./matching";
import type { ProductKind } from "./product-kind";
import { STOCK_LABELS } from "./stock-ui";

// 網址參數 ⇄ 列表查詢條件。伺服器頁面、/api/listings 與瀏覽器端列表元件共用，
// 所以這裡只能 import 型別（不能把資料庫連線打包進瀏覽器）

export const PAGE_SIZE = 24;
// 再往後翻已無實際意義，也避免有人用超大 offset 讓資料庫空轉
export const MAX_OFFSET = 10000;
const MAX_Q_LENGTH = 100;
// /api/listings?ids= 一次最多查幾件（收藏頁分批載入）
export const IDS_PER_REQUEST = 48;

// 去掉 NUL 等控制字元：PostgreSQL 的文字不接受 NUL，原樣送進去整個查詢會失敗（變成伺服器錯誤）。
// 這個檔案會被打包進瀏覽器，所以不 import lib/http.ts（那邊有伺服器專用的東西）
function clean(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, " ");
}

type Params = Record<string, string | string[] | undefined>;

const PUBLIC_RATINGS: ContentRating[] = ["general", "suggestive", "adult"];
const SORTS: ListingSort[] = ["popular", "newest", "price_asc", "price_desc"];

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

// 只接受三種公開分級：待審商品沒有對應的分級值，因此無論網址怎麼改都拿不到
export function parseContentRating(value: string | null): ContentRating | null {
  return PUBLIC_RATINGS.find((rating) => rating === value) ?? null;
}

// 無效值一律退回預設，不報錯：網址是使用者可以隨意改的
export function parseListingsParams(
  params: Params,
  contentRating: ContentRating,
  kind?: ProductKind,
): ListingsQuery {
  const stock = first(params.stock);
  const sort = first(params.sort);
  const offset = Math.floor(Number(first(params.offset)));
  return {
    contentRating,
    q: clean(first(params.q)).trim().slice(0, MAX_Q_LENGTH),
    distributor: clean(first(params.distributor)).trim().slice(0, 40),
    stock: Object.hasOwn(STOCK_LABELS, stock) ? (stock as StockStatus) : "",
    series: clean(first(params.series)).trim().slice(0, 60),
    sort: SORTS.find((s) => s === sort) ?? "popular",
    includeUnavailable: first(params.all) === "1",
    offset: Number.isFinite(offset) ? Math.min(Math.max(offset, 0), MAX_OFFSET) : 0,
    limit: PAGE_SIZE,
    ...(kind === "decor" && contentRating === "general" ? { kind } : {}),
  };
}

// 篩選條件轉回網址（省略預設值與 offset），供換篩選時導頁與元件 key 使用
export function listingsSearchString(query: ListingsQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.distributor) params.set("distributor", query.distributor);
  if (query.stock) params.set("stock", query.stock);
  if (query.series) params.set("series", query.series);
  if (query.sort !== "popular") params.set("sort", query.sort);
  if (query.includeUnavailable) params.set("all", "1");
  const search = params.toString();
  return search ? `?${search}` : "";
}
