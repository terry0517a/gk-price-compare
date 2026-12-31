// 從商品頁返回列表時，把「已載入的商品與捲動位置」還原（列表元件重掛後只有第一批）。
// 存在 sessionStorage：只在這個分頁有效。這裡不碰 window，方便測試

export const MAX_RESTORE_ITEMS = 240;
export const MAX_SNAPSHOTS = 4;
// 放太久的清單價格與庫存可能都變了，寧可重新載入
const MAX_AGE_MS = 2 * 3600_000;
const PREFIX = "gk-list:";
const INDEX = "gk-list-index";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface ListSnapshot<T> {
  items: T[];
  total: number;
  scrollY: number;
}

function readIndex(store: Store): string[] {
  try {
    const value: unknown = JSON.parse(store.getItem(INDEX) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function saveListSnapshot<T>(store: Store, key: string, snapshot: ListSnapshot<T>, now = Date.now()): void {
  try {
    const data = JSON.stringify({
      ...snapshot,
      items: snapshot.items.slice(0, MAX_RESTORE_ITEMS),
      savedAt: now,
    });
    const keys = [key, ...readIndex(store).filter((k) => k !== key)];
    for (const old of keys.splice(MAX_SNAPSHOTS)) store.removeItem(PREFIX + old);
    try {
      store.setItem(PREFIX + key, data);
    } catch {
      // 空間不足：只留現在這一份
      for (const old of keys.splice(1)) store.removeItem(PREFIX + old);
      store.setItem(PREFIX + key, data);
    }
    store.setItem(INDEX, JSON.stringify(keys));
  } catch {
    // 無痕模式等存不了就算了
  }
}

export function loadListSnapshot<T>(store: Store, key: string, now = Date.now()): ListSnapshot<T> | null {
  try {
    const value = JSON.parse(store.getItem(PREFIX + key) ?? "null");
    if (!value || !Array.isArray(value.items) || now - value.savedAt > MAX_AGE_MS) return null;
    return { items: value.items, total: Number(value.total), scrollY: Number(value.scrollY) };
  } catch {
    return null;
  }
}

// 只有「按上一頁／下一頁回到列表」才還原；點 LOGO 或連結重新進來要看到最新的第一頁
const RETURN_WINDOW_MS = 30_000;

export function createReturnTracker() {
  let last: { url: string; at: number } | null = null;
  return {
    popped(url: string, now = Date.now()) {
      last = { url, at: now };
    },
    consume(url: string, now = Date.now()): boolean {
      const hit = last !== null && last.url === url && now - last.at < RETURN_WINDOW_MS;
      last = null;
      return hit;
    },
  };
}
