import { NextRequest, NextResponse } from "next/server";
import { safeEqual } from "@/lib/admin-auth";
import { invalidateListingsCache } from "@/lib/cached-listings";
import { hasSiteSecret, siteSecret } from "@/lib/site-secret";

export const dynamic = "force-dynamic";

// 排程（GitHub Actions）更新完資料庫後呼叫這支，讓網站的快取立即失效。
// 沒有這支的話，網站要等快取自己過期（一天半）才看得到新資料。
// 通行碼由資料庫帳密衍生（lib/site-secret.ts）：排程與網站都有資料庫連線網址，會算出同一個值，
// 不必另外設定。沒帶對通行碼一律回 404，看起來就像這支不存在
export async function POST(request: NextRequest) {
  const expected = `Bearer ${siteSecret("revalidate")}`;
  if (!hasSiteSecret() || !safeEqual(request.headers.get("authorization") ?? "", expected)) {
    return new NextResponse("Not Found", { status: 404 });
  }
  invalidateListingsCache();
  return NextResponse.json({ ok: true });
}
