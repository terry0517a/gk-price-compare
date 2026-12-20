import { describe, it, expect } from "vitest";
import {
  normalizeName,
  extractTokens,
  detectSeries,
  detectRating,
  similarity,
  computeMatches,
  seriesRank,
  seriesRankSql,
  POPULAR_SERIES,
} from "../lib/matching";
import { freshDb } from "./db/helpers";

describe("normalizeName", () => {
  it("strips 【…】 marketing prefixes and lowercases", () => {
    expect(normalizeName("【海外現貨】抽象 五條阿尼亞 間諜家家酒")).toBe(
      "抽象 五條阿尼亞 間諜家家酒",
    );
    expect(normalizeName("【預購】OPPS 1/6 妮露")).toBe("opps 1/6 妮露");
  });
});

describe("extractTokens", () => {
  it("splits mixed CJK/latin runs and expands CJK into bigrams", () => {
    // 「MMLAND喵喵島」黏在一起也要切開成拉丁段＋中文段
    const tokens = extractTokens("MMLAND喵喵島 龍貓卡西法");
    expect(tokens).toContain("mmland");
    expect(tokens).toContain("喵喵");
    expect(tokens).toContain("喵島");
    expect(tokens).toContain("龍貓");
    expect(tokens).toContain("卡西");
  });

  it("drops marketing noise words before tokenizing", () => {
    const tokens = extractTokens("【預購】Sun 櫻木花道買鞋 灌籃高手場景系列第三彈");
    expect(tokens).toContain("sun");
    expect(tokens).toContain("櫻木");
    expect(tokens).not.toContain("預購");
    expect(tokens).not.toContain("系列");
    expect(tokens).not.toContain("第三");
  });

  it("deduplicates tokens", () => {
    const tokens = extractTokens("皮卡丘 皮卡丘 寶可夢");
    expect(tokens.filter((t) => t === "皮卡")).toHaveLength(1);
  });
});

describe("detectSeries", () => {
  it("maps alias names to one canonical series", () => {
    expect(detectSeries("【海外現貨】Jacksdo 海賊船小海浪底座 泡泡馬特海賊王")).toBe("海賊王");
    expect(detectSeries("【現貨秒發】海賊王 泳裝系列第三彈 羅賓 X Hot Girls")).toBe("海賊王");
    expect(detectSeries("航海王馬林福特海軍本部創意擺件")).toBe("海賊王");
    expect(detectSeries("【預購】智爺 可達鴨 コダック 寶可夢作品 第2彈")).toBe("寶可夢");
    expect(detectSeries("LD×造夢坊 萌電 皮卡丘")).toBe("寶可夢");
    expect(detectSeries("【現貨秒發】火影忍者 宇智波佐助 X 忍工作室")).toBe("火影忍者");
  });

  it("returns null when no series keyword is found", () => {
    expect(detectSeries("【預購】 CPXX & DP9 1/1 功德箱")).toBeNull();
  });
});

describe("detectRating", () => {
  it("rates adult keywords as adult", () => {
    expect(detectRating("【可動預購】可色色 ROSEIDOL ROSE005")).toBe("adult");
    expect(detectRating("【預購】無名 1/6 原子之心 雙生舞伶 矽膠胸 可爆甲")).toBe("adult");
    expect(detectRating("【預購】鯨歌 1/4 此世全部之欲 殺生院 R18")).toBe("adult");
  });

  it("rates tentacle and known-adult-studio items as adult (2026-10-21 leak)", () => {
    expect(detectRating("【現貨秒發】Re:從零開始的異世界生活 雷姆&拉姆vs觸手 X 觸手工作室")).toBe("adult");
    expect(detectRating("【現貨秒發】新條茜 X Spider-Studio")).toBe("adult");
    expect(detectRating("【現貨秒發】寶可夢 雙版本 露莎米奈與毒刺水母 X Beast-Studio")).toBe("adult");
  });

  it("rates pregnancy-variant items as at least suggestive", () => {
    expect(detectRating("【現貨秒發】我推的孩子 星野愛懷孕 X 某工作室")).toBe("suggestive");
  });

  it("rates borderline keywords as suggestive", () => {
    expect(detectRating("【現貨秒發】海賊王 泳裝系列第三彈 羅賓 X Hot Girls")).toBe("suggestive");
    expect(detectRating("【預購】性感女僕 兔女郎 娜美")).toBe("suggestive");
    expect(detectRating("【預購】出浴場景 雷姆")).toBe("suggestive");
  });

  it("adult keywords win over suggestive ones", () => {
    expect(detectRating("【預購】泳裝 可脫 R18 版本")).toBe("adult");
    // 分級寫在【】裡也要認得
    expect(detectRating("【R18預購】GZ 1/6 殺生丸 犬夜叉 (多版本) 261026")).toBe("adult");
    expect(detectRating("【R18正版授權】BOOM BOX冥王 九頭蟲")).toBe("adult");
    expect(detectRating("【泳裝預購】某工作室 娜美")).toBe("suggestive");
  });

  it("rates normal products as general", () => {
    expect(detectRating("【海外現貨】喵喵島 MMLAND 龍貓卡西法")).toBe("general");
    expect(detectRating("【現貨秒發】寶可夢 耿鬼 X FXW")).toBe("general");
  });
});

