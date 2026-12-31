import { after, NextRequest, NextResponse } from "next/server";
import { taipeiDay } from "@/lib/db/client";
import { visitorKey } from "@/lib/db/limits";
import { clientIp, parseId, readJsonObject } from "@/lib/http";
import { createThrottle } from "@/lib/memory-throttle";
import { queueView, takeFlushSlot } from "@/lib/view-buffer";
import { flushBufferedViews } from "@/lib/view-flush";

export const dynamic = "force-dynamic";

// 同一個來源 10 分鐘內最多記 120 次：真人逛不到這個量，超過的直接不理
const throttle = createThrottle(120, 10 * 60 * 1000);

// 商品頁瀏覽計數。由瀏覽器端在頁面載入後呼叫（爬蟲多半不跑 JS，不會被算進去）。
// 只記「哪件商品、哪一天、幾次」；同一個來源同一天看同一件商品只算一次。
// 這裡不直接寫資料庫，先放進緩衝（為什麼：見 lib/view-buffer.ts）
export async function POST(request: NextRequest) {
  const parsed = await readJsonObject(request, 256);
  if (!parsed.ok) return parsed.response;
  const id = parseId(parsed.body.id);
  if (id === null) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }

  const now = Date.now();
  const ip = clientIp(request.headers);
  if (throttle.allow(ip, now)) {
    const day = taipeiDay(new Date(now));
    queueView({ listingId: id, visitor: visitorKey(ip, day), day }, now);
    // 回應先送出去，寫入在背景做
    if (takeFlushSlot(now)) after(flushBufferedViews);
  }
  return NextResponse.json({ ok: true });
}
