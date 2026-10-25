import { NextRequest, NextResponse } from "next/server";
import {
  getDb,
  setReviewStatus,
  setManualRating,
  setFeatured,
} from "@/lib/db/client";

export const dynamic = "force-dynamic";

// 管理操作（整站已在 proxy.ts 的 Basic Auth 之後；網站公開化時需再加管理員驗證層）
const ACTIONS = new Set(["approve", "suggestive", "adult", "hide", "feature", "unfeature"]);

export async function POST(request: NextRequest) {
  let body: { id?: unknown; action?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "格式錯誤" }, { status: 400 });
  }

  const id = Number(body.id);
  const action = String(body.action ?? "");
  if (!Number.isInteger(id) || id <= 0 || !ACTIONS.has(action)) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }

  const db = await getDb();
  switch (action) {
    case "approve":
      await setReviewStatus(db, id, "approved");
      break;
    case "suggestive":
      await setManualRating(db, id, "suggestive"); // 含自動放行
      break;
    case "adult":
      await setManualRating(db, id, "adult"); // 含自動放行
      break;
    case "hide":
      await setReviewStatus(db, id, "pending");
      break;
    case "feature":
      await setFeatured(db, id, true);
      await setReviewStatus(db, id, "approved");
      break;
    case "unfeature":
      await setFeatured(db, id, false);
      break;
  }
  return NextResponse.json({ ok: true });
}
