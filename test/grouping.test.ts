import { describe, it, expect } from "vitest";
import { computeGroups, type GroupInput } from "../lib/grouping";
import { displayName } from "../lib/display-name";
import { freshDb } from "./db/helpers";
import { upsertListing, getGroupMembers, queryListingsPage, getListingFacets, type Listing } from "../lib/db/client";
import { enrichAndMatch } from "../lib/scrape-runner";
import { regroupListings } from "../lib/regroup";
import { priceComparison } from "../lib/pricing";
import { isAvailable } from "../lib/popularity";

const L = (id: number, distributor: string, fullPrice: number | null, popularity = 0, extra: Partial<GroupInput> = {}): GroupInput => ({
  id, distributor, fullPrice, popularity, contentRating: "general", isFeatured: false, available: true, ...extra,
});
const pair = (a: number, b: number, score: number) => ({ listingId: a, matchedListingId: b, score });

describe("computeGroups", () => {
  it("merges confident matches across stores; the cheapest one leads and carries the lowest price", () => {
    const groups = computeGroups(
      [L(1, "a", 9000, 50), L(2, "b", 8500, 80), L(3, "c", 8800, 10), L(4, "d", 5000, 99)],
      [pair(1, 2, 0.95), pair(2, 3, 0.9), pair(1, 3, 0.9)],
    );
    expect(groups.get(2)).toEqual({ leadId: 2, sellers: 3, minPrice: 8500 });
    expect(groups.get(1)).toEqual({ leadId: 2, sellers: 1, minPrice: null });
    expect(groups.get(3)?.leadId).toBe(2);
    expect(groups.get(4)).toEqual({ leadId: 4, sellers: 1, minPrice: 5000 });
  });

  it("does not merge weak matches, chains, same-store items, other ratings or wildly different prices", () => {
    const weak = computeGroups([L(1, "a", 1000, 5), L(2, "b", 1000, 1)], [pair(1, 2, 0.8)]);
    expect(weak.get(2)?.leadId).toBe(2);

    // 1–2 與 2–3 各自很像，但 1 和 3 沒有直接配對：3 不能跟著併進 1 那組
    const chain = computeGroups([L(1, "a", 1000, 9), L(2, "b", 1000, 5), L(3, "c", 1000, 1)], [pair(1, 2, 0.9), pair(2, 3, 0.9)]);
    expect(chain.get(2)?.leadId).toBe(1);
    expect(chain.get(3)?.leadId).toBe(3);

    const sameStore = computeGroups([L(1, "a", 1000, 9), L(2, "b", 1000, 5), L(3, "b", 1000, 1)], [pair(1, 2, 0.95), pair(1, 3, 0.9)]);
    expect(sameStore.get(1)?.sellers).toBe(2);
    expect(sameStore.get(3)?.leadId).toBe(3);

    const rating = computeGroups([L(1, "a", 1000, 9), L(2, "b", 1000, 5, { contentRating: "adult" })], [pair(1, 2, 0.95)]);
    expect(rating.get(2)?.leadId).toBe(2);

    const price = computeGroups([L(1, "a", 9000, 9), L(2, "b", 2000, 5)], [pair(1, 2, 0.95)]);
    expect(price.get(2)?.leadId).toBe(2);

    // 全款未知的一方可以合併，但最低價只看已知的
    const unknown = computeGroups([L(1, "a", null, 9), L(2, "b", 2000, 5)], [pair(1, 2, 0.95)]);
    expect(unknown.get(2)).toEqual({ leadId: 2, sellers: 2, minPrice: 2000 });
  });

  it("prefers a buyable lead, and counts sellers and lowest price over buyable members only", () => {
    const groups = computeGroups(
      [L(1, "a", 900, 99, { available: false }), L(2, "b", 1000, 1), L(3, "c", 1100, 0)],
      [pair(1, 2, 0.95), pair(2, 3, 0.95), pair(1, 3, 0.95)],
    );
    expect(groups.get(2)).toEqual({ leadId: 2, sellers: 2, minPrice: 1000 });
    expect(groups.get(1)?.leadId).toBe(2);
    // 整組都買不到：不能寫「2 家在賣」，當一般商品顯示代表自己的價格
    const gone = computeGroups([L(1, "a", 900, 9, { available: false }), L(2, "b", 800, 1, { available: false })], [pair(1, 2, 0.95)]);
    expect(gone.get(2)).toEqual({ leadId: 2, sellers: 1, minPrice: 800 });
    expect(gone.get(1)?.leadId).toBe(2);
  });

  it("never lets the whole group's price spread exceed 2x, even when each pair is within it", () => {
    const groups = computeGroups(
      [L(1, "a", 1000), L(2, "b", 1900), L(3, "c", 2500)],
      [pair(1, 2, 0.99), pair(2, 3, 0.95), pair(1, 3, 0.9)],
    );
    expect(groups.get(1)?.leadId).toBe(groups.get(2)?.leadId);
    expect(groups.get(3)?.leadId).toBe(3);
  });

  it("featured items lead their group", () => {
    const groups = computeGroups([L(1, "a", 1000, 99), L(2, "b", 1000, 1, { isFeatured: true })], [pair(1, 2, 0.95)]);
    expect(groups.get(1)?.leadId).toBe(2);
  });
});

