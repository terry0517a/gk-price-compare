import { NextRequest, NextResponse } from "next/server";
import {
  getDb,
  getPendingForReview,
  applyReviewBatch,
  type ReviewAction,
} from "@/lib/db/client";
import { extractStudio, studioKey } from "@/lib/studio";
import { invalidateListingsCache } from "@/lib/cached-listings";

export const dynamic = "force-dynamic";

const ACTIONS = new Set<ReviewAction>([
  "approve",
  "suggestive",
  "adult",
  "hide",
  "feature",
  "unfeature",
]);

export async function POST(request: NextRequest) {
  let body: { id?: unknown; action?: unknown; studio?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "格式錯誤" }, { status: 400 });
  }

  const action = String(body.action ?? "") as ReviewAction;
  if (!ACTIONS.has(action)) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }

  const db = await getDb();

  // 整組處理：同一工作室的待審商品一次套用。
  // 只讀待審列的精簡欄位（不是整張表），更新也併成單一語句。
  if (typeof body.studio === "string" && body.studio.trim()) {
    const key = studioKey(body.studio);
    const ids = (await getPendingForReview(db))
      .filter((l) => {
        const studio = extractStudio(l.name);
        return studio !== null && studioKey(studio) === key;
      })
      .map((l) => l.id);
    const affected = await applyReviewBatch(db, ids, action);
    invalidateListingsCache();
    return NextResponse.json({ ok: true, affected });
  }

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }
  const affected = await applyReviewBatch(db, [id], action);
  invalidateListingsCache();
  return NextResponse.json({ ok: true, affected });
}
