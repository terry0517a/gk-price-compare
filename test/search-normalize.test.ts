import { describe, it, expect, beforeAll } from "vitest";
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import { queryListingsPage, setGroups, upsertListing, type Listing, type ListingsQuery } from "../lib/db/client";
import { detectSeries, SERIES_VOCABULARY } from "../lib/matching";
import {
  buildSearchTerms,
  foldText,
  MAX_SEARCH_TERMS,
  patternFor,
  referencedSeries,
  splitKnownWords,
} from "../lib/search-normalize";

describe("搜尋字詞的處理", () => {
  it("簡體、日文漢字、全形都轉成同一種寫法", () => {
    expect(foldText("海贼王")).toBe(foldText("海賊王"));
    expect(foldText("呪術廻戦")).toBe(foldText("咒術迴戰"));
    expect(foldText("咒术回战")).toBe(foldText("咒術迴戰"));
    expect(foldText("聖闘士")).toBe(foldText("圣斗士"));
    expect(foldText("ＧＫ　Ｌｕｆｆｙ")).toBe("gk luffy");
    expect(foldText("  魯夫   尼卡 ")).toBe(foldText("魯夫 尼卡"));
  });

  it("產生的比對寫法接受每個字的各種寫法，符號當普通文字", () => {
    const luffy = new RegExp(patternFor(foldText("魯夫")), "i");
    expect(luffy.test("尼卡魯夫")).toBe(true);
    expect(luffy.test("尼卡鲁夫")).toBe(true);
    expect(luffy.test("尼卡路飛")).toBe(false);
    // 英數字：大小寫、全形都算（資料庫比對時不分大小寫）
    const gk = new RegExp(patternFor("gk7"), "i");
    expect(["GK7", "gk7", "ＧＫ７", "ｇｋ７"].every((text) => gk.test(text))).toBe(true);
    // 「.」「*」「(」等符號不能變成萬用字元
    expect(patternFor("1/4")).toBe("[1１]\\/[4４]");
    const literal = new RegExp(patternFor("a.b*(c)"), "i");
    expect(literal.test("a.b*(c)")).toBe(true);
    expect(literal.test("axbbbc")).toBe(false);
    // 作品英文名中間的空白可有可無
    const onePiece = new RegExp(patternFor("one piece"), "i");
    expect(onePiece.test("ONE PIECE")).toBe(true);
    expect(onePiece.test("onepiece")).toBe(true);
  });

  it("沒打空白時，把認得的作品名與角色名拆開", () => {
    const split = (text: string) => splitKnownWords(foldText(text));
    expect(split("海賊王魯夫")).toEqual([foldText("海賊王"), foldText("魯夫")]);
    expect(split("魯夫海賊王")).toEqual([foldText("海賊王"), foldText("魯夫")]);
    expect(split("鬼滅之刃禰豆子")).toEqual([foldText("鬼滅之刃"), foldText("禰豆子")]);
    expect(split("路飛尼卡")).toEqual([foldText("路飛"), foldText("尼卡")]);
    // 整個詞本身就認得，或完全不認得：不拆
    expect(split("魔物獵人")).toEqual([foldText("魔物獵人")]);
    expect(split("某某工作室")).toEqual([foldText("某某工作室")]);
    // 英數的詞不從更長的英數字裡拆出來
    expect(split("evangelion")).toEqual(["evangelion"]);
    expect(split("evax")).toEqual(["evax"]);
    expect(split("eva初號機")).toEqual(["eva", foldText("初號機")]);
  });

  it("作品別名等於點了那部作品；各地譯名互通", () => {
    expect(buildSearchTerms("航海王")).toMatchObject([{ series: "海賊王" }]);
    expect(buildSearchTerms("海贼王")).toMatchObject([{ series: "海賊王" }]);
    expect(buildSearchTerms("ワンピース")).toMatchObject([{ series: "海賊王" }]);
    expect(buildSearchTerms("One Piece 索隆")).toMatchObject([{ series: "海賊王" }, { series: null }]);
    expect(buildSearchTerms("呪術廻戦")).toMatchObject([{ series: "咒術迴戰" }]);
    const luffy = buildSearchTerms("路飞")[0];
    expect(luffy.series).toBeNull();
    expect(luffy.patterns.map((p) => p.regex)).toEqual([patternFor(foldText("路飛")), patternFor(foldText("魯夫"))]);
    // 容易撞到別的角色的短譯名，只在那部作品裡才算
    const vegeta = buildSearchTerms("貝吉塔")[0];
    expect(vegeta.patterns).toContainEqual({ regex: patternFor(foldText("達爾")), series: "七龍珠" });
    // 「克洛克達爾」裡的「達爾」不是貝吉塔
    const crocodile = buildSearchTerms("克洛克達爾")[0].patterns.map((p) => p.regex);
    expect(crocodile).toEqual([patternFor(foldText("克洛克達爾")), patternFor(foldText("克羅克達爾"))]);
  });

  it("字詞數量有上限；空白的搜尋沒有條件", () => {
    expect(buildSearchTerms("a b c d e f g h i")).toHaveLength(MAX_SEARCH_TERMS);
    expect(buildSearchTerms("   ")).toEqual([]);
  });

  it("別名表裡寫的作品名都是作品表裡真的有的", () => {
    const known = new Set(SERIES_VOCABULARY.map((v) => v.series));
    expect(referencedSeries().filter((name) => !known.has(name))).toEqual([]);
  });
});

