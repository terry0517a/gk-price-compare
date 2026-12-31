import { describe, it, expect } from "vitest";
import { computeMatches } from "../lib/matching";
import { computeGroups } from "../lib/grouping";

// 品名、店家、全款價都取自 2026-12 的商品快照，id 即當時的商品編號
type Row = [id: number, distributor: string, fullPrice: number, name: string];

// 每一組都把整批商品一起算：罕見程度與「是不是唯一」要有其他商品當背景
function groupsOf(rows: Row[]): number[][] {
  const pairs = computeMatches(rows.map(([id, distributor, fullPrice, name]) => ({ id, distributor, fullPrice, name })));
  const result = computeGroups(
    rows.map(([id, distributor, fullPrice]) => ({
      id, distributor, fullPrice, contentRating: "general", popularity: 0, isFeatured: false, available: true,
    })),
    pairs,
  );
  const byLead = new Map<number, number[]>();
  for (const [id, g] of result) byLead.set(g.leadId, [...(byLead.get(g.leadId) ?? []), id]);
  return [...byLead.values()].map((ids) => ids.sort((a, b) => a - b)).filter((ids) => ids.length > 1);
}

describe("同一件商品各店寫法不同，要併在一起", () => {
  it("WM工作室 五條悟・墜：五家各寫各的", () => {
    expect(
      groupsOf([
        [2884, "uninhabitedisland", 3680, "【預購】咒術迴戰 GK 蒐藏雕像 五條悟 · 墜 [WM工作室]"],
        [2889, "toystation", 3580, "【預購】咒術迴戰 五條悟 · 墜 X WM工作室"],
        [2891, "kytoyscollection", 3510, "【GK預購】WM工作室 五條悟·墜 咒術迴戰"],
        [78492, "toyer", 3630, "【預購】WM 1/6 墜 五條悟 咒術迴戰 261027"],
        [30186, "gknation", 3510, "WM工作室 五條悟·墜"],
      ]),
    ).toEqual([[2884, 2889, 2891, 30186, 78492]]);
  });

  it.each<[string, Row, Row]>([
    ["譯名不同（蕾潔／蕾塞）", [14862, "a", 5440, "【已結單需要請洽客服】RosTIME Studio 電鋸人 蕾塞"], [74042, "b", 5520, "【預購】RosTIME 1/6 蕾潔 蕾塞 鏈鋸人 260713"]],
    ["工作室只寫中文或只寫英文", [29908, "a", 7180, "【預購】鏈鋸人 蕾塞 X Spira Studio"], [34135, "b", 7100, "《預購》斯皮拉Spira_蕾潔（Reze）｜鏈鋸人"]],
    ["英文工作室名斷在不同地方", [25060, "a", 1960, "【預購】鬼滅之刃 系列 小童磨2.0 X Silver Fox工作室"], [36013, "b", 1900, "【已結單需要請洽客服】Silver Fox 小童磨2.0 鬼滅之刃"]],
    ["貨號只有一家寫", [6178, "a", 210, "【框畫預購】黑白畫映 B&W 釘崎野薔薇 亞克力冰箱貼 BWMN-085   咒術迴戰"], [34280, "b", 190, "黑白畫映B&W Studio 釘崎野薔薇 亞克力冰箱貼"]],
    ["國字與數字的彈數", [34574, "a", 1550, "YZ 大媽團共鳴第33彈 酒大臣 夏洛特·茲克特"], [79415, "b", 1610, "【預購】YZ WCF 酒大臣 夏洛特·茲克特 航海王 大媽團共鳴 第三十三彈 260916"]],
    ["SAO工作室 2B", [37887, "a", 11320, "【GK預購】SAO工作室 sao系列第一彈 尼爾機械紀元 尼爾2B"], [49205, "b", 11430, "SAO工作室 sao系列第一彈 機械紀元 尼爾2B"]],
  ])("%s", (_, a, b) => {
    expect(groupsOf([a, b])).toHaveLength(1);
  });
});

