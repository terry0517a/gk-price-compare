import { NextRequest, NextResponse } from "next/server";
import { getDb, recordItemView } from "@/lib/db/client";

export const dynamic = "force-dynamic";

// 商品頁瀏覽計數。由瀏覽器端在頁面載入後呼叫（爬蟲多半不跑 JS，不會被算進去）；
// 只記「哪件商品、哪一天、幾次」，不記訪客身分
export async function POST(request: NextRequest) {
  let id = NaN;
  try {
    id = Number(((await request.json()) as { id?: unknown }).id);
  } catch {
    // 格式不對就當沒這回事
  }
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }
  try {
    await recordItemView(await getDb(), id);
  } catch (error) {
    // 統計失敗不該讓訪客看到錯誤
    console.warn("記錄瀏覽數失敗", error instanceof Error ? error.message : error);
  }
  return NextResponse.json({ ok: true });
}
