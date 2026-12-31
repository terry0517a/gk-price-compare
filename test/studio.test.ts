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

  it("reads the X form even when marketing words trail it (real 玩驛 titles)", () => {
    expect(extractStudio("【現貨秒發】 火影忍者 綱手 X 起點工作室 正版授權")).toBe("起點工作室");
    expect(extractStudio("【現貨秒發】進擊的巨人 艾連vs萊納 X FIGURAMA石油場 正版授權")).toBe(
      "FIGURAMA石油場",
    );
  });

  it("reads a leading studio, the 玩具給庫 convention", () => {
    expect(extractStudio("【預購】 Showhand 魯夫 全員草帽海賊團")).toBe("Showhand");
    expect(extractStudio("【預購】智爺 可達鴨 コダック 寶可夢作品 第2彈")).toBe("智爺");
    expect(extractStudio("【預購】TOP匠 雷利電話蟲 強者系列")).toBe("TOP匠");
  });

  it("keeps multi-word western studio names together", () => {
    expect(extractStudio("Queen Studios INART 1/6系列 可動模型 《哈利波特與魔法石》")).toBe(
      "Queen Studios",
    );
    expect(extractStudio("【現貨】Hot Toys MMS624 蜘蛛人：無家日 豪華版")).toBe("Hot Toys");
  });

  it("reads the X form when it follows a closing quote mark", () => {
    expect(extractStudio("【預購】原創IP《胭脂韻》系列第二彈『滄溟』&『素塵』X ACY-Studio")).toBe(
      "ACY-Studio",
    );
    expect(extractStudio("【預購】原神 第二彈《修女雷電 .永夜悼歌》X 肉龍-Studio")).toBe("肉龍-Studio");
  });

  it("does not treat an X inside a word as the studio marker", () => {
    expect(extractStudio("【預購】LX 夏洛特-卡塔庫栗 MAX系列 海賊王")).toBe("LX");
  });

  it("skips bracketed shipping notes before the studio name", () => {
    expect(
      extractStudio("【海外現貨】(含運) FIGURAMA石油場 獵人 尼特羅vs梅路艾姆 正版授權"),
    ).toBe("FIGURAMA石油場");
    expect(extractStudio("【預購】（現貨）喵喵島 龍貓")).toBe("喵喵島");
  });

  it("stops the leading studio name at a title bracket", () => {
    expect(extractStudio("【框畫預購】巴洛克《禮服露西》賽博朋克邊緣行者裝飾畫冰箱貼")).toBe("巴洛克");
    expect(extractStudio("【預購】星空《一起去月球》露西大衛馬丁內斯裝飾畫")).toBe("星空");
  });

  it("does not mistake a series name for a studio", () => {
    expect(extractStudio("【預購】海賊王 四檔魯夫")).toBeNull();
    expect(extractStudio("【現貨秒發】火影忍者 宇智波鼬 雕像")).toBeNull();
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

describe("2026-12-20 fixes", () => {
  it("does not mistake status words in other bracket styles for a studio", () => {
    expect(extractStudio("《預購》裁決 × Cedar _再見艾倫｜進擊的巨人")).not.toBe("預購");
    // 不二的格式是「作品 工作室｜品名」：原本只求不要抽成「預購」，現在抽得出真正的工作室
    expect(extractStudio("〘 預購 〙 七龍珠 LG ｜ 人造人 17號 雕像")).toBe("LG");
    expect(extractStudio("【正版授權】正版授權 光年 1/4 風玲")).not.toBe("正版授權");
    expect(extractStudio("【預購】星空《荷葉龍貓》裝飾畫 宮崎駿 260322")).toBe("星空");
  });
  it("treats suffix variants as the same studio", () => {
    expect(studioKey("星空工作室")).toBe(studioKey("星空"));
    expect(studioKey("星空 Studio")).toBe(studioKey("星空"));
    expect(studioKey("H2 Studios")).toBe("h2");
    expect(studioKey("阿喵畫社")).toBe("阿喵畫");
    expect(studioKey("工作室")).toBe("工作室"); // 剝完不能變空
  });
});

describe("2026-12-30 各店寫工作室的位置（品名取自快照）", () => {
  it.each([
    ["《預購》AX_七海建人｜咒術迴戰椅系列第三彈", "AX"],
    ["《預購》A+研究所_錯過情人節｜航海王", "A+研究所"],
    ["《預購》CX_魔虛羅｜咒術第一彈", "CX"],
    ["《預購》SHUN順順_克洛克達爾.老沙｜輕雕作品第一彈 航海王", "SHUN順順"],
    ["【GK預購】Prime 1 Studio 棘龍｜侏羅紀公園3", "Prime 1 Studio"],
    ["【GK預購】Baby House×模界霧都《我推的孩子》阿庫亞&露比 御宅藝", "Baby House×模界霧都"],
    ["【預購】海賊王 白鬍子海賊團旗下共鳴第十彈 布留 X A+研究所", "A+研究所"],
    ["【預購】咒術迴戰 GK 蒐藏雕像 五條悟 · 墜 [WM工作室]", "WM工作室"],
  ])("%s → %s", (name, studio) => {
    expect(extractStudio(name)).toBe(studio);
  });

  it("多個英文字的工作室不能只剩第一個字", () => {
    expect(extractStudio("【GK預購】miracle workshop NIKKE1/4系列 第一款 VELVET  勝利女神")).toBe("miracle workshop");
    expect(extractStudio("【PVC正版授權】GOOD SMILE COMPANY 1/7 初音未來 Rose Cage Ver. 再販 261123")).toBe("GOOD SMILE COMPANY");
    expect(extractStudio("【超值預購】Brain Hole腦洞 卡古 陽台哥大力推薦 航海王CP0")).toContain("Brain Hole");
  });

  it("作品名裡的 x 不是「X 工作室」", () => {
    const studio = extractStudio("〘 預購 〙 獵人 Hunter x Hunter 易x KRC 全職獵人 系列 第一款 小傑 雕像 GK");
    expect(studio ?? "").not.toMatch(/hunter/i);
  });
});
