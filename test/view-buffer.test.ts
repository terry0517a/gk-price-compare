import { describe, it, expect, beforeEach } from "vitest";
import {
  queueView,
  takeFlushSlot,
  drainViews,
  restoreViews,
  resetViewBuffer,
  bufferedViewCount,
  FLUSH_BURST,
  FLUSH_REFILL_MS,
  BUFFER_MAX,
} from "../lib/view-buffer";
import { markDbAwake, resetDbActivity } from "../lib/db-activity";

const T0 = Date.parse("2026-12-20T10:00:00Z");
const hit = (listingId: number, visitor = "v1", day = "2026-12-20") => ({ listingId, visitor, day });

describe("瀏覽計數緩衝", () => {
  beforeEach(() => {
    resetViewBuffer(T0);
    resetDbActivity();
  });

  it("同一位訪客同一天看同一件商品，緩衝裡只留一筆", () => {
    queueView(hit(1), T0);
    queueView(hit(1), T0);
    queueView(hit(1, "v2"), T0);
    queueView(hit(2), T0);
    expect(bufferedViewCount()).toBe(3);
  });

  it("流量小的時候每次瀏覽都立刻寫入", () => {
    for (let i = 0; i < FLUSH_BURST; i++) {
      queueView(hit(i + 1), T0 + i * 1000);
      expect(takeFlushSlot(T0 + i * 1000)).toBe(true);
    }
  });

  it("流量大的時候改成每隔一段時間寫一次，資料庫才有機會休眠", () => {
    for (let i = 0; i < FLUSH_BURST; i++) expect(takeFlushSlot(T0)).toBe(true);
    queueView(hit(9), T0 + 1000);
    expect(takeFlushSlot(T0 + 1000)).toBe(false);
    expect(takeFlushSlot(T0 + FLUSH_REFILL_MS - 1)).toBe(false);
    expect(takeFlushSlot(T0 + FLUSH_REFILL_MS)).toBe(true);
    expect(takeFlushSlot(T0 + FLUSH_REFILL_MS + 1)).toBe(false);
  });

  it("很久沒人來之後，額度會補回來但不超過上限", () => {
    for (let i = 0; i < FLUSH_BURST; i++) takeFlushSlot(T0);
    const muchLater = T0 + FLUSH_REFILL_MS * 50;
    for (let i = 0; i < FLUSH_BURST; i++) expect(takeFlushSlot(muchLater)).toBe(true);
    expect(takeFlushSlot(muchLater)).toBe(false);
  });

  it("資料庫剛被別的請求用過（還醒著）時順便寫入，不佔額度", () => {
    for (let i = 0; i < FLUSH_BURST; i++) takeFlushSlot(T0);
    expect(takeFlushSlot(T0 + 1000)).toBe(false);
    markDbAwake(T0 + 2000);
    expect(takeFlushSlot(T0 + 3000)).toBe(true);
    expect(takeFlushSlot(T0 + 4000)).toBe(true);
    // 超過資料庫的休眠時間就不算醒著了
    expect(takeFlushSlot(T0 + 2000 + 5 * 60 * 1000)).toBe(false);
  });

  it("緩衝滿了就不再收（防止被灌爆記憶體），而且會要求盡快寫入", () => {
    for (let i = 0; i < FLUSH_BURST; i++) takeFlushSlot(T0);
    for (let i = 0; i < BUFFER_MAX + 50; i++) queueView(hit(i + 1), T0 + 1000);
    expect(bufferedViewCount()).toBe(BUFFER_MAX);
    expect(takeFlushSlot(T0 + 1000)).toBe(true);
  });

  it("取出後緩衝清空；寫入失敗時放回去，下次再試", () => {
    queueView(hit(1), T0);
    queueView(hit(2), T0);
    const drained = drainViews();
    expect(drained).toHaveLength(2);
    expect(bufferedViewCount()).toBe(0);
    queueView(hit(3), T0);
    restoreViews(drained);
    expect(bufferedViewCount()).toBe(3);
  });
});