describe("搜尋（資料庫）", () => {
  let db: Db;
  const make = (name: string, extra: Partial<Listing> = {}): Listing => ({
    distributor: "toystation", name, price: 5000, fullPrice: 5000, depositPrice: null, currency: "TWD",
    stockStatus: "preorder", sourceUrl: `https://e.com/${encodeURIComponent(name)}`, imageUrl: "https://e.com/a.jpg",
    scrapedAt: "2026-12-01T00:00:00.000Z", series: detectSeries(name), contentRating: "general", ratingSource: "auto",
    description: null, isFeatured: false, variants: null, reviewStatus: "approved", ...extra,
  });
  const search = async (q: string, extra: Partial<ListingsQuery> = {}) =>
    (
      await queryListingsPage(db, {
        contentRating: "general", q, distributor: "", stock: "", series: "", sort: "newest", offset: 0, limit: 50, ...extra,
      })
    ).items
      .map((l) => l.name)
      .sort();

  beforeAll(async () => {
    db = await freshDb();
    for (const name of [
      "甲工作室 海賊王 尼卡魯夫",
      "乙工作室 尼卡路飛 五檔",
      "丙工作室 尼卡鲁夫 简体店家",
      "丁工作室 索隆 三刀流",
      "戊工作室 七龍珠 達爾 超賽",
      "己工作室 海賊王 克洛克達爾",
      "庚工作室 聖鬥士星矢 黃金聖衣",
      "辛工作室 圣斗士 天馬",
      "壬工作室 白胡子 頂上戰爭",
      "癸工作室 ＧＫ 100% (限定) 1/4",
    ]) {
      await upsertListing(db, make(name));
    }
  });

  it("繁體、簡體、各地譯名搜到的是同一批", async () => {
    const all = ["丙工作室 尼卡鲁夫 简体店家", "乙工作室 尼卡路飛 五檔", "甲工作室 海賊王 尼卡魯夫"];
    expect(await search("魯夫")).toEqual(all);
    expect(await search("鲁夫")).toEqual(all);
    expect(await search("路飛")).toEqual(all);
    expect(await search("路飞")).toEqual(all);
    expect(await search("尼卡路飛")).toEqual(all);
    expect(await search("白鬍子")).toEqual(["壬工作室 白胡子 頂上戰爭"]);
    expect(await search("聖鬥士")).toEqual(["庚工作室 聖鬥士星矢 黃金聖衣", "辛工作室 圣斗士 天馬"]);
    expect(await search("聖闘士")).toEqual(["庚工作室 聖鬥士星矢 黃金聖衣", "辛工作室 圣斗士 天馬"]);
  });

  it("搜作品名（含別名）找得到品名只寫角色的商品", async () => {
    // 「索隆」「白胡子」的品名沒寫海賊王，是靠作品欄位找到的
    const onePiece = [
      "丁工作室 索隆 三刀流",
      "丙工作室 尼卡鲁夫 简体店家",
      "乙工作室 尼卡路飛 五檔",
      "己工作室 海賊王 克洛克達爾",
      "壬工作室 白胡子 頂上戰爭",
      "甲工作室 海賊王 尼卡魯夫",
    ].sort();
    expect(await search("海賊王")).toEqual(onePiece);
    expect(await search("航海王")).toEqual(onePiece);
    expect(await search("海贼王")).toEqual(onePiece);
    expect(await search("one piece")).toEqual(onePiece);
    // 沒打空白也一樣：作品＋角色
    expect(await search("海賊王索隆")).toEqual(["丁工作室 索隆 三刀流"]);
    expect(await search("海賊王 索隆")).toEqual(["丁工作室 索隆 三刀流"]);
  });

  it("短譯名不會撞到別的角色", async () => {
    expect(await search("貝吉塔")).toEqual(["戊工作室 七龍珠 達爾 超賽"]);
    // 直接打「達爾」照字面找，兩個都有
    expect(await search("達爾")).toEqual(["己工作室 海賊王 克洛克達爾", "戊工作室 七龍珠 達爾 超賽"]);
  });

  it("符號照字面找，不會變成萬用字元或讓查詢出錯", async () => {
    expect(await search("100%")).toEqual(["癸工作室 ＧＫ 100% (限定) 1/4"]);
    expect(await search("(限定)")).toEqual(["癸工作室 ＧＫ 100% (限定) 1/4"]);
    expect(await search("gk")).toEqual(["癸工作室 ＧＫ 100% (限定) 1/4"]);
    expect(await search("1/4")).toEqual(["癸工作室 ＧＫ 100% (限定) 1/4"]);
    for (const q of [".*", "[", "\\", "(?i)", "***=x", "a{2}", "^$", "|", "\\d+", "%", "_"]) {
      await expect(search(q)).resolves.toBeInstanceOf(Array);
    }
    expect(await search(".*")).toEqual([]);
    expect(await search("_")).toEqual([]);
  });
});

