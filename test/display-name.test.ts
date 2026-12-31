import { describe, it, expect } from "vitest";
import { displayName } from "../lib/display-name";
import { cleanDescription } from "../lib/description";

describe("displayName 殘留雜訊", () => {
  it.each([
    ["《預購》UNiQUE ART x 靈籠 白月魁 · 執棋｜", "UNiQUE ART x 靈籠 白月魁 · 執棋"],
    ["【GK預購】YZ 草帽海賊團 布魯克 Regular price", "YZ 草帽海賊團 布魯克"],
    ["【GK預購】power 火影五代綱手 Regular price NT$ 1,430", "power 火影五代綱手"],
    ["【預購】ORIGIN 1/4 人造人18號 (雙版本) 260819 (限時優惠至2026/09/30)", "ORIGIN 1/4 人造人18號 (雙版本)"],
    ["【預購】璃月 1/6 喜多川海夢2.0 261130 (限時優惠中)", "璃月 1/6 喜多川海夢2.0"],
    ["【預購】PA Create 送葬者 艾爾登法環 251219 (優惠價到12/31)", "PA Create 送葬者 艾爾登法環"],
    ["【GK預購】PA Create 送葬者 艾爾登法環  優惠價到12/31", "PA Create 送葬者 艾爾登法環"],
    ["〘 不二GK〙*全新現貨 獵人 POWER｜幻影旅團", "獵人 POWER｜幻影旅團"],
    ["〖GK 預購〗Zzz 《咒術迴戰》乙骨憂太", "Zzz 《咒術迴戰》乙骨憂太"],
  ])("%s", (raw, clean) => {
    expect(displayName(raw)).toBe(clean);
  });
});

describe("cleanDescription", () => {
  it("從店家的購物須知段落開始截掉", () => {
    const d = "獨角獸 白羊獸\n尺寸：高19cm\n價格：4540 訂金1440\n預購商品須知：\n不接受取消定單\n\n商品售後條款：\n開箱錄影";
    expect(cleanDescription(d)).toBe("獨角獸 白羊獸\n尺寸：高19cm\n價格：4540 訂金1440");
    expect(cleanDescription("■ 販售資訊：\n➤ 價格 4480元\n➤ 訂購方式：\n– 至官網下單")).toBe("■ 販售資訊：\n➤ 價格 4480元");
  });

  it("拿掉樣式殘渣；整段都是須知時不清成空白；沒有描述回傳 null", () => {
    expect(cleanDescription("p, li { white-space: pre-wrap; }\n▋尺寸：高18cm")).toBe("▋尺寸：高18cm");
    expect(cleanDescription("預購商品須知：\n不接受取消定單")).toBe("預購商品須知：\n不接受取消定單");
    expect(cleanDescription(null)).toBeNull();
  });
});
