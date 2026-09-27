import { NextResponse } from "next/server";
import { runScrape } from "@/lib/scrape-runner";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const limitParam = url.searchParams.get("limit");
  const limit = limitParam ? Number(limitParam) : undefined;

  const summary = await runScrape(limit);
  return NextResponse.json(summary);
}