describe("similarity", () => {
  it("scores identical token sets as 1", () => {
    expect(similarity(["抽象", "五條阿尼亞"], ["抽象", "五條阿尼亞"])).toBe(1);
  });

  it("scores disjoint token sets as 0", () => {
    expect(similarity(["妮露"], ["赫拉克羅斯", "寶可夢"])).toBe(0);
  });
});

describe("computeMatches — 作品名永不構成同款證據", () => {
  const corpus = [
    { id: 1, distributor: "toystation", name: "【補款】魔物獵人 GK 蒐藏雕像 共鳴系列010 怨虎龍 [S6工作室]" },
    { id: 2, distributor: "kytoyscollection", name: "【GK預購】S6 鎖刃龍 魔物獵人" },
    { id: 3, distributor: "kytoyscollection", name: "【GK預購】WAKUWAKU 2027羊年新春限定－安妮亞舞獅賀歲 間諜家家酒" },
    { id: 4, distributor: "toystation", name: "【現貨秒發】間諜家家酒 泳圈安妮亞 X WakuWaku" },
    { id: 5, distributor: "toystation", name: "【預購】宮崎駿 典藏系列01-蘇菲小老太 X 螢火工作室" },
    { id: 6, distributor: "uninhabitedisland", name: "【預購】霍爾的移動城堡 GK 蒐藏雕像 典藏系列01 蘇菲小老太 [螢火工作室]" },
  ];
  const matched = (a: number, b: number) =>
    computeMatches(corpus).some((p) => p.listingId === a && p.matchedListingId === b);

  it("rejects different monsters that only share the franchise", () => {
    expect(matched(1, 2)).toBe(false); // 怨虎龍 ≠ 鎖刃龍
  });

  it("rejects different figures of the same character", () => {
    expect(matched(3, 4)).toBe(false); // 舞獅安妮亞 ≠ 泳圈安妮亞
  });

  it("still matches the same product listed by two shops", () => {
    expect(matched(5, 6)).toBe(true); // 蘇菲小老太 典藏系列01
  });
});

