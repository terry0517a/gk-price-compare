// 同款合併：把不同代理商賣的同一件商品歸成一組，列表只顯示每組的代表（lead），
// 卡片上寫「N 家在賣、最低多少」。資料來自同款配對（listing_matches）。
//
// 配對分數 0.5 起跳只是「可能同款」，抽樣檢查後 0.85 以上才幾乎都是同一件
// （0.75–0.85 之間會把同系列的不同角色配在一起），所以合併只採 0.85 以上；
// 不做遞移（A 像 B、B 像 C 不代表 A 是 C），每組每家代理商最多一件。

export const GROUP_MIN_SCORE = 0.85;
// 兩邊全款價差超過這個倍數，多半是不同比例或配件，不合併
const MAX_PRICE_RATIO = 2;

export interface GroupInput {
  id: number;
  distributor: string;
  contentRating: string;
  fullPrice: number | null;
  popularity: number;
  isFeatured: boolean;
  // 還買得到（不是售完／結單）
  available: boolean;
}

export interface GroupResult {
  // 這件商品所屬那一組的代表（代表自己的 leadId 就是自己的 id）
  leadId: number;
  // 以下兩個只有代表有意義：這一組有幾家在賣、全款已知者中的最低價
  sellers: number;
  minPrice: number | null;
}

export function computeGroups(
  listings: GroupInput[],
  pairs: { listingId: number; matchedListingId: number; score: number }[],
): Map<number, GroupResult> {
  const byId = new Map(listings.map((l) => [l.id, l]));
  const neighbours = new Map<number, { id: number; score: number }[]>();
  const link = (a: number, b: number, score: number) => {
    if (!neighbours.has(a)) neighbours.set(a, []);
    neighbours.get(a)!.push({ id: b, score });
  };
  for (const p of pairs) {
    if (p.score < GROUP_MIN_SCORE) continue;
    if (!byId.has(p.listingId) || !byId.has(p.matchedListingId)) continue;
    link(p.listingId, p.matchedListingId, p.score);
    link(p.matchedListingId, p.listingId, p.score);
  }

  // 最值得顯示的先當代表：精選 → 還買得到 → 熱門分數 → 編號。
  // 買得到的排前面很重要：列表預設隱藏買不到的商品，代表若已售完，整組（含還有貨的那家）都會消失
  const order = [...listings].sort(
    (a, b) =>
      Number(b.isFeatured) - Number(a.isFeatured) ||
      Number(b.available) - Number(a.available) ||
      b.popularity - a.popularity ||
      a.id - b.id,
  );
  const result = new Map<number, GroupResult>();
  for (const lead of order) {
    if (result.has(lead.id)) continue;
    const members = [lead];
    const taken = new Set([lead.distributor]);
    const candidates = (neighbours.get(lead.id) ?? []).sort((a, b) => b.score - a.score || a.id - b.id);
    for (const c of candidates) {
      const other = byId.get(c.id)!;
      if (result.has(other.id) || taken.has(other.distributor)) continue;
      if (other.contentRating !== lead.contentRating) continue;
      if (lead.fullPrice !== null && other.fullPrice !== null) {
        const hi = Math.max(lead.fullPrice, other.fullPrice);
        const lo = Math.min(lead.fullPrice, other.fullPrice);
        if (lo <= 0 || hi / lo > MAX_PRICE_RATIO) continue;
      }
      members.push(other);
      taken.add(other.distributor);
    }
    // 「N 家在賣、最低多少」只算還買得到的；整組都買不到時才退回算全部
    const buyable = members.filter((m) => m.available);
    const counted = buyable.length > 0 ? buyable : members;
    const prices = counted.flatMap((m) => (m.fullPrice === null ? [] : [m.fullPrice]));
    const minPrice = prices.length ? Math.min(...prices) : null;
    for (const m of members) {
      result.set(m.id, { leadId: lead.id, sellers: m === lead ? counted.length : 1, minPrice: m === lead ? minPrice : null });
    }
  }
  return result;
}
