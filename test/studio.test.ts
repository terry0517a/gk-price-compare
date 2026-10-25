import { describe, it, expect } from "vitest";
import { extractStudio, studioKey, studioReputation, type StudioStat } from "../lib/studio";

describe("extractStudio", () => {
  it("reads the bracketed studio used by 無人島/玩驛", () => {
    expect(extractStudio("【預購】咒術迴戰 GK 蒐藏雕像 真希 [BBA Studio]")).toBe("BBA Studio");
    expect(extractStudio("【補款】火影忍者 蒐藏掛畫《波風水門》 [H2 Studio]")).toBe("H2 Studio");
  });

  it("reads the trailing 'X 工作室' form", () => {
    expect(extractStudio("【現貨秒發】火影忍者 宇智波佐助 X 忍工作室")).toBe("忍工作室");
    expect(extractStudio("【現貨秒發】寶可夢 耿鬼 X FXW")).toBe("FXW");
  });

  it("keeps the display form as written", () => {
    expect(extractStudio("海賊王 索隆 [Peak studio]")).toBe("Peak studio");
  });

  it("returns null when no studio is present", () => {
    expect(extractStudio("【補款專用】海外發貨")).toBeNull();
  });
});

describe("studioKey", () => {
  it("groups the same studio written with different case/spacing", () => {
    expect(studioKey("Peak studio")).toBe(studioKey("PEAK  STUDIO"));
    expect(studioKey("忍工作室")).not.toBe(studioKey("星空工作室"));
  });
});

describe("studioReputation", () => {
  const stats: StudioStat[] = [
    { studio: "乾淨社", approvedGeneral: 5, risky: 0 },
    { studio: "混合社", approvedGeneral: 9, risky: 1 },
    { studio: "新手社", approvedGeneral: 1, risky: 0 },
  ];

  it("trusts a studio with enough clean history and no risky items", () => {
    expect(studioReputation(stats, "乾淨社")).toBe("trusted");
  });

  it("never trusts a studio that has produced a suggestive/adult item", () => {
    expect(studioReputation(stats, "混合社")).toBe("flagged");
  });

  it("stays unknown below the evidence threshold", () => {
    expect(studioReputation(stats, "新手社")).toBe("unknown");
    expect(studioReputation(stats, "沒看過社")).toBe("unknown");
    expect(studioReputation(stats, null)).toBe("unknown");
  });
});