describe("computeMatches — 真實誤配案例（2026-10-26 Terry 回報）", () => {
  // 同一批語料下才有「哪些詞很常見」的概念，所以案例連同雜訊一起餵進去
  const corpus = [
    { id: 1, distributor: "kytoyscollection", name: "【海外現貨】Prime 1 Studio JASON ＃1000概念設計 41寸 DC 漫畫 蝙蝠俠" },
    { id: 2, distributor: "toystation", name: "【預購】DC 蝙蝠俠（漫畫版）蝙蝠俠vs泥臉 X Prime 1 Statue" },
    { id: 3, distributor: "toystation", name: "【預購】DC 蝙蝠俠 黑暗騎士 X Prime 1 Statue" },
    { id: 4, distributor: "kytoyscollection", name: "【海外現貨】DC 漫畫 蝙蝠俠 死亡金屬 X Prime 1 Studio" },
    { id: 5, distributor: "kytoyscollection", name: "【海外現貨】喵喵島 MMLAND 龍貓卡西法" },
    { id: 6, distributor: "toystation", name: "【現貨秒發】宮崎駿 龍貓卡西法夢幻聯動 X MMLAND喵喵島" },
    { id: 7, distributor: "kytoyscollection", name: "【海外現貨】動感光波工作室 暴怒小新（眼睛可發光） 蠟筆小新" },
    { id: 8, distributor: "toystation", name: "【預購】蠟筆小新 第17彈 江口洋介小新 X 動感光波工作室" },
    { id: 9, distributor: "toystation", name: "【補款】葬送的芙莉蓮 系列蒐藏掛畫《持杖芙莉蓮》裝飾畫 [星空 Studio]" },
    { id: 10, distributor: "uninhabitedisland", name: "【預購】葬送的芙莉蓮《情書芙莉蓮》動漫藝術裝飾畫 X 星空工作室" },
  ];
  const pairOf = (a: number, b: number) =>
    computeMatches(corpus).some(
      (p) => p.listingId === a && p.matchedListingId === b,
    );

  it("keeps genuinely identical products", () => {
    expect(pairOf(5, 6)).toBe(true); // 龍貓卡西法：同工作室、同商品
  });

  it("rejects different products that only share a franchise name", () => {
    expect(pairOf(1, 2)).toBe(false); // 蝙蝠俠 ≠ 蝙蝠俠vs泥臉
    expect(pairOf(2, 4)).toBe(false);
  });

  it("rejects different products from the same studio", () => {
    expect(pairOf(7, 8)).toBe(false); // 暴怒小新 ≠ 江口洋介小新
    expect(pairOf(9, 10)).toBe(false); // 持杖芙莉蓮 ≠ 情書芙莉蓮
  });
});

describe("computeMatches", () => {
  const listings = [
    { id: 1, distributor: "kytoyscollection", name: "【海外現貨】抽象 002 卡卡西阿尼 火影忍者 間諜家家酒" },
    { id: 2, distributor: "toyer", name: "【預購】抽象 002 卡卡西阿尼 火影忍者" },
    { id: 3, distributor: "toystation", name: "【現貨秒發】寶可夢 耿鬼 X FXW" },
    { id: 4, distributor: "kytoyscollection", name: "【海外現貨】抽象 004 第七班共鳴 天照阿尼亞" },
  ];

  it("matches the same product across distributors, both directions", () => {
    const pairs = computeMatches(listings);
    expect(pairs.some((p) => p.listingId === 1 && p.matchedListingId === 2)).toBe(true);
    expect(pairs.some((p) => p.listingId === 2 && p.matchedListingId === 1)).toBe(true);
  });

  it("does not match unrelated products", () => {
    const pairs = computeMatches(listings);
    expect(pairs.some((p) => p.listingId === 3)).toBe(false);
  });

  it("never matches within the same distributor", () => {
    const pairs = computeMatches(listings);
    expect(pairs.some((p) => p.listingId === 1 && p.matchedListingId === 4)).toBe(false);
  });

  it("does not match different characters sharing only a scale marker and a series word", () => {
    const pairs = computeMatches([
      { id: 10, distributor: "toyer", name: "【預購】海賊王 1/6 羅賓" },
      { id: 11, distributor: "toystation", name: "【現貨秒發】海賊王 1/6 索隆" },
    ]);
    expect(pairs).toHaveLength(0);
  });

  it("matches the same product even when CJK words are glued or extended (real missed case)", () => {
    const pairs = computeMatches([
      { id: 10, distributor: "kytoyscollection", name: "【海外現貨】喵喵島 MMLAND 龍貓卡西法" },
      { id: 261, distributor: "toystation", name: "【現貨秒發】宮崎駿 龍貓卡西法夢幻聯動 X MMLAND喵喵島" },
    ]);
    expect(pairs.some((p) => p.listingId === 10 && p.matchedListingId === 261)).toBe(true);
  });

  it("does not match different products sharing only a long franchise title", () => {
    const pairs = computeMatches([
      { id: 198, distributor: "kytoyscollection", name: "【海外現貨】eve工作室 天使菲倫 共鳴芙莉蓮 葬送的芙莉蓮" },
      { id: 120, distributor: "toystation", name: "【現貨秒發】葬送的芙莉蓮 蛄蛹者 芙莉蓮 X Cookie餅乾" },
    ]);
    expect(pairs).toHaveLength(0);
  });

  it("does not match different products from the same studio and franchise", () => {
    // 同為喵喵島×吉卜力，但一個是無臉男、一個是龍貓卡西法——不可配對
    const pairs = computeMatches([
      {
        id: 8,
        distributor: "kytoyscollection",
        name: "【海外現貨】喵喵島 MMLAND 無臉男 坊寶寶の野餐 神隱少女 宮崎駿",
      },
      {
        id: 261,
        distributor: "toystation",
        name: "【現貨秒發】宮崎駿 龍貓卡西法夢幻聯動 X MMLAND喵喵島",
      },
    ]);
    expect(pairs).toHaveLength(0);
  });
});

