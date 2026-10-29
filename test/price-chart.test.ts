import { describe, it, expect, vi, afterEach } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PriceChart from "../app/item/[id]/price-chart";

// 走勢圖在伺服器與瀏覽器各 render 一次；若在 render 內讀系統時間，
// 兩邊算出的座標會差一點點，React 會報 hydration mismatch。
// 「今天」必須由外部傳入，同一組輸入在任何時刻都要畫出一模一樣的 SVG。
const points = [
  { price: 1200, recordedAt: "2026-10-20T02:00:00.000Z" },
  { price: 1100, recordedAt: "2026-10-24T02:00:00.000Z" },
];
const now = Date.parse("2026-10-27T03:00:00.000Z");

afterEach(() => vi.restoreAllMocks());

describe("PriceChart", () => {
  it("renders identical markup regardless of the wall clock", () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    const first = renderToStaticMarkup(createElement(PriceChart, { points, now }));
    vi.spyOn(Date, "now").mockReturnValue(now + 5 * 60 * 1000);
    const second = renderToStaticMarkup(createElement(PriceChart, { points, now }));
    expect(second).toBe(first);
  });

  it("extends the last step to the right edge of the axis", () => {
    const html = renderToStaticMarkup(createElement(PriceChart, { points, now }));
    const d = html.match(/<path d="([^"]+)"/)?.[1] ?? "";
    // 6 列格線後的最後一段 H 必須落在右側 padding 邊界（640 - 14）
    expect(d.trim().endsWith("H 626")).toBe(true);
  });
});
