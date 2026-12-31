import { describe, it, expect } from "vitest";
import { detectSeries, POPULAR_SERIES } from "../lib/matching";
import { productKind } from "../lib/product-kind";
import { freshDb } from "./db/helpers";
import { upsertListing, queryListingsPage } from "../lib/db/client";
import { parseListingsParams } from "../lib/listings-query";

describe("detectSeries：系統性錯標", () => {
  it.each([
    ["【預購】魔物獵人 炎王龍 X GSC", "魔物獵人"],
    ["結雲社 怪物獵人天慧龍", "魔物獵人"],
    ["【框畫預購】星空《來生淚》城市獵人裝飾畫", "城市獵人"],
    ["Prime 1 Studio 1/6 維吉爾 惡魔獵人5", null],
    ["獵人 GK 蒐藏雕像 會長尼特羅", "獵人"],
    ["【預購】黑神話：悟空 天命人 可動人偶", "黑神話：悟空"],
    ["【預購】SC 西遊記鬥戰勝佛 孫悟空", "西遊記"],
    ["【預購】超級賽亞人 孫悟空", "七龍珠"],
    ["【預購】崩壞3rd 愛莉希雅", "崩壞3rd"],
    ["【預購】卡芙卡 崩壞：星穹鐵道", "崩壞星穹鐵道"],
    ["【預購】死神 國風旗袍 妮露", "死神"],
    ["【預購】星光咖啡館與死神之蝶 四季夏目", "星光咖啡館與死神之蝶"],
    ["【預購】福星小子 拉姆", null],
    ["寶可夢 萊希拉姆", "寶可夢"],
    ["【預購】Re:從零開始的異世界生活 蕾姆&拉姆", "Re:從零開始"],
    ["【預購】七大罪 伊麗莎白", null],
  ])("%s → %s", (name, series) => {
    expect(detectSeries(name)).toBe(series);
  });
});

describe("detectSeries：新增作品", () => {
  it.each([
    ["【預購】明日香 EVA新世紀福音戰士", "新世紀福音戰士"],
    ["【正版授權】XM 1/6 蝙蝠俠 DC影業", "DC"],
    ["【預購】蒂法 最終幻想7", "最終幻想"],
    ["Hot Toys 蜘蛛人：重生日", "漫威"],
    ["【預購】紅蓮 勝利女神：妮姬", "勝利女神：妮姬"],
    ["【預購】喜多川海夢 戀上換裝娃娃", "戀上換裝娃娃"],
    ["家庭教師 澤田綱吉", "家庭教師"],
    ["【預購】初音未來 兔女郎", "初音未來"],
    ["【預購】2B 尼爾機械紀元", "尼爾"],
    ["星空《投籃科比》裝飾畫 NBA", "NBA"],
    ["【GK預購】春麗 快打旋風", "快打旋風"],
    ["【預購】不知火舞 拳皇", "拳皇"],
    ["DC工作室 電次的美夢", "鏈鋸人"],
    ["【預購】PA Create 愛麗絲 星刃Eva", "劍星"],
    ["【GK預購】死神杜蘭特 Q版", "NBA"],
    ["【預購】Fatescale 原創少女", null],
    ["死侍 系列蒐藏雕像 [Reborn Studio]", "漫威"],
    ["爐石工作室 原創角色雕像", null],
  ])("%s → %s", (name, series) => {
    expect(detectSeries(name)).toBe(series);
  });

  it("熱門排序清單的順序不變", () => {
    expect(POPULAR_SERIES.slice(0, 5)).toEqual(["海賊王", "火影忍者", "七龍珠", "灌籃高手", "寶可夢"]);
    expect(POPULAR_SERIES).toHaveLength(18);
  });
});

const DECOR = [
  "【預購含運】神秘畫廊 《海賊王·草帽團》RAINBOW系列oo4",
  "【GK預購】JINTIAN 傑瑞三明治坐墊",
  "【預購】名偵探柯南 貝爾摩德推拉鏡 X 阿喵畫社",
  "【正版授權】TOYMIE玩伴 海綿寶寶拍拍燈",
  "趣物堂《NBA球星畫報第二彈》",
  "千鳥社《汽車前擋遮陽-祖國人》",
  "【預購】JacksDo POPMAX 香吉士地臺 航海王 (不含人物)",
  "【預購】回音 妙木山大地台",
  "【預購】Atlas 約爾 2.0配件包",
  "《預購》天元TY_瑪奇瑪補充包替換動漫頭｜鏈鋸人",
  "【框畫預購】葬送的芙莉蓮裝飾畫",
];
const FIGURE = [
  "【預購】ATOPOS 梳妝瑪奇瑪 鏈鋸人 送滑鼠墊",
  "【正版授權】PartyLook 1/4 兔女郎醬DX ver.(塗裝完成品 附掛畫特典)",
  "【限量預購】WeArtDoing 鬆餅少女 (限時購買贈送版畫至2026/04/17)",
  "大漫匠 可露凱 雙特典版 掛畫+虛擬道具",
  "海賊王 A+研究所 第六彈 盾牌豬 第七彈 地毯熊 雕像",
  "【預購】sun太陽 SD五條悟(地台附燈)",
  "【預購】海賊王 紅團（十位幹部+大地台）",
  "【預購】NY POP 索隆 (雙版本預訂送豪華配件包）",
  "【預購】斷界 1/6 黑崎一護 (贈品配件包搭配展示)",
  "【陸倉現貨含運】Rain 早川秋 鏈鋸人(無配件包)",
  "海賊王 Warhead 坐姿 伽治 傑爾瑪家族地台",
];

describe("公仔與框畫・周邊", () => {
  it.each(DECOR)("周邊：%s", (name) => expect(productKind(name)).toBe("decor"));
  it.each(FIGURE)("公仔：%s", (name) => expect(productKind(name)).toBe("figure"));

  it("資料庫查詢的分類結果與 productKind 一致", async () => {
    const db = await freshDb();
    const names = [...DECOR, ...FIGURE];
    for (const [i, name] of names.entries()) {
      await upsertListing(db, {
        distributor: "toyer",
        name,
        price: 1000,
        fullPrice: 1000,
        depositPrice: null,
        currency: "TWD",
        stockStatus: "in_stock",
        sourceUrl: `https://e.com/${i}`,
        imageUrl: null,
        scrapedAt: "2026-12-01T00:00:00.000Z",
        series: null,
        contentRating: "general",
        ratingSource: "auto",
        description: null,
        isFeatured: false,
        variants: null,
        reviewStatus: "approved",
      });
    }
    const list = async (kind?: "decor") =>
      (await queryListingsPage(db, { ...parseListingsParams({}, "general", kind), limit: 100 })).items
        .map((i) => i.name)
        .sort();
    expect(await list("decor")).toEqual([...DECOR].sort());
    expect(await list()).toEqual([...FIGURE].sort());
  });
});