describe("displayName", () => {
  it("strips store status prefixes and trailing date codes, keeps the real name", () => {
    expect(displayName("【已結單需要請洽客服】動感光波工作室 機器人廣志 蠟筆小新")).toBe("動感光波工作室 機器人廣志 蠟筆小新");
    expect(displayName("〘 不二GK 〙預購 七龍珠 VAST｜超級賽亞人3")).toBe("七龍珠 VAST｜超級賽亞人3");
    expect(displayName("〘 預購 〙 死亡筆記本 JBS 童年債")).toBe("死亡筆記本 JBS 童年債");
    expect(displayName("《預購》Up_龍珠劇場版邪念波｜七龍珠")).toBe("Up_龍珠劇場版邪念波｜七龍珠");
    expect(displayName("【海外現貨】(含運) FIGURAMA石油場 獵人 尼特羅vs梅路艾姆")).toBe("FIGURAMA石油場 獵人 尼特羅vs梅路艾姆");
    expect(displayName("【預購】Zayico 1/4 & 1/6 水柱 富岡義勇 鬼滅之刃 (雙比例) 260820")).toBe("Zayico 1/4 & 1/6 水柱 富岡義勇 鬼滅之刃 (雙比例)");
    expect(displayName("星空《荷葉龍貓》宮崎駿Totoro裝飾畫")).toBe("星空《荷葉龍貓》宮崎駿Totoro裝飾畫");
    expect(displayName("【現貨】")).toBe("【現貨】");
  });
});

