import { NextRequest, NextResponse } from "next/server";
import { getDb, getListingsByIds, queryListingsPage } from "@/lib/db/client";
import { clientIp, parseId } from "@/lib/http";
import { AGE_COOKIE, AGE_COOKIE_VALUE, needsAgeConfirmation } from "@/lib/age";
import { splitByAge } from "@/lib/favorites";
import { IDS_PER_REQUEST, parseContentRating, parseListingsParams } from "@/lib/listings-query";
import { createThrottle } from "@/lib/memory-throttle";

export const dynamic = "force-dynamic";

// 同一個來源 5 分鐘 300 次：真人捲到底也用不到，擋的是整站搬走的程式
const throttle = createThrottle(300, 5 * 60 * 1000);

// 讓 CDN 把同樣的查詢留 5 分鐘（之後 10 分鐘內先回舊的、背景再更新）。
// 時間刻意設短：商品被改成 18+ 或下架後，CDN 上的舊結果沒辦法主動清掉，只能等它過期
const SHARED_CACHE = "public, s-maxage=300, stale-while-revalidate=600";
const PRIVATE = { "Cache-Control": "private, no-store" };

// 列表「載入更多」：每次只回一頁。只會查已審核商品（queryListingsPage 寫死 approved）
export async function GET(request: NextRequest) {
  if (!throttle.allow(clientIp(request.headers))) {
    return NextResponse.json({ error: "請求太頻繁，請稍後再試" }, { status: 429 });
  }
  const searchParams = request.nextUrl.searchParams;
  // 聲明過年滿 18 歲了沒（lib/age.ts）。沒聲明過的，性感系與 18+ 的商品這裡一件都不給
  const ageConfirmed = request.cookies.get(AGE_COOKIE)?.value === AGE_COOKIE_VALUE;
  // 收藏清單：?ids=1,2,3（只回公開商品）。每個人的清單都不同，不放共用快取
  const idsParam = searchParams.get("ids");
  if (idsParam !== null) {
    const ids = [...new Set(idsParam.split(",").map(parseId))]
      .filter((n): n is number => n !== null)
      .slice(0, IDS_PER_REQUEST);
    // held＝因為還沒聲明年齡而沒給的件數，收藏頁用來提示
    const { shown, held } = splitByAge(await getListingsByIds(await getDb(), ids), ageConfirmed);
    return NextResponse.json({ items: shown, held }, { headers: PRIVATE });
  }
  const contentRating = parseContentRating(searchParams.get("rating"));
  if (!contentRating) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }
  const restricted = needsAgeConfirmation(contentRating);
  if (restricted && !ageConfirmed) {
    return NextResponse.json({ error: "此區僅限年滿 18 歲者瀏覽，請先完成年齡聲明" }, { status: 403, headers: PRIVATE });
  }
  const kind = searchParams.get("kind") === "decor" ? "decor" : undefined;
  const query = parseListingsParams(Object.fromEntries(searchParams), contentRating, kind);
  // 第一頁由伺服器頁面直接渲染並帶總數；這裡只服務「載入更多」，後續頁不重算總數
  // 要看 cookie 才決定給不給的結果不能放共用快取，否則沒聲明的人會從 CDN 拿到別人的那一份
  return NextResponse.json(await queryListingsPage(await getDb(), query, query.offset === 0), {
    headers: restricted ? PRIVATE : { "Cache-Control": SHARED_CACHE },
  });
}
