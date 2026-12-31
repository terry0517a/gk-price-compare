import { describe, it, expect, beforeEach, vi } from "vitest";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// 閘門元件會向 Next 的路由要「重新向伺服器要這一頁」；測試裡沒有路由，給個空的
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
import { freshDb } from "./db/helpers";
import type { Db } from "../lib/db/driver";
import {
  upsertListing,
  selectImageReviewQueue,
  countImageReviewQueue,
  countOutdatedImageScores,
  applyImageReview,
  markImageReviewFailed,
  applyReviewBatch,
  getRerateInput,
  applyRerates,
  propagateMatchedRatings,
  hideBlockedListings,
  IMAGE_REVIEW_MAX_FAILURES,
  type Listing,
} from "../lib/db/client";
import {
  KEPT_TAGS,
  parseScores,
  rateImage,
  serializeScores,
  stricterRating,
  type ImageRating,
  type ImageScores,
} from "../lib/image-review";
import { computeRerates, isChildCharacter, rateListingImage, type RerateRow } from "../lib/rerate";
import { detectRating } from "../lib/matching";
import { enrichAndMatch } from "../lib/scrape-runner";
import ContentGate from "../app/content-gate";

const scores = (o: Partial<ImageScores>): ImageScores => ({
  general: 0.01, sensitive: 0.9, questionable: 0, explicit: 0, tags: {}, ...o,
});

describe("rateImage：已存分數就能判的規則", () => {
  it("內衣、泳裝標籤至少是性感系", () => {
    expect(rateImage(scores({ questionable: 0.02, tags: { swimsuit: 0.6 } }))).toBe("suggestive");
    expect(rateImage(scores({ questionable: 0.02, tags: { panties: 0.5 } }))).toBe("suggestive");
    expect(rateImage(scores({ questionable: 0.02, tags: { panties: 0.49 } }))).toBe("general");
    expect(rateImage(scores({ questionable: 0.02, tags: { nude: 0.55 } }))).toBe("suggestive");
  });

  it("性感系的圖再加上打碼、裸體或 explicit 偏高就是 18+", () => {
    expect(rateImage(scores({ questionable: 0.6, explicit: 0.15 }))).toBe("adult");
    expect(rateImage(scores({ questionable: 0.5, tags: { nude: 0.5 } }))).toBe("adult");
    expect(rateImage(scores({ questionable: 0.5, tags: { censored: 0.5 } }))).toBe("adult");
    expect(rateImage(scores({ questionable: 0.6, explicit: 0.14 }))).toBe("suggestive");
  });

  it("剛好在門檻上的不會因為浮點誤差漏掉", () => {
    expect(rateImage(scores({ questionable: 0.059, explicit: 0.011 }))).toBe("suggestive");
  });

  it("普通圖被誤認成打碼的不受影響", () => {
    expect(rateImage(scores({ general: 0.83, questionable: 0.03, explicit: 0.015, tags: { censored: 0.63 } }))).toBe("general");
  });
});

describe("rateImage：男性裸上身", () => {
  const male = { nipples: 0.75, male_focus: 0.97, "1boy": 0.99, pectorals: 0.8 };

  it("只因 nipples 而且明顯是男性時不算 18+", () => {
    expect(rateImage(scores({ questionable: 0.037, explicit: 0.004, tags: male }))).toBe("general");
    // 1boy 不一定高（浩克 0.36），male_focus 高就夠
    expect(rateImage(scores({ questionable: 0.036, tags: { nipples: 0.62, male_focus: 0.96, "1boy": 0.36 } }))).toBe("general");
    expect(rateImage(scores({ questionable: 0.2, tags: male }))).toBe("suggestive");
  });

  it("女性、男女同框、其他成人標籤、整體風險高的仍是 18+", () => {
    expect(rateImage(scores({ questionable: 0.04, tags: { nipples: 0.75, "1girl": 0.98, breasts: 0.9 } }))).toBe("adult");
    expect(rateImage(scores({ questionable: 0.04, tags: { ...male, "1girl": 0.8 } }))).toBe("adult");
    expect(rateImage(scores({ questionable: 0.04, tags: { ...male, breasts: 0.6 } }))).toBe("adult");
    expect(rateImage(scores({ questionable: 0.04, tags: { ...male, penis: 0.6 } }))).toBe("adult");
    expect(rateImage(scores({ questionable: 0.55, tags: male }))).toBe("adult");
  });

  it("舊版分數沒有男女標籤，維持 18+", () => {
    expect(rateImage(scores({ questionable: 0.037, tags: { nipples: 0.75 } }))).toBe("adult");
  });
});

