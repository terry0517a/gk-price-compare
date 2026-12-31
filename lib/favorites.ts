// 收藏清單存在訪客自己的瀏覽器（localStorage），不需要註冊帳號，伺服器也不知道誰收藏了什麼。
// 代價：換裝置或清瀏覽器資料就沒了。只能在瀏覽器端呼叫
const KEY = "gk-favorites";
const EVENT = "gk-favorites-change";
export const MAX_FAVORITES = 200;
// 後端一次最多查 48 個 id，收藏頁要分批拿
export const FAVORITES_BATCH = 48;
// 資料庫的 id 是 32 位元整數；超過的值送出去整批查詢會失敗
const MAX_ID = 2147483647;

export function parseFavorites(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const ids = value.filter((v): v is number => Number.isInteger(v) && v > 0 && v <= MAX_ID);
    return [...new Set(ids)].slice(0, MAX_FAVORITES);
  } catch {
    return [];
  }
}

// 這一件是不是因為清單滿了而加不進去
export function isFavoritesFull(ids: number[], id: number): boolean {
  return !ids.includes(id) && ids.length >= MAX_FAVORITES;
}

// 回傳切換後的清單（新收藏排最前面）。滿了就原樣傳回：默默刪掉最舊的收藏，使用者不會發現
export function toggleFavorite(ids: number[], id: number): number[] {
  if (ids.includes(id)) return ids.filter((x) => x !== id);
  return isFavoritesFull(ids, id) ? ids : [id, ...ids];
}

/**
 * 收藏清單裡哪些可以給：性感系與 18+ 的商品，要聲明過年滿 18 歲才給（伺服器端 /api/listings 用）。
 * 平常收藏得到這些商品的人都已經聲明過；擋的是聲明過期、換了瀏覽器設定，
 * 或「收藏時還是一般分級、後來被改分級」的商品
 */
export function splitByAge<T extends { contentRating: string }>(
  items: T[],
  ageConfirmed: boolean,
): { shown: T[]; held: number } {
  if (ageConfirmed) return { shown: items, held: 0 };
  const shown = items.filter((item) => item.contentRating === "general");
  return { shown, held: items.length - shown.length };
}

export async function fetchInBatches<T>(ids: number[], fetchBatch: (batch: number[]) => Promise<T[]>): Promise<T[]> {
  const batches: number[][] = [];
  for (let i = 0; i < ids.length; i += FAVORITES_BATCH) batches.push(ids.slice(i, i + FAVORITES_BATCH));
  return (await Promise.all(batches.map(fetchBatch))).flat();
}

export function readFavoritesRaw(): string {
  try {
    return localStorage.getItem(KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

export function writeFavorites(ids: number[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    // 存不了（無痕模式、空間滿）就算了
  }
  window.dispatchEvent(new Event(EVENT));
}

export function subscribeFavorites(callback: () => void): () => void {
  window.addEventListener(EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}
