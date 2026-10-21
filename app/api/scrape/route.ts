import { NextResponse } from "next/server";
import { runScrape, enrichAndMatch } from "@/lib/scrape-runner";
import { getDb } from "@/lib/db/client";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const limitParam = url.searchParams.get("limit");
  const limit = limitParam ? Number(limitParam) : undefined;
  const distributor = url.searchParams.get("distributor") ?? undefined;
  const mode = url.searchParams.get("mode");

  // mode=enrich：只重算作品標記與同款配對（分家抓完後的收尾步驟）
  if (mode === "enrich") {
    const db = await getDb();
    const enrichment = await enrichAndMatch(db);
    return NextResponse.json({ enrichment });
  }

  const summary = await runScrape({
    limit,
    distributor,
    // 指定單一代理商時跳過配對，由收尾的 mode=enrich 統一計算
    skipEnrich: Boolean(distributor),
  });
  return NextResponse.json(summary);
}