describe("搜尋結果：同一件商品只出現一張卡片", () => {
  let db: Db;
  const ids: Record<string, number> = {};
  const make = (name: string, distributor: string, extra: Partial<Listing> = {}): Listing => ({
    distributor, name, price: 5000, fullPrice: 5000, depositPrice: null, currency: "TWD",
    stockStatus: "preorder", sourceUrl: `https://e.com/${distributor}/${encodeURIComponent(name)}`, imageUrl: "https://e.com/a.jpg",
    scrapedAt: "2026-12-01T00:00:00.000Z", series: null, contentRating: "general", ratingSource: "auto",
    description: null, isFeatured: false, variants: null, reviewStatus: "approved", ...extra,
  });
  const search = async (q: string, extra: Partial<ListingsQuery> = {}) => {
    const page = await queryListingsPage(db, {
      contentRating: "general", q, distributor: "", stock: "", series: "", sort: "newest", offset: 0, limit: 50, ...extra,
    });
    return { names: page.items.map((l) => l.name).sort(), total: page.total, items: page.items };
  };

  beforeAll(async () => {
    db = await freshDb();
    const rows: [string, string, Partial<Listing>?][] = [
      // 同一件商品三家在賣：代表是「代表店」，另外兩家的品名寫法不同
      ["UNO 四檔魯夫 代表店", "kytoyscollection"],
      ["四檔魯夫 X UNO工作室 26.5CM 第二家", "toystation", { stockStatus: "in_stock" }],
      ["UNO 四檔路飛 彈跳人 第三家", "toyer"],
      // 沒有同款的單獨商品
      ["別的工作室 四檔魯夫 單獨一件", "jigk"],
      // 代表已經下架、還沒重新分組的那一組
      ["舊代表 蛇姬 已下架", "kytoyscollection", { reviewStatus: "hidden" }],
      ["蛇姬 漢考克 還在賣", "toystation"],
    ];
    for (const [name, distributor, extra] of rows) await upsertListing(db, make(name, distributor, extra));
    for (const r of (await db.execute("SELECT id, name FROM listings")).rows) ids[String(r.name)] = Number(r.id);
    const lead = ids["UNO 四檔魯夫 代表店"];
    await setGroups(db, [
      { id: lead, leadId: lead, sellers: 3, minPrice: 5000 },
      { id: ids["四檔魯夫 X UNO工作室 26.5CM 第二家"], leadId: lead, sellers: 1, minPrice: null },
      { id: ids["UNO 四檔路飛 彈跳人 第三家"], leadId: lead, sellers: 1, minPrice: null },
      { id: ids["蛇姬 漢考克 還在賣"], leadId: ids["舊代表 蛇姬 已下架"], sellers: 1, minPrice: null },
    ]);
  });

  it("三家都符合時只列代表那一張，件數也照卡片算", async () => {
    const found = await search("四檔魯夫");
    expect(found.names).toEqual(["UNO 四檔魯夫 代表店", "別的工作室 四檔魯夫 單獨一件"]);
    expect(found.total).toBe(2);
    expect(found.items.find((l) => l.name === "UNO 四檔魯夫 代表店")).toMatchObject({ groupSellers: 3, groupMinPrice: 5000 });
  });

  it("關鍵字只出現在非代表那一家的品名裡，也找得到（顯示代表）", async () => {
    expect((await search("26.5CM")).names).toEqual(["UNO 四檔魯夫 代表店"]);
    expect((await search("彈跳人")).names).toEqual(["UNO 四檔魯夫 代表店"]);
  });

  it("代表已下架還沒重新分組時，顯示符合的那一件自己，不會漏掉也不會露出下架的", async () => {
    expect((await search("蛇姬")).names).toEqual(["蛇姬 漢考克 還在賣"]);
  });

  it("指定代理商或庫存狀態時不合併，每一件都列出來", async () => {
    expect((await search("四檔", { distributor: "toystation" })).names).toEqual(["四檔魯夫 X UNO工作室 26.5CM 第二家"]);
    expect((await search("四檔", { stock: "in_stock" })).names).toEqual(["四檔魯夫 X UNO工作室 26.5CM 第二家"]);
    expect((await search("四檔", { stock: "preorder" })).names).toEqual(
      ["UNO 四檔魯夫 代表店", "UNO 四檔路飛 彈跳人 第三家", "別的工作室 四檔魯夫 單獨一件"].sort(),
    );
  });

  it("分頁不會重複或漏掉", async () => {
    const first = await search("四檔", { limit: 1, offset: 0 });
    const second = await search("四檔", { limit: 1, offset: 1 });
    expect([...first.names, ...second.names].sort()).toEqual(["UNO 四檔魯夫 代表店", "別的工作室 四檔魯夫 單獨一件"]);
  });
});

