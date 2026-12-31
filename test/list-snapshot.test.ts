import { describe, it, expect } from "vitest";
import {
  MAX_RESTORE_ITEMS,
  MAX_SNAPSHOTS,
  createReturnTracker,
  loadListSnapshot,
  saveListSnapshot,
} from "../lib/list-snapshot";

function fakeStorage(limit = Infinity) {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const used = [...map].reduce((n, [key, value]) => (key === k ? n : n + value.length), 0);
      if (used + v.length > limit) throw new Error("QuotaExceededError");
      map.set(k, v);
    },
    removeItem: (k: string) => void map.delete(k),
  };
}
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1 }));
const snap = (n: number) => ({ items: items(n), total: 1000, scrollY: 1234 });

describe("列表快照", () => {
  it("同一個查詢拿得回來，不同查詢拿不到", () => {
    const s = fakeStorage();
    saveListSnapshot(s, "/?q=a", snap(72), 1000);
    expect(loadListSnapshot(s, "/?q=a", 2000)).toEqual(snap(72));
    expect(loadListSnapshot(s, "/?q=b", 2000)).toBeNull();
  });
  it("最多保留 240 件", () => {
    const s = fakeStorage();
    saveListSnapshot(s, "/", snap(600), 0);
    expect(MAX_RESTORE_ITEMS).toBe(240);
    expect(loadListSnapshot(s, "/", 0)?.items).toHaveLength(240);
  });
  it("太舊的不還原", () => {
    const s = fakeStorage();
    saveListSnapshot(s, "/", snap(48), 0);
    expect(loadListSnapshot(s, "/", 3 * 3600_000)).toBeNull();
  });
  it("壞掉的資料當作沒有", () => {
    const s = fakeStorage();
    s.map.set("gk-list:/", "{oops");
    expect(loadListSnapshot(s, "/", 0)).toBeNull();
    s.map.set("gk-list:/", '{"savedAt":0,"items":"x"}');
    expect(loadListSnapshot(s, "/", 0)).toBeNull();
  });
  it("只留最近幾個查詢", () => {
    const s = fakeStorage();
    for (let i = 0; i < MAX_SNAPSHOTS + 3; i++) saveListSnapshot(s, `/?q=${i}`, snap(2), i);
    expect(loadListSnapshot(s, "/?q=0", 10)).toBeNull();
    expect(loadListSnapshot(s, `/?q=${MAX_SNAPSHOTS + 2}`, 10)).not.toBeNull();
    expect([...s.map.keys()].filter((k) => k.startsWith("gk-list:"))).toHaveLength(MAX_SNAPSHOTS);
  });
  it("空間不足時丟掉舊快照再存，仍不行就放棄且不丟錯", () => {
    const s = fakeStorage(1500);
    saveListSnapshot(s, "/?q=old", snap(80), 0);
    saveListSnapshot(s, "/?q=new", snap(80), 1);
    expect(loadListSnapshot(s, "/?q=new", 1)).not.toBeNull();
    expect(() => saveListSnapshot(s, "/?q=huge", snap(240), 2)).not.toThrow();
  });
});

describe("是不是按上一頁回來的", () => {
  it("只有同一個網址的上一頁才算，而且只算一次", () => {
    const t = createReturnTracker();
    expect(t.consume("/", 0)).toBe(false);
    t.popped("/?q=a", 0);
    expect(t.consume("/", 1)).toBe(false);
    t.popped("/", 2);
    expect(t.consume("/", 3)).toBe(true);
    expect(t.consume("/", 4)).toBe(false);
  });
  it("很久以前的上一頁不算", () => {
    const t = createReturnTracker();
    t.popped("/", 0);
    expect(t.consume("/", 60_000)).toBe(false);
  });
});
