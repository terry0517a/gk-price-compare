// 既有資料的一次性整理（scripts/dedupe-listings.ts、scripts/fix-stock-status.ts）。
// 兩個都可以重複執行：做過的不會再動，之後又出現的才處理。不刪除任何列。
import type { ContentRating } from "./matching";
import type { ReviewStatus, StockStatus } from "./db/client";
import type { Db, Queryable, SqlValue } from "./db/driver";
import { stricterRating } from "./image-review";
import { settleStockStatus, UNAVAILABLE_PATTERN } from "./popularity";
import { normalizeSourceUrl } from "./source-url";

interface UrlRow {
  id: number;
  distributor: string;
  sourceUrl: string;
}

export interface DedupePlan {
  // ids 由小到大，第一個保留
  groups: { distributor: string; url: string; ids: number[] }[];
  // 沒有重複、但網址不是統一寫法的
  renames: { id: number; distributor: string; url: string }[];
}

export function planDedupe(rows: UrlRow[]): DedupePlan {
  const byUrl = new Map<string, UrlRow[]>();
  for (const row of rows) {
    const key = `${row.distributor}\n${normalizeSourceUrl(row.sourceUrl)}`;
    const group = byUrl.get(key);
    if (group) group.push(row);
    else byUrl.set(key, [row]);
  }
  const plan: DedupePlan = { groups: [], renames: [] };
  for (const [key, group] of byUrl) {
    const [distributor, url] = key.split("\n");
    if (group.length > 1) {
      plan.groups.push({ distributor, url, ids: group.map((r) => r.id).sort((a, b) => a - b) });
    } else if (group[0].sourceUrl !== url) {
      plan.renames.push({ id: group[0].id, distributor, url });
    }
  }
  return plan;
}

export async function readDedupePlan(db: Db): Promise<DedupePlan> {
  const { rows } = await db.execute(
    "SELECT id, distributor, source_url FROM listings WHERE duplicate_of IS NULL ORDER BY id",
  );
  return planDedupe(
    rows.map((r) => ({ id: Number(r.id), distributor: String(r.distributor), sourceUrl: String(r.source_url) })),
  );
}

// 店家頁面上的內容：整組一起取自最近抓的那一列，不能一半新一半舊
const PAGE_COLUMNS = [
  "name", "price", "currency", "stock_status", "image_url", "scraped_at", "series", "description",
  "variants_json", "full_price", "deposit_price", "price_parsed_at", "fail_count", "last_checked_at",
];
// 看圖結果跟著圖片走：看的是哪張圖就屬於哪張圖
const IMAGE_REVIEW_COLUMNS = ["image_rating", "image_reviewed_at", "image_review_url", "image_scores"];

type Row = Record<string, SqlValue>;

// 保留列合併後應有的欄位值。rows 由 id 小到大，第一個是保留列
export function mergeDuplicates(rows: Row[]): Row {
  const [keeper, ...others] = rows;
  // 時間相同時取保留列（ISO 字串可以直接比大小）
  const fresh = others.reduce((best, r) => (String(r.scraped_at) > String(best.scraped_at) ? r : best), keeper);
  const merged: Row = {};
  for (const column of PAGE_COLUMNS) merged[column] = fresh[column];
  merged.image_url = fresh.image_url ?? keeper.image_url;

  // 看圖結果：優先用「看的就是現在這張圖」的那一列
  const reviewed = rows.find((r) => r.image_reviewed_at !== null && r.image_review_url === merged.image_url) ?? keeper;
  for (const column of IMAGE_REVIEW_COLUMNS) merged[column] = reviewed[column];

  // 人工分級過的優先（保留列先），否則取較嚴格的分級
  const manual = rows.find((r) => r.rating_source === "manual");
  merged.rating_source = manual ? "manual" : "auto";
  merged.content_rating = manual
    ? manual.content_rating
    : rows.map((r) => r.content_rating as ContentRating).reduce((a, b) => stricterRating(a, b));

  // 上架狀態：人工決定的照人工；保留列原本因為沒有真實價格而隱藏、新的那列已有價格時，跟著新的
  let review = keeper.review_status as ReviewStatus;
  if (manual) review = manual.review_status as ReviewStatus;
  else if (review === "hidden" || fresh.review_status === "hidden") review = fresh.review_status as ReviewStatus;
  // 任一列已經看過圖放行：同一個商品頁，合併後照樣公開（分級已取較嚴格的）
  if (!manual && review === "pending" && rows.some((r) => r.review_status === "approved")) review = "approved";
  // 不收錄的（兒童外觀的成人向商品）合併後照樣隱藏；站長人工放行過的除外
  if (!manual && merged.image_rating === "blocked") review = "hidden";
  merged.review_status = review;
  // 還在待審的要能重新排進看圖佇列，帶著「看過了」的記號會永遠卡在待審
  if (!manual && review === "pending") merged.image_reviewed_at = null;

  merged.is_featured = Math.max(...rows.map((r) => Number(r.is_featured)));
  merged.first_seen_at =
    rows.map((r) => r.first_seen_at).filter((v) => v !== null).sort()[0] ?? null;
  return merged;
}

