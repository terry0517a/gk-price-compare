// 重算同款分組與卡片摘要（group_lead_id／group_sellers／group_min_price）。
// 補抓完、價格或庫存有變動時單獨呼叫 regroupListings(db) 即可：用資料庫裡現成的配對，
// 不重算配對（全目錄配對要數十秒、還要讀全部商品名稱）。每晚的 enrichAndMatch 最後一步也是走這裡。
import {
  getGroupingRows,
  getMatchPairs,
  replaceAllMatches,
  retryOnStaleSocket,
  setGroups,
  getListingsForEnrichment,
  type Db,
} from "./db/client";
import { computeGroups, GROUP_MIN_SCORE } from "./grouping";
import { computeMatches } from "./matching";

export interface RegroupResult {
  // 有兩家以上買得到、卡片會寫「N 家在賣」的組數
  groups: number;
  // 被併進同款卡片的商品件數（含代表）
  members: number;
  // 這次有變動（要寫入）的列數
  changed: number;
}

export async function regroupListings(db: Db, options: { apply?: boolean; pairs?: Pair[] } = {}): Promise<RegroupResult> {
  const rows = await retryOnStaleSocket(() => getGroupingRows(db));
  const pairs = options.pairs ?? (await getMatchPairs(db, GROUP_MIN_SCORE));
  const groups = computeGroups(rows, pairs);

  const sizes = new Map<number, number>();
  for (const g of groups.values()) sizes.set(g.leadId, (sizes.get(g.leadId) ?? 0) + 1);
  const changed = rows.flatMap((l) => {
    const g = groups.get(l.id)!;
    return g.leadId === l.groupLeadId && g.sellers === l.groupSellers && g.minPrice === l.groupMinPrice
      ? []
      : [{ id: l.id, ...g }];
  });
  if (options.apply !== false) await retryOnStaleSocket(() => setGroups(db, changed));
  return {
    groups: [...groups.values()].filter((g) => g.sellers > 1).length,
    members: [...sizes.values()].reduce((n, size) => n + (size > 1 ? size : 0), 0),
    changed: changed.length,
  };
}

type Pair = { listingId: number; matchedListingId: number; score: number };

// 連配對一起重算（配對規則改版後跑一次；平常由每晚的 enrichAndMatch 負責）
export async function rematchListings(
  db: Db,
  options: { apply: boolean },
): Promise<RegroupResult & { pairsBefore: number; pairs: number }> {
  const pairsBefore = (await getMatchPairs(db, 0)).length;
  const pairs = computeMatches(await getListingsForEnrichment(db));
  // 配對是數十秒的純運算，算完時閒置連線可能已斷；整表重建可安全重試
  if (options.apply) await retryOnStaleSocket(() => replaceAllMatches(db, pairs));
  return { ...(await regroupListings(db, { apply: options.apply, pairs })), pairsBefore, pairs: pairs.length };
}