describe("不同商品不能併", () => {
  it("組 5063：同系列的第十／十一／十二彈是三個角色", () => {
    expect(
      groupsOf([
        [5063, "toystation", 1550, "【預購】海賊王 白鬍子海賊團旗下共鳴第十彈 布留 X A+研究所"],
        [27099, "gknation", 1550, "A+研究所 白鬍子海賊團旗下共鳴第十彈 布留"],
        [81359, "kytoyscollection", 1550, "【GK預購】A+研究所 白鬍子海賊團旗下共鳴第十一彈 倫巴 海賊王"],
        [88512, "scctoys", 1550, "【GK預購】A+研究所 白鬍子海賊團旗下共鳴 第十二彈 尤利烏斯｜海賊王"],
      ]),
    ).toEqual([[5063, 27099]]);
  });

  it("組 22558：品名一樣，只差第幾彈", () => {
    expect(
      groupsOf([
        [22558, "toystation", 2580, "【現貨秒發】膽大黨 第二彈 高速婆婆 X Hit Face砸臉"],
        [50901, "gknation", 2250, "Hit Face砸臉工作室 高速婆婆系列第二彈"],
        [46613, "onegotoys", 2160, "《預購》Hit Face砸臉－高速婆婆｜高速婆婆系列第一彈 膽大黨"],
        [77563, "toyer", 2300, "【預購】Hit Face砸臉 高速婆婆系列第四彈 膽大黨 251126"],
      ]),
    ).toEqual([[22558, 50901]]);
  });

  it("組 33085：畫名不同", () => {
    expect(
      groupsOf([
        [33085, "gknation", 210, "巴洛克《落淚兵長》利威爾進擊的巨人裝飾畫冰箱貼"],
        [2117, "toystation", 200, "【預購】進擊的巨人《落淚兵長》動漫裝飾畫&冰箱貼 X 巴洛克工作室"],
        [22976, "kytoyscollection", 200, "【框畫預購】巴洛克《火光兵長》利威爾進擊的巨人裝飾畫冰箱貼"],
      ]),
    ).toEqual([[2117, 33085]]);
  });

  it.each<[string, Row, Row]>([
    ["組 51556：畫名不同", [51556, "a", 1330, "【框畫預購】星空《復古鋼鐵俠》託尼史塔克tony鐵人馬克漫威裝飾畫 鋼鐵人"], [79772, "b", 730, "星空《炫彩鋼鐵俠》託尼史塔克tony鐵人馬克漫威裝飾畫"]],
    ["組 37887：不同工作室的 2B", [37887, "a", 11320, "【GK預購】SAO工作室 sao系列第一彈 尼爾機械紀元 尼爾2B"], [43987, "b", 5760, "《預購》Imagination_2B｜尼爾機械紀元"]],
    ["51026：不同工作室的明日香", [51026, "a", 6810, "《預購》Hyperspace_明日香｜新世紀福音戰士"], [41564, "b", 6650, "【GK預購】糯糯工作室 明日香 新世紀福音戰士"]],
    ["同一套圖換作品（死神／拳皇足球寶貝）", [13990, "a", 300, "【預購】《死神-足球寶貝系列》動漫冰箱貼 X 巴洛克工作室"], [14952, "b", 310, "【框畫預購】巴洛克《拳皇足球寶貝系列》裝飾畫冰箱貼"]],
    ["17 號與 18 號", [90243, "a", 1710, "【售罄展示追加請私訊客服@toystationtw】七龍珠 (雙版本) WCF 人造人17號 X Zzz"], [79046, "b", 1720, "【預購】Zzz WCF 人造人18號 七龍珠 (雙版本) 261001"]],
    ["只寫「機器人」、價差兩成，不知道是哪一台", [14709, "a", 240520, "【預購】Sideshow 正版授權 1/1  星際大戰 機器人"], [71250, "b", 286570, "【GK預購】Sideshow 機器人 C-3PO 星際大戰"]],
    ["畫作只有一邊寫畫名、另一邊沒說是哪張", [50689, "a", 190, "巴洛克《雨中露西》賽博朋克邊緣行者裝飾畫冰箱貼"], [58626, "b", 190, "【GK預購】巴洛克 露西賽博朋克邊緣行者裝飾畫/冰箱貼"]],
    ["單賣的地台", [73339, "a", 1400, "【預購】C3 三倍界王拳的猛擊 (地台) 七龍珠 241014"], [65798, "b", 1370, "【GK預購】C3 三倍界王拳的猛擊 七龍珠"]],
  ])("%s", (_, a, b) => {
    expect(groupsOf([a, b])).toEqual([]);
  });
});