describe("rateListingImage：兒童外觀", () => {
  const child = { "1girl": 0.98, loli: 0.5 };

  it("達到 18+ 等級的不收錄", () => {
    expect(rateImage(scores({ questionable: 0.2, explicit: 0.6, tags: child }))).toBe("blocked");
    expect(rateImage(scores({ questionable: 0.4, tags: child }))).toBe("blocked");
    // 模型認不出年齡時靠品名
    expect(rateListingImage("【預購】魔法少女伊莉雅 X 某工作室", scores({ explicit: 0.86 }))).toBe("blocked");
    // 圖片乾淨但品名寫明 R18：商品本身就是成人向
    expect(rateListingImage("【R18預購】某工作室 可莉 原神", scores({ questionable: 0.01 }))).toBe("blocked");
  });

  it("達到性感系等級的放 18+", () => {
    expect(rateImage(scores({ questionable: 0.12, tags: child }))).toBe("adult");
    expect(rateListingImage("【預購】蜜莉姆·納瓦", scores({ questionable: 0.025, explicit: 0.013, tags: { underwear: 0.33 } }))).toBe("adult");
    expect(rateListingImage("靈魔工作室 法僕塔和娜娜奇", scores({ general: 0.084, questionable: 0.035, tags: { topless: 0.48 } }))).toBe("adult");
    expect(rateListingImage("泳裝灰原哀", scores({ questionable: 0.03, tags: { swimsuit: 0.9 } }))).toBe("adult");
  });

  it("普通的兒童角色公仔不受影響", () => {
    expect(rateListingImage("間諜家家酒 安妮亞", scores({ general: 0.9, questionable: 0.001, tags: { child: 0.8 } }))).toBe("general");
    expect(rateListingImage("鬼滅之刃 禰豆子", scores({ questionable: 0.03, explicit: 0.002, tags: { "1girl": 0.95 } }))).toBe("general");
    // 裙襬、玩水造型常被標成內衣或泳裝，但模型仍認為是普通圖
    expect(rateListingImage("宮崎駿 奔跑的波妞", scores({ general: 0.18, questionable: 0.008, tags: { child: 0.33, underwear: 0.6 } }))).toBe("general");
  });

  it("品名判斷避開工作室名、同名的成年角色", () => {
    expect(isChildCharacter("【預購】Lolikoo蘿莉控 1/6 提豐 明日方舟")).toBe(false);
    expect(isChildCharacter("皇呱《暴走蘿莉》英雄聯盟 金克絲裝飾畫")).toBe(false);
    expect(isChildCharacter("TriEagle 1/4 可可莉克 無期迷途")).toBe(false);
    expect(isChildCharacter("宮野志保 灰原哀 雪莉 名偵探柯南立體畫")).toBe(false);
    expect(isChildCharacter("FWS 洗浴蘿莉系列-03")).toBe(true);
    expect(isChildCharacter("【預購】小雪糕 火花騎士可莉")).toBe(true);
  });
});

