import { NextRequest, NextResponse } from "next/server";
import { getDb, insertFeedback, type FeedbackCategory } from "@/lib/db/client";
import { sendFeedbackNotification } from "@/lib/email";

export const dynamic = "force-dynamic";

const MAX_MESSAGE = 2000;
const MAX_CONTACT = 200;

export async function POST(request: NextRequest) {
  let body: { message?: unknown; contact?: unknown; category?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "格式錯誤" }, { status: 400 });
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  const contact = typeof body.contact === "string" ? body.contact.trim() : "";
  const category: FeedbackCategory =
    body.category === "partnership" ? "partnership" : "issue";

  if (!message) {
    return NextResponse.json({ error: "請填寫內容" }, { status: 400 });
  }
  if (category === "partnership" && !contact) {
    return NextResponse.json({ error: "合作邀約請留下聯絡方式" }, { status: 400 });
  }
  if (message.length > MAX_MESSAGE || contact.length > MAX_CONTACT) {
    return NextResponse.json({ error: "內容過長" }, { status: 400 });
  }

  const db = await getDb();
  await insertFeedback(db, message, contact || null, category);
  // email 通知（未設定 Gmail 時自動略過；失敗不影響回報）
  await sendFeedbackNotification(category, message, contact || null);
  return NextResponse.json({ ok: true });
}
