import { NextRequest, NextResponse } from "next/server";
import { getDb, getListingsByIds, queryListingsPage } from "@/lib/db/client";
import { MAX_FAVORITES } from "@/lib/favorites";
import { parseContentRating, parseListingsParams } from "@/lib/listings-query";

export const dynamic = "force-dynamic";

// 列表「載入更多」：每次只回一頁。只會查已審核商品（queryListingsPage 寫死 approved）
export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  // 收藏清單：?ids=1,2,3（只回公開商品）
  const idsParam = searchParams.get("ids");
  if (idsParam !== null) {
    const ids = [...new Set(idsParam.split(",").map(Number))]
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, MAX_FAVORITES);
    return NextResponse.json({ items: await getListingsByIds(await getDb(), ids) });
  }
  const contentRating = parseContentRating(searchParams.get("rating"));
  if (!contentRating) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }
  const kind = searchParams.get("kind") === "decor" ? "decor" : undefined;
  const query = parseListingsParams(Object.fromEntries(searchParams), contentRating, kind);
  const db = await getDb();
  // 第一頁由伺服器頁面直接渲染並帶總數；這裡只服務「載入更多」，後續頁不重算總數
  return NextResponse.json(await queryListingsPage(db, query, query.offset === 0));
}