describe("分數的存檔格式", () => {
  it("帶版本號，讀回來判定結果相同；沒有版本號的是版本 1", () => {
    const stored = serializeScores(scores({ questionable: 0.12345, tags: { loli: 0.456, bra: 0.05 } }));
    expect(JSON.parse(stored)).toMatchObject({ v: 2, t: { loli: 0.46 } });
    expect(parseScores(stored)).toMatchObject({ version: 2, scores: { questionable: 0.123, tags: { loli: 0.46 } } });
    expect(parseScores('{"r":[0.9,0.1,0,0],"t":{}}')?.version).toBe(1);
    expect(parseScores(null)).toBeNull();
    expect(parseScores('{"fail":1}')).toBeNull();
    expect(KEPT_TAGS).toEqual(expect.arrayContaining(["loli", "child", "male_focus", "1boy", "1girl", "breasts"]));
  });

  it("blocked 至少當成 18+", () => {
    expect(stricterRating("general", "blocked")).toBe("adult");
  });
});

describe("品名關鍵字", () => {
  it("補上同義寫法與成人片演員", () => {
    for (const name of [
      "光塑工作室 約爾一起過家家（可動硅膠用品）",
      "【現貨】Puffer Studio 原神 可月兌 賽車女郎",
      "【預購】泥棒貓 熒 迷你尺寸可月脫立體畫",
      "某工作室 娜美 可脱",
      "LSP｜明日香 1/4 三版本 (18禁)",
      "某工作室 十八禁",
      "【PVC預購】美姬娃娃 三上悠亞 正版授權",
      "Honey select studio 《純白謝禮》av女優",
    ]) expect(detectRating(name), name).toBe("adult");
    expect(detectRating("【預購】獵人 第六十八彈 俠客")).toBe("general");
    expect(detectRating("【預購】Yav May美伢 拉普拉斯 寶可夢")).toBe("general");
  });
});

describe("年齡聲明閘門", () => {
  it("一律用「我已滿 18 歲」；閘門本身不帶任何商品內容", () => {
    const props: ComponentProps<typeof ContentGate> = { badge: "性感系", title: "性感系專區", description: "說明" };
    // 內容由伺服器決定送不送（見 site-pages 與 api-routes 的測試）：這個元件不接受子內容
    expect(Object.keys(props)).not.toContain("children");
    const html = renderToStaticMarkup(createElement(ContentGate, props));
    expect(html).toContain("我已滿 18 歲");
    expect(html).toContain("性感系專區");
    expect(html).not.toContain("確定進入");
  });
});

const row = (o: Partial<RerateRow> & { id: number }): RerateRow => ({
  name: "某工作室 娜美", contentRating: "general", ratingSource: "auto", reviewStatus: "approved",
  imageRating: "general", imageScores: '{"r":[0.9,0.1,0,0],"t":{}}', ...o,
});
const SEXY = '{"r":[0.01,0.8,0.2,0],"t":{}}';
const EXPLICIT = '{"r":[0,0,0.1,0.9],"t":{}}';

