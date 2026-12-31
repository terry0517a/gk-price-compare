import { NextRequest, NextResponse } from "next/server";
import {
  getDb,
  getPendingForReview,
  applyReviewBatch,
  type ReviewAction,
} from "@/lib/db/client";
import { isAdminRequest } from "@/lib/admin-auth";
import { extractStudio, studioKey } from "@/lib/studio";
import { invalidateListingsCache } from "@/lib/cached-listings";
import { cleanText, parseId, readJsonObject } from "@/lib/http";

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
  // proxy.ts 已經驗過一次密碼，這裡再驗一次：萬一哪天路徑比對被繞過，這支仍然打不進來
  if (!isAdminRequest(request.headers)) {
    return new NextResponse("Not Found", { status: 404 });
  }
  const parsed = await readJsonObject(request, 4096);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const action = String(body.action ?? "") as ReviewAction;
  if (!ACTIONS.has(action)) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }

  const db = await getDb();

  // 整組處理：同一工作室的待審商品一次套用。
  // 只讀待審列的精簡欄位（不是整張表），更新也併成單一語句。
  const studioName = typeof body.studio === "string" ? cleanText(body.studio).trim().slice(0, 200) : "";
  if (studioName) {
    const key = studioKey(studioName);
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

  const id = parseId(body.id);
  if (id === null) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }
  const affected = await applyReviewBatch(db, [id], action);
  invalidateListingsCache();
  return NextResponse.json({ ok: true, affected });
}