describe("listing page: merged cards, unavailable hidden by default, image-reviewed approval", () => {
  const make = (o: Partial<Listing>): Listing => ({
    distributor: "toystation", name: "商品", price: 5000, fullPrice: 5000, depositPrice: null,
    currency: "TWD", stockStatus: "preorder", sourceUrl: `https://e.com/${Math.random()}`,
    imageUrl: "https://e.com/a.jpg", scrapedAt: "2026-12-01T00:00:00.000Z", series: null,
    contentRating: "general", ratingSource: "auto", description: null, isFeatured: false,
    variants: null, reviewStatus: "approved", ...o,
  });
  const base = { contentRating: "general" as const, q: "", distributor: "", stock: "" as const, series: "", sort: "popular" as const, offset: 0, limit: 24 };

  it("shows one card per item with seller count and lowest price; a store filter shows that store's own row", async () => {
    const db = await freshDb();
    await upsertListing(db, make({ distributor: "toystation", name: "【預購】七龍珠 對戰大雕 紅髮vs紫髮 X 下犯上工作室", price: 48420, fullPrice: 48420 }));
    await upsertListing(db, make({ distributor: "onegotoys", name: "【GK預購】下犯上工作室 對戰大雕 紅髮vs紫髮 七龍珠", price: 47900, fullPrice: 47900 }));
    await upsertListing(db, make({ distributor: "kytoyscollection", name: "【已結單需要請洽客服】某工作室 魯夫 海賊王", price: 3000, fullPrice: 3000 }));
    await upsertListing(db, make({ distributor: "gknation", name: "另一工作室 索隆 海賊王", price: 4000, fullPrice: 4000, stockStatus: "sold_out" }));
    const result = await enrichAndMatch(db);
    expect(result.groupedListings).toBe(1);

    const page = await queryListingsPage(db, base);
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ groupSellers: 2, groupMinPrice: 47900 });

    const all = await queryListingsPage(db, { ...base, includeUnavailable: true });
    expect(all.total).toBe(3);
    expect((await queryListingsPage(db, { ...base, stock: "sold_out" })).total).toBe(1);

    const store = await queryListingsPage(db, { ...base, distributor: "onegotoys" });
    expect(store.items.map((i) => i.distributor)).toEqual(["onegotoys"]);

    // 作品件數與預設列表一致：同款只算一次、買不到的不算
    expect((await getListingFacets(db, "general")).series).toEqual([["七龍珠", 1]]);
  });

  it("card and item page agree; regroupListings refreshes them after a price or stock change", async () => {
    const db = await freshDb();
    // 26285 那一組：原本的代表已售完，還有貨的 6,700 那家跟著從列表消失
    await upsertListing(db, make({ distributor: "kytoyscollection", name: "【GK預購】哈基米（ハキミ）工作室-明系列第四彈小愛同學 機甲愛彌斯 鳴潮", price: 6800, fullPrice: 6800, stockStatus: "sold_out" }));
    await upsertListing(db, make({ distributor: "toystation", name: "【預購】機甲愛彌斯 明系列 第四彈小愛同學 X 哈基米（ハキミ）-Studio", price: 6700, fullPrice: 6700, stockStatus: "in_stock" }));
    await upsertListing(db, make({ distributor: "gknation", name: "哈基米（ハキミ）工作室-明系列第四彈小愛同學 機甲愛彌斯", price: 6900, fullPrice: 6900 }));
    await enrichAndMatch(db);

    const check = async (sellers: number, minPrice: number) => {
      const page = await queryListingsPage(db, base);
      expect(page.total).toBe(1);
      const card = page.items[0];
      expect(card).toMatchObject({ groupSellers: sellers, groupMinPrice: minPrice });
      const members = await getGroupMembers(db, card.id);
      expect(members).toHaveLength(3);
      const r = priceComparison(members.map((m) => ({ ...m, available: isAvailable(m.name, m.stockStatus) })));
      expect(r).toMatchObject({ sellers, minPrice });
      // 從組裡任何一件進去，看到的都是同一組
      for (const m of members) {
        expect((await getGroupMembers(db, m.id)).map((x) => x.id).sort()).toEqual(members.map((x) => x.id).sort());
      }
      return card;
    };
    expect((await check(2, 6700)).distributor).toBe("toystation");

    // 補抓後庫存與價格變了：不重算配對，只重算分組
    await db.execute("UPDATE listings SET stock_status = 'sold_out' WHERE distributor = 'toystation'");
    await db.execute("UPDATE listings SET stock_status = 'preorder', full_price = 6500, price = 6500 WHERE distributor = 'kytoyscollection'");
    expect((await regroupListings(db, { apply: false })).changed).toBeGreaterThan(0);
    expect((await queryListingsPage(db, base)).items[0]?.groupMinPrice ?? null).not.toBe(6500);
    expect(await regroupListings(db)).toMatchObject({ groups: 1, members: 3 });
    expect((await check(2, 6500)).distributor).toBe("kytoyscollection");
    expect((await regroupListings(db)).changed).toBe(0);
  });
});
