import { describe, it, expect } from "vitest";
import { emailHint, itemPrefill } from "../app/feedback/form-logic";

describe("?item= 帶入商品編號", () => {
  it("正常編號帶進內容", () => {
    expect(itemPrefill("123")).toBe("商品編號 123\n");
  });
  it("亂填的一律忽略", () => {
    for (const bad of [undefined, "", "abc", "-1", "0", "1.5", "1e3", "2147483648", "<b>", ["1", "2"]]) {
      expect(itemPrefill(bad)).toBe("");
    }
  });
});

describe("合作邀約的 Email 提示", () => {
  it("沒填或格式錯就說明", () => {
    expect(emailHint("partnership", "想合作", "")).toBe("請填正確的 Email");
    expect(emailHint("partnership", "", "abc@")).toBe("請填正確的 Email");
  });
  it("剛打開表單、填對了、或一般回報時不提示", () => {
    expect(emailHint("partnership", "", "")).toBe("");
    expect(emailHint("partnership", "想合作", " a@b.com ")).toBe("");
    expect(emailHint("issue", "壞了", "")).toBe("");
  });
});
