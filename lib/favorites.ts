// 收藏清單存在訪客自己的瀏覽器（localStorage），不需要註冊帳號，伺服器也不知道誰收藏了什麼。
// 代價：換裝置或清瀏覽器資料就沒了。只能在瀏覽器端呼叫
const KEY = "gk-favorites";
const EVENT = "gk-favorites-change";
export const MAX_FAVORITES = 200;

export function parseFavorites(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const ids = value.filter((v): v is number => Number.isInteger(v) && v > 0);
    return [...new Set(ids)].slice(0, MAX_FAVORITES);
  } catch {
    return [];
  }
}

// 回傳切換後的清單（新收藏排最前面）
export function toggleFavorite(ids: number[], id: number): number[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [id, ...ids].slice(0, MAX_FAVORITES);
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