describe("computeRerates", () => {
  it("同款取最嚴格者，只傳一層", () => {
    const rows = [row({ id: 1, imageScores: SEXY, imageRating: "suggestive", contentRating: "suggestive" }), row({ id: 2 }), row({ id: 3 })];
    const pairs = [{ a: 1, b: 2 }, { a: 2, b: 3 }];
    const first = computeRerates(rows, pairs);
    expect(first).toEqual([expect.objectContaining({ id: 2, rating: "suggestive", imageRating: "suggestive", hide: false })]);
    // 套用之後再跑一次：已經被帶高的 2 不會再把 3 帶高
    const after = rows.map((r) => (r.id === 2 ? { ...r, contentRating: "suggestive" as const, imageRating: "suggestive" as const } : r));
    expect(computeRerates(after, pairs)).toEqual([]);
    expect(computeRerates(after, pairs, { raiseOnly: true })).toEqual([]);
  });

  it("人工分級只會升、不會降，也不會自動隱藏；人工下架的不動", () => {
    const changes = computeRerates([
      row({ id: 1, ratingSource: "manual", contentRating: "suggestive", imageScores: EXPLICIT, imageRating: "adult" }),
      row({ id: 2, ratingSource: "manual", contentRating: "adult" }),
      row({ id: 3, ratingSource: "manual", reviewStatus: "pending", imageScores: EXPLICIT }),
      row({ id: 4, ratingSource: "manual", contentRating: "suggestive", name: "伊莉雅", imageScores: EXPLICIT }),
    ], []);
    expect(changes).toEqual([
      expect.objectContaining({ id: 1, rating: "adult", hide: false }),
      expect.objectContaining({ id: 4, rating: "adult", imageRating: "blocked", hide: false }),
    ]);
  });

  it("人工分級的被同款帶高之後，也不會再往外傳", () => {
    const pairs = [{ a: 1, b: 2 }, { a: 2, b: 3 }];
    const rows = [
      row({ id: 1, imageScores: SEXY, imageRating: "suggestive", contentRating: "suggestive" }),
      row({ id: 2, ratingSource: "manual" }),
      row({ id: 3 }),
    ];
    const [change, ...rest] = computeRerates(rows, pairs);
    expect(rest).toEqual([]);
    expect(change).toMatchObject({ id: 2, rating: "suggestive" });
    rows[1] = { ...rows[1], contentRating: change.rating, imageRating: change.imageRating };
    expect(computeRerates(rows, pairs)).toEqual([]);
  });

  it("兒童外觀的成人圖改成隱藏，同款的別家也一樣", () => {
    const changes = computeRerates([
      row({ id: 1, name: "伊莉雅", imageScores: EXPLICIT, imageRating: "adult", contentRating: "adult" }),
      row({ id: 2, name: "伊莉雅" }),
    ], [{ a: 1, b: 2 }]);
    expect(changes.map((c) => [c.id, c.hide, c.imageRating])).toEqual([[1, true, "blocked"], [2, true, "blocked"]]);
  });

  it("框畫標題不同就不是同一張圖", () => {
    const sexy = { imageScores: SEXY, imageRating: "suggestive" as const, contentRating: "suggestive" as const };
    const rows = [
      row({ id: 1, name: "巴洛克《泳池明日香》裝飾畫", ...sexy }),
      row({ id: 2, name: "巴洛克《碎片明日香》裝飾畫" }),
      row({ id: 3, name: "【預購】巴洛克《泳池 明日香》冰箱貼" }),
    ];
    expect(computeRerates(rows, [{ a: 1, b: 2 }, { a: 1, b: 3 }]).map((c) => c.id)).toEqual([3]);
  });
});

const make = (o: Partial<Listing>): Listing => ({
  distributor: "toystation", name: "某工作室 魯夫 海賊王", price: 5000, fullPrice: 5000, depositPrice: null,
  currency: "TWD", stockStatus: "preorder", sourceUrl: `https://e.com/${Math.random()}`,
  imageUrl: "https://e.com/a.jpg", scrapedAt: "2026-12-01T00:00:00.000Z", series: null,
  contentRating: "general", ratingSource: "auto", description: null, isFeatured: false,
  variants: null, reviewStatus: "approved", ...o,
});
const NOW = "2026-12-29T00:00:00.000Z";
const URL_A = "https://e.com/a.jpg";

