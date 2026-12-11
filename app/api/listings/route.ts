import { NextRequest, NextResponse } from "next/server";
import { getDb, queryListingsPage } from "@/lib/db/client";
import { parseContentRating, parseListingsParams } from "@/lib/listings-query";

export const dynamic = "force-dynamic";

// 列表「載入更多」：每次只回一頁。只會查已審核商品（queryListingsPage 寫死 approved）
export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const contentRating = parseContentRating(searchParams.get("rating"));
  if (!contentRating) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }
  const query = parseListingsParams(Object.fromEntries(searchParams), contentRating);
  const db = await getDb();
  // 第一頁由伺服器頁面直接渲染並帶總數；這裡只服務「載入更多」，後續頁不重算總數
  return NextResponse.json(await queryListingsPage(db, query, query.offset === 0));
}