const READ_COLUMNS = [
  "id", ...PAGE_COLUMNS, ...IMAGE_REVIEW_COLUMNS,
  "rating_source", "content_rating", "review_status", "is_featured", "first_seen_at",
];

// 一批一次交易、每一步一句 SQL：逐組處理要七千多次往返，連雲端資料庫會跑十幾分鐘
async function mergeGroups(tx: Queryable, groups: DedupePlan["groups"]): Promise<void> {
  const ids = groups.flatMap((g) => g.ids);
  const marks = ids.map(() => "?").join(", ");
  const { rows } = await tx.execute({
    sql: `SELECT ${READ_COLUMNS.join(", ")} FROM listings WHERE id IN (${marks}) FOR UPDATE`,
    args: ids,
  });
  const byId = new Map(rows.map((r) => [Number(r.id), r as Row]));
  // 先讓重複列把網址讓出來（UNIQUE (distributor, source_url)）。
  // # 後面的部分統一寫法時會去掉，所以比對「是否已入庫」時仍會認得這個商品
  const duplicates = groups.flatMap((g) => g.ids.slice(1).map((id) => ({ id, keeper: g.ids[0], url: g.url })));
  await tx.execute({
    sql: `UPDATE listings AS l SET review_status = 'hidden', duplicate_of = v.keeper, is_featured = 0,
            source_url = v.url || '#duplicate-' || l.id
          FROM (VALUES ${duplicates.map(() => "(?::int, ?::int, ?::text)").join(", ")}) AS v(id, keeper, url)
          WHERE l.id = v.id`,
    args: duplicates.flatMap((d) => [d.id, d.keeper, d.url]),
  });
  const keepers = groups.map((g) => ({
    ...mergeDuplicates(g.ids.map((id) => byId.get(id)!)),
    id: g.ids[0],
    source_url: g.url,
  }));
  const columns = Object.keys(keepers[0]).filter((c) => c !== "id");
  await tx.execute({
    sql: `UPDATE listings AS l SET ${columns.map((c) => `${c} = v.${c}`).join(", ")}
          FROM json_populate_recordset(NULL::listings, ?::text::json) AS v WHERE l.id = v.id`,
    args: [JSON.stringify(keepers)],
  });
  // 這些列、以及以它們當代表的同款分組先拆開，否則整組會跟著從列表消失；下次整理會重新分組
  await tx.execute({
    sql: `UPDATE listings SET group_lead_id = NULL, group_sellers = 1, group_min_price = NULL
          WHERE id IN (${marks}) OR group_lead_id IN (${marks})`,
    args: [...ids, ...ids],
  });
}

const GROUPS_PER_TRANSACTION = 200;
const RENAME_CHUNK = 500;

export async function applyDedupe(db: Db, plan: DedupePlan, onProgress?: (done: number) => void): Promise<void> {
  // 分批交易：中途斷掉時已完成的留著，重跑會從剩下的接著做
  for (let i = 0; i < plan.groups.length; i += GROUPS_PER_TRANSACTION) {
    const chunk = plan.groups.slice(i, i + GROUPS_PER_TRANSACTION);
    await db.transaction((tx) => mergeGroups(tx, chunk));
    onProgress?.(i + chunk.length);
  }
  for (let i = 0; i < plan.renames.length; i += RENAME_CHUNK) {
    const chunk = plan.renames.slice(i, i + RENAME_CHUNK);
    await db.execute({
      sql: `UPDATE listings AS l SET source_url = v.url
            FROM (VALUES ${chunk.map(() => "(?::int, ?::text)").join(", ")}) AS v(id, url)
            WHERE l.id = v.id`,
      args: chunk.flatMap((r) => [r.id, r.url]),
    });
  }
}

export interface StockFix {
  id: number;
  distributor: string;
  name: string;
  from: StockStatus;
  to: StockStatus;
}

// 品名寫明買不到（或寫預購）、狀態卻不是的既有商品
export async function readStockFixes(db: Db): Promise<StockFix[]> {
  const { rows } = await db.execute(
    `SELECT id, distributor, name, stock_status FROM listings
     WHERE duplicate_of IS NULL AND stock_status <> 'sold_out'
       AND (name ~ '${UNAVAILABLE_PATTERN}' OR (stock_status = 'in_stock' AND name LIKE '%預購%'))
     ORDER BY id`,
  );
  return rows.flatMap((r) => {
    const from = String(r.stock_status) as StockStatus;
    const to = settleStockStatus(String(r.name), from);
    return to === from ? [] : [{ id: Number(r.id), distributor: String(r.distributor), name: String(r.name), from, to }];
  });
}

export async function applyStockFixes(db: Db, fixes: StockFix[]): Promise<void> {
  const CHUNK = 1000;
  for (let i = 0; i < fixes.length; i += CHUNK) {
    const chunk = fixes.slice(i, i + CHUNK);
    await db.execute({
      sql: `UPDATE listings AS l SET stock_status = v.stock
            FROM (VALUES ${chunk.map(() => "(?::int, ?::text)").join(", ")}) AS v(id, stock) WHERE l.id = v.id`,
      args: chunk.flatMap((f) => [f.id, f.to]),
    });
  }
}
