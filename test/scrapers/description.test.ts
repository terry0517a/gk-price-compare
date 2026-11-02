import { describe, expect, it } from "vitest";
import { normalizeDescription } from "../../lib/scrapers/types";

describe("normalizeDescription", () => {
  it("never cuts an emoji in half at the excerpt limit (2026-11-02 Turso 400)", () => {
    // 第 600 個 UTF-16 單位落在 emoji 中間：舊寫法留下落單代理字元，Turso 以 HTTP 400 拒收整筆商品
    const raw = "字".repeat(599) + "🦖尾巴";
    const out = normalizeDescription(raw)!;
    expect(out.endsWith("…")).toBe(true);
    expect(out.isWellFormed()).toBe(true);
  });

  it("keeps short descriptions intact", () => {
    expect(normalizeDescription("哥吉拉 🦖 雕像")).toBe("哥吉拉 🦖 雕像");
  });
});