describe("資料庫", () => {
  let db: Db;
  const get = async (name: string) =>
    (await db.execute({ sql: `SELECT id, content_rating AS rating, review_status AS status, image_rating AS image,
                                     image_scores AS scores, group_lead_id AS lead FROM listings WHERE name = ?`, args: [name] })).rows[0];
  const review = async (name: string, imageRating: ImageRating | null, stored: string | null = null, now = NOW) =>
    applyImageReview(db, { id: Number((await get(name)).id), imageUrl: URL_A, imageRating, scores: stored, now });
  const pair = (a: unknown, b: unknown, score: number) =>
    db.execute({ sql: "INSERT INTO listing_matches (listing_id, matched_listing_id, score) VALUES (?, ?, ?)", args: [Number(a), Number(b), score] });

  beforeEach(async () => {
    db = await freshDb();
  });

  it("人工標過的取較嚴格者：會升級、不會降級", async () => {
    await upsertListing(db, make({ name: "人工性感", contentRating: "suggestive", ratingSource: "manual" }));
    await upsertListing(db, make({ name: "人工18+", contentRating: "adult", ratingSource: "manual" }));
    await review("人工性感", "adult");
    await review("人工18+", "general");
    expect(await get("人工性感")).toMatchObject({ rating: "adult", status: "approved" });
    expect(await get("人工18+")).toMatchObject({ rating: "adult", status: "approved" });
  });

  it("不收錄的自動隱藏並解散分組；站長人工放行過的只放 18+", async () => {
    await upsertListing(db, make({ name: "不收錄" }));
    await upsertListing(db, make({ name: "組員" }));
    await upsertListing(db, make({ name: "人工放行", contentRating: "suggestive", ratingSource: "manual" }));
    const lead = Number((await get("不收錄")).id);
    await db.execute({ sql: "UPDATE listings SET group_lead_id = ? WHERE name IN ('不收錄', '組員')", args: [lead] });
    await review("不收錄", "blocked");
    await review("人工放行", "blocked");
    expect(await get("不收錄")).toMatchObject({ rating: "adult", status: "hidden", image: "blocked", lead: null });
    expect(await get("組員")).toMatchObject({ lead: null });
    expect(await get("人工放行")).toMatchObject({ rating: "adult", status: "approved", image: "blocked" });
    // 每晚整理不會把它放出來
    await enrichAndMatch(db);
    expect(await get("不收錄")).toMatchObject({ status: "hidden" });
    // 狀態被別的流程改回公開時，會重新隱藏
    await db.execute("UPDATE listings SET review_status = 'approved' WHERE name = '不收錄'");
    expect(await hideBlockedListings(db)).toBe(1);
    expect(await get("不收錄")).toMatchObject({ status: "hidden" });
    expect(await get("人工放行")).toMatchObject({ status: "approved" });
  });

  it("同一張圖一時 404：保留原本的結果，也不再重排", async () => {
    await upsertListing(db, make({ name: "暫時404" }));
    await review("暫時404", "adult", '{"r":[0,0,0.1,0.9],"t":{}}');
    await review("暫時404", null);
    expect(await get("暫時404")).toMatchObject({ rating: "adult", image: "adult" });
    expect(await countOutdatedImageScores(db)).toBe(0);
  });

  it("舊版分數排在新商品之後：18+／性感系優先，再來是風險高的", async () => {
    for (const [name, r, rating] of [
      ["低風險", '{"r":[1,0,0,0],"t":{}}', "general"],
      ["高風險", '{"r":[0.9,0,0.05,0],"t":{}}', "general"],
      ["性感", '{"r":[0,0.9,0.1,0],"t":{}}', "suggestive"],
      ["已是新版", serializeScores(scores({})), "general"],
    ] as const) {
      await upsertListing(db, make({ name }));
      await review(name, rating, r);
    }
    await upsertListing(db, make({ name: "新商品", reviewStatus: "pending" }));
    await upsertListing(db, make({ name: "壞圖" }));
    await markImageReviewFailed(db, Number((await get("壞圖")).id), NOW);

    const names = async (outdated: boolean) =>
      (await selectImageReviewQueue(db, 10, undefined, { includeOutdated: outdated, startedAt: "2026-12-30T00:00:00.000Z" })).map((t) => t.name);
    expect(await names(false)).toEqual(["新商品", "壞圖"]);
    expect(await names(true)).toEqual(["新商品", "壞圖", "性感", "高風險", "低風險"]);
    expect(await countImageReviewQueue(db)).toBe(2);
    expect(await countOutdatedImageScores(db)).toBe(3);
  });

  it("同一張圖失敗滿次數就不再每晚重試；換圖或隔 30 天後再給機會", async () => {
    const listing = make({ name: "壞圖" });
    await upsertListing(db, listing);
    const id = Number((await get("壞圖")).id);
    const queue = async (startedAt: string) => (await selectImageReviewQueue(db, 10, undefined, { startedAt })).length;
    for (let i = 1; i < IMAGE_REVIEW_MAX_FAILURES; i++) await markImageReviewFailed(db, id, NOW);
    expect(await queue("2026-12-30T00:00:00.000Z")).toBe(1);
    await markImageReviewFailed(db, id, NOW);
    expect(JSON.parse(String((await get("壞圖")).scores))).toMatchObject({ fail: IMAGE_REVIEW_MAX_FAILURES });
    expect(await queue("2026-12-30T00:00:00.000Z")).toBe(0);
    expect(await queue("2027-02-01T00:00:00.000Z")).toBe(1);
    await upsertListing(db, { ...listing, imageUrl: "https://e.com/new.jpg" });
    expect(await queue("2026-12-30T00:00:00.000Z")).toBe(1);
    await markImageReviewFailed(db, id, NOW);
    expect(JSON.parse(String((await get("壞圖")).scores))).toMatchObject({ fail: 1 });
  });

  it("這次執行中才失敗的不會再拿出來", async () => {
    await upsertListing(db, make({ name: "壞圖" }));
    await markImageReviewFailed(db, Number((await get("壞圖")).id), "2026-12-29T05:00:00.000Z");
    expect(await selectImageReviewQueue(db, 10, undefined, { startedAt: "2026-12-29T04:00:00.000Z" })).toEqual([]);
  });

  it("重算：寫入分級與隱藏，並退出原本的分組", async () => {
    await upsertListing(db, make({ name: "泳裝圖" }));
    await upsertListing(db, make({ name: "組員" }));
    await upsertListing(db, make({ name: "伊莉雅" }));
    await review("泳裝圖", "general", '{"r":[0.01,0.95,0.02,0],"t":{"swimsuit":0.9}}');
    await review("伊莉雅", "adult", EXPLICIT);
    await db.execute(`UPDATE listings SET group_lead_id = (SELECT id FROM listings WHERE name = '泳裝圖'), group_sellers = 2
                      WHERE name IN ('泳裝圖', '組員')`);
    const { rows, pairs } = await getRerateInput(db);
    expect(await applyRerates(db, computeRerates(rows, pairs))).toBe(2);
    expect(await get("泳裝圖")).toMatchObject({ rating: "suggestive", image: "suggestive", lead: null });
    expect(await get("組員")).toMatchObject({ rating: "general", lead: null });
    expect(await get("伊莉雅")).toMatchObject({ status: "hidden", image: "blocked" });
    const again = await getRerateInput(db);
    expect(computeRerates(again.rows, again.pairs)).toEqual([]);
  });

  it("每晚：配對分數夠高的同款取最嚴格者，隔天整理不會還原", async () => {
    for (const name of ["甲 春麗", "乙 春麗", "丙 春麗", "丁 春麗"]) await upsertListing(db, make({ name }));
    await review("甲 春麗", "suggestive", SEXY);
    for (const name of ["乙 春麗", "丙 春麗", "丁 春麗"]) await review(name, "general", '{"r":[0.9,0.1,0,0],"t":{}}');
    const id = async (name: string) => (await get(name)).id;
    await pair(await id("甲 春麗"), await id("乙 春麗"), 0.9);
    await pair(await id("乙 春麗"), await id("丙 春麗"), 0.9);
    await pair(await id("甲 春麗"), await id("丁 春麗"), 0.7);
    expect(await propagateMatchedRatings(db)).toEqual({ raised: 1, hidden: 0 });
    expect(await propagateMatchedRatings(db)).toEqual({ raised: 0, hidden: 0 });
    expect(await get("乙 春麗")).toMatchObject({ rating: "suggestive" });
    expect(await get("丙 春麗")).toMatchObject({ rating: "general" });
    expect(await get("丁 春麗")).toMatchObject({ rating: "general" });
    await enrichAndMatch(db);
    expect(await get("乙 春麗")).toMatchObject({ rating: "suggestive" });
  });

  it("人工下架的完全不動", async () => {
    await upsertListing(db, make({ name: "人工下架" }));
    await applyReviewBatch(db, [Number((await get("人工下架")).id)], "hide");
    await review("人工下架", "blocked", EXPLICIT);
    expect(await get("人工下架")).toMatchObject({ rating: "general", status: "pending" });
  });
});