describe("品名只寫角色時也歸得到作品", () => {
  it("常見角色、各地譯名", () => {
    expect(detectSeries("某工作室 白鬍子 頂上戰爭")).toBe("海賊王");
    expect(detectSeries("某工作室 尼卡路飛")).toBe("海賊王");
    expect(detectSeries("某工作室 超賽布羅利")).toBe("七龍珠");
    expect(detectSeries("某工作室 蟲柱 蝴蝶忍")).toBe("鬼滅之刃");
    expect(detectSeries("某工作室 蕾塞 花嫁")).toBe("鏈鋸人");
    expect(detectSeries("某工作室 四楓院夜一")).toBe("死神");
  });

  it("補上的角色不搶走原本的判斷：品名寫了作品或原有角色時照舊", () => {
    // 小新扮成別的角色：還是蠟筆小新
    expect(detectSeries("棉花堂 小新cos我愛羅")).toBe("蠟筆小新");
    expect(detectSeries("某工作室 寶可夢 尼卡皮卡丘")).toBe("寶可夢");
    expect(detectSeries("某工作室 艾斯奧特曼")).toBe("超人力霸王");
  });

  it("別的作品裡名字剛好含這些字的角色不算", () => {
    expect(detectSeries("某工作室 艾斯德斯 冰之女王")).toBeNull();
    expect(detectSeries("Figurama 艾斯卡諾 VS 艾斯塔羅薩")).toBeNull();
    expect(detectSeries("柴丼設計 火狐·麥克勞德")).toBeNull();
    expect(detectSeries("YZ WCF 艾斯·諾特 星十字第三彈")).toBe("死神");
    expect(detectSeries("LX 雷神艾尼路月球小兵 兵長")).toBe("海賊王");
  });
});
