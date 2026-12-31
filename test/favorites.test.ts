import { describe, it, expect } from "vitest";
import {
  FAVORITES_BATCH,
  MAX_FAVORITES,
  fetchInBatches,
  isFavoritesFull,
  parseFavorites,
  toggleFavorite,
} from "../lib/favorites";

const full = Array.from({ length: MAX_FAVORITES }, (_, i) => i + 1);

describe("收藏上限", () => {
  it("滿了就不再加入，也不會擠掉最舊的", () => {
    expect(toggleFavorite(full, 999)).toEqual(full);
    expect(isFavoritesFull(full, 999)).toBe(true);
  });
  it("滿了仍可取消已收藏的", () => {
    expect(isFavoritesFull(full, 1)).toBe(false);
    expect(toggleFavorite(full, 1)).toHaveLength(MAX_FAVORITES - 1);
  });
  it("未滿照常加入", () => {
    expect(isFavoritesFull([1], 2)).toBe(false);
  });
});

describe("localStorage 裡的壞資料", () => {
  it("濾掉超過資料庫整數上限與非數字的 id", () => {
    expect(parseFavorites('[5, 2147483648, 1e300, "7", null, {}, 2147483647]')).toEqual([5, 2147483647]);
  });
});

describe("分批載入", () => {
  it("每批最多 48 個、依原順序合併", async () => {
    const calls: number[][] = [];
    const items = await fetchInBatches(full, async (ids) => {
      calls.push(ids);
      return ids.map((id) => ({ id }));
    });
    expect(FAVORITES_BATCH).toBe(48);
    expect(calls.map((c) => c.length)).toEqual([48, 48, 48, 48, 8]);
    expect(items.map((x) => x.id)).toEqual(full);
  });
  it("沒有 id 就不發請求", async () => {
    let called = 0;
    await fetchInBatches([], async () => {
      called++;
      return [];
    });
    expect(called).toBe(0);
  });
});