describe("computeMatches — 大量商品（2026-11-02 全量回填崩潰）", () => {
  it("does not overflow when thousands of listings share a common token", () => {
    // 全量回填後約 3 萬件，常見詞的桶子兩兩組合超過 Set 上限（2^24）而 RangeError。
    // 8000 件、三家代理商共享「商品」：跨家組合約 2100 萬組 key，舊寫法崩潰。
    const shops = ["toystation", "toyer", "kytoyscollection"];
    const corpus = Array.from({ length: 8000 }, (_, i) => ({
      id: i + 1,
      distributor: shops[i % 3],
      name: `【預購】預購 商品${i} 編號${i * 7919}`,
    }));
    // 混入一組真正的同款，確認略過常見詞後仍配得到
    corpus.push(
      { id: 90001, distributor: "toystation", name: "【預購】蒼藍幻影 騎士團長 雕像 X 星辰工作室" },
      { id: 90002, distributor: "kytoyscollection", name: "【GK預購】星辰工作室 蒼藍幻影 騎士團長 雕像" },
    );
    const pairs = computeMatches(corpus);
    expect(pairs.some((p) => p.listingId === 90001 && p.matchedListingId === 90002)).toBe(true);
  }, 60_000);
});

describe("computeMatches — 罕見詞桶子組合過多（2026-11-04 全目錄 7.8 萬件崩潰）", () => {
  it("does not overflow when many below-cutoff tokens each cover hundreds of listings", () => {
    // 常見詞門檻是商品數的 2%，商品越多門檻越高：7.8 萬件時門檻 1558，
    // 「少女」「悟空」這類詞都在門檻內，跨家候選組合遠超 Set 上限（2^24）。
    // 3.6 萬件、每件兩個詞、每個詞 720 件（剛好不超過門檻）：跨家組合約 2300 萬組。
    const shops = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9"];
    const corpus = Array.from({ length: 36000 }, (_, i) => ({
      id: i + 1,
      distributor: shops[i % 9],
      name: `ga${i % 50} gb${Math.floor(i / 50) % 50}`,
    }));
    corpus.push(
      { id: 90001, distributor: "toystation", name: "【預購】蒼藍幻影 騎士團長 雕像 X 星辰工作室" },
      { id: 90002, distributor: "kytoyscollection", name: "【GK預購】星辰工作室 蒼藍幻影 騎士團長 雕像" },
    );
    const pairs = computeMatches(corpus);
    expect(pairs.some((p) => p.listingId === 90001 && p.matchedListingId === 90002)).toBe(true);
  }, 120_000);
});

describe("seriesRankSql", () => {
  it("matches seriesRank", async () => {
    const db = await freshDb();
    const { sql, args } = seriesRankSql();
    for (const series of [...POPULAR_SERIES.slice(0, 3), "不存在的作品", null]) {
      const result = await db.execute({
        sql: `SELECT ${sql} AS rank FROM (SELECT ?::text AS series) s`,
        args: [...args, series],
      });
      expect(Number(result.rows[0].rank)).toBe(seriesRank(series));
    }
  });
});
