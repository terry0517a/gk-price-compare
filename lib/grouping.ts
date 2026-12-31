// 同款合併：把不同代理商賣的同一件商品歸成一組，列表只顯示每組的代表（lead），
// 卡片上寫「N 家在賣、最低多少」，商品頁列出整組。資料來自同款配對（listing_matches）。
// 卡片與商品頁都用 pricing.ts 的 priceComparison 算數字，兩邊才會一致。
import { priceComparison } from "./pricing";
import { SAME_PRODUCT_SCORE } from "./same-product";

// computeMatches 只輸出同款（0.85 以上）；資料庫裡若還留著舊規則算的低分配對，這裡擋掉
export const GROUP_MIN_SCORE = SAME_PRODUCT_SCORE;
// 整組最貴與最便宜的全款價差超過這個倍數，多半混進了不同比例或配件，不合併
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
  // 以下兩個只有代表有意義：這一組有幾家買得到、買得到的之中最低的全款價
  sellers: number;
  minPrice: number | null;
}

// 代表＝點卡片會連過去的那一件。列表預設隱藏買不到的商品，代表若已售完，整組（含還有貨的那家）都會消失，
// 所以買得到的一定排前面；其中先選站長精選的，再選全款最低的，卡片寫的最低價點進去就是那一家
function leadOrder(a: GroupInput, b: GroupInput): number {
  return (
    Number(b.available) - Number(a.available) ||
    Number(b.isFeatured) - Number(a.isFeatured) ||
    (a.fullPrice ?? Infinity) - (b.fullPrice ?? Infinity) ||
    b.popularity - a.popularity ||
    a.id - b.id
  );
}

export function computeGroups(
  listings: GroupInput[],
  pairs: { listingId: number; matchedListingId: number; score: number }[],
): Map<number, GroupResult> {
  const byId = new Map(listings.map((l) => [l.id, l]));
  const key = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  const scores = new Map<string, { a: number; b: number; score: number }>();
  for (const p of pairs) {
    if (p.score < GROUP_MIN_SCORE || !byId.has(p.listingId) || !byId.has(p.matchedListingId)) continue;
    const [a, b] = p.listingId < p.matchedListingId ? [p.listingId, p.matchedListingId] : [p.matchedListingId, p.listingId];
    scores.set(key(a, b), { a, b, score: p.score });
  }

  // 從最有把握的配對開始，一組一組往上併。同店兩件都像時，買得到的那件優先進組
  const alive = (p: { a: number; b: number }) => Number(byId.get(p.a)!.available) + Number(byId.get(p.b)!.available);
  const ordered = [...scores.values()].sort((x, y) => y.score - x.score || alive(y) - alive(x) || x.a - y.a || x.b - y.b);
  const groupOf = new Map<number, GroupInput[]>();
  const membersOf = (id: number) => groupOf.get(id) ?? [byId.get(id)!];
  for (const { a, b } of ordered) {
    const left = membersOf(a);
    const right = membersOf(b);
    if (left === right || !canMerge(left, right)) continue;
    // 不遞移：甲像乙、乙像丙，不代表甲就是丙。兩邊的每一件都要彼此配對過才併
    if (!left.every((x) => right.every((y) => scores.has(key(x.id, y.id))))) continue;
    const merged = [...left, ...right];
    for (const m of merged) groupOf.set(m.id, merged);
  }

  const result = new Map<number, GroupResult>();
  for (const l of listings) {
    if (result.has(l.id)) continue;
    const members = [...membersOf(l.id)].sort(leadOrder);
    const lead = members[0];
    const summary = priceComparison(members);
    for (const m of members) result.set(m.id, { leadId: lead.id, sellers: 1, minPrice: null });
    // 只剩一家（或都買不到）就當一般商品顯示：價格用代表自己的
    result.set(lead.id, {
      leadId: lead.id,
      sellers: Math.max(1, summary.sellers),
      minPrice: summary.minPrice ?? lead.fullPrice,
    });
  }
  return result;
}

function canMerge(left: GroupInput[], right: GroupInput[]): boolean {
  const all = [...left, ...right];
  if (new Set(all.map((m) => m.distributor)).size !== all.length) return false;
  if (all.some((m) => m.contentRating !== all[0].contentRating)) return false;
  const prices = all.flatMap((m) => (m.fullPrice === null ? [] : [m.fullPrice]));
  if (prices.length < 2) return true;
  const low = Math.min(...prices);
  return low > 0 && Math.max(...prices) / low <= MAX_PRICE_RATIO;
}
