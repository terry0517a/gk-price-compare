import { getDb } from "./db/client";
import { recordItemViews } from "./db/limits";
import { dbAwakeAt, restoreDbAwakeAt } from "./db-activity";
import { drainViews, restoreViews } from "./view-buffer";

/** 把緩衝裡累積的瀏覽寫進資料庫。失敗就放回緩衝，下次再試（統計失敗不該影響訪客） */
export async function flushBufferedViews(): Promise<void> {
  const hits = drainViews();
  if (hits.length === 0) return;
  // 這次寫入不算「資料庫醒著」的依據：否則瀏覽計數寫一次就會讓下一筆也立刻寫，
  // 只要一直有請求進來，資料庫就會被瀏覽計數自己拖著永遠不休眠
  const awakeAt = dbAwakeAt();
  try {
    await recordItemViews(await getDb(), hits);
  } catch (error) {
    restoreViews(hits);
    console.warn("寫入瀏覽數失敗", error instanceof Error ? error.message : error);
  } finally {
    restoreDbAwakeAt(awakeAt);
  }
}
