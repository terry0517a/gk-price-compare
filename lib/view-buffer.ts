import { dbLikelyAwake } from "./db-activity";

// 商品瀏覽計數先放在記憶體，再一次寫進資料庫。
// 為什麼不每次瀏覽都直接寫：Neon 免費方案每月只能醒著約 400 小時，而每一次寫入都會把它叫醒至少 5 分鐘。
//
// 寫入時機（takeFlushSlot）：
// - 資料庫剛好醒著：立刻寫，不花額外的時數。平常幾乎都是這種情況——
//   有人看商品頁，商品頁本身才剛查過資料庫
// - 資料庫沒醒著（例如有人直接對這支 API 灌請求）：每小時最多主動叫醒它一次
// 代價：伺服器被平台回收時，還沒寫入的那幾筆會遺失。瀏覽數只用在熱門排序與後台統計，可以接受

export interface ViewHit {
  listingId: number;
  /** 雜湊過的訪客來源（lib/db/limits.ts 的 visitorKey） */
  visitor: string;
  /** 台北時間 YYYY-MM-DD */
  day: string;
}

export const FLUSH_BURST = 1;
export const FLUSH_REFILL_MS = 60 * 60 * 1000;
export const BUFFER_MAX = 2000;

interface BufferState {
  hits: Map<string, ViewHit>;
  tokens: number;
  refilledAt: number;
}

const holder = globalThis as typeof globalThis & { __gkViewBuffer?: BufferState };

function state(now: number): BufferState {
  holder.__gkViewBuffer ??= { hits: new Map(), tokens: FLUSH_BURST, refilledAt: now };
  return holder.__gkViewBuffer;
}

export function resetViewBuffer(now: number = Date.now()): void {
  holder.__gkViewBuffer = { hits: new Map(), tokens: FLUSH_BURST, refilledAt: now };
}

export function bufferedViewCount(): number {
  return holder.__gkViewBuffer?.hits.size ?? 0;
}

/** 放進緩衝。同一位訪客同一天看同一件商品只留一筆；滿了就不收 */
export function queueView(hit: ViewHit, now: number = Date.now()): void {
  const buffer = state(now);
  const key = `${hit.day}|${hit.listingId}|${hit.visitor}`;
  if (buffer.hits.has(key) || buffer.hits.size >= BUFFER_MAX) return;
  buffer.hits.set(key, hit);
}

/** 現在該不該把緩衝寫進資料庫。回傳 true 表示呼叫端應該立刻寫 */
export function takeFlushSlot(now: number = Date.now()): boolean {
  const buffer = state(now);
  if (buffer.hits.size >= BUFFER_MAX) return true;
  if (dbLikelyAwake(now)) return true;
  const refills = Math.floor((now - buffer.refilledAt) / FLUSH_REFILL_MS);
  if (refills > 0) {
    buffer.tokens = Math.min(FLUSH_BURST, buffer.tokens + refills);
    buffer.refilledAt += refills * FLUSH_REFILL_MS;
  }
  if (buffer.tokens <= 0) return false;
  // 額度滿的時候才開始計時補充；否則「滿額→用一次」之後要等的時間會短於一個週期
  if (buffer.tokens === FLUSH_BURST) buffer.refilledAt = now;
  buffer.tokens -= 1;
  return true;
}

/** 取出目前累積的全部（緩衝清空） */
export function drainViews(): ViewHit[] {
  const buffer = holder.__gkViewBuffer;
  if (!buffer || buffer.hits.size === 0) return [];
  const hits = [...buffer.hits.values()];
  buffer.hits = new Map();
  return hits;
}

/** 寫入失敗時放回去，下次再試 */
export function restoreViews(hits: ViewHit[], now: number = Date.now()): void {
  for (const hit of hits) queueView(hit, now);
}
