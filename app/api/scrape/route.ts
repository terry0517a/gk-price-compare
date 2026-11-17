import { NextResponse } from "next/server";
import { runScrape, enrichAndMatch } from "@/lib/scrape-runner";
import { getDb } from "@/lib/db/client";
import { invalidateListingsCache } from "@/lib/cached-listings";

export const dynamic = "force-dynamic";
// 手動觸發用。排程抓取已改在 GitHub Actions 直接跑腳本（見 daily-scrape.yml），
// 這裡放寬到 Vercel 允許的上限，避免抓一半被函式逾時切斷。
export const maxDuration = 300;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const limitParam = url.searchParams.get("limit");
  const limit = limitParam === null ? undefined : Number(limitParam);
  // limit=0 或亂填會被當成「不限筆數」抓全部，一律擋下
  if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
    return NextResponse.json({ error: "limit 必須是正整數" }, { status: 400 });
  }
  const distributor = url.searchParams.get("distributor") ?? undefined;
  const mode = url.searchParams.get("mode");

  // mode=enrich：只重算作品標記與同款配對（分家抓完後的收尾步驟）
  if (mode === "enrich") {
    const db = await getDb();
    const enrichment = await enrichAndMatch(db);
    invalidateListingsCache();
    return NextResponse.json({ enrichment });
  }

  const summary = await runScrape({
    limit,
    distributor,
    // 指定單一代理商時跳過配對，由收尾的 mode=enrich 統一計算
    skipEnrich: Boolean(distributor),
  });
  // 重算分級可能把已上架商品改成成人／性感，首頁快取區塊要立即更新
  invalidateListingsCache();
  return NextResponse.json(summary);
}
