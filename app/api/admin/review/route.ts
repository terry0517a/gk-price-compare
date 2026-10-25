import { NextRequest, NextResponse } from "next/server";
import {
  getDb,
  getAllListings,
  setReviewStatus,
  setManualRating,
  setFeatured,
} from "@/lib/db/client";
import { extractStudio, studioKey } from "@/lib/studio";

export const dynamic = "force-dynamic";

// 管理操作（整站已在 proxy.ts 的管理密碼之後）
const ACTIONS = new Set(["approve", "suggestive", "adult", "hide", "feature", "unfeature"]);

async function applyAction(
  db: Awaited<ReturnType<typeof getDb>>,
  id: number,
  action: string,
): Promise<void> {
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
}

export async function POST(request: NextRequest) {
  let body: { id?: unknown; action?: unknown; studio?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "格式錯誤" }, { status: 400 });
  }

  const action = String(body.action ?? "");
  if (!ACTIONS.has(action)) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }

  const db = await getDb();

  // 整組處理：同一工作室的待審商品一次套用（審核量才不會隨商品數線性成長）
  if (typeof body.studio === "string" && body.studio.trim()) {
    const key = studioKey(body.studio);
    const targets = (await getAllListings(db)).filter(
      (l) =>
        l.reviewStatus === "pending" &&
        l.imageUrl !== null &&
        (() => {
          const studio = extractStudio(l.name);
          return studio !== null && studioKey(studio) === key;
        })(),
    );
    for (const target of targets) {
      await applyAction(db, target.id, action);
    }
    return NextResponse.json({ ok: true, affected: targets.length });
  }

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  }
  await applyAction(db, id, action);
  return NextResponse.json({ ok: true, affected: 1 });
}
