import { NextRequest, NextResponse } from "next/server";
import { getDb, insertFeedback, type FeedbackCategory } from "@/lib/db/client";
import { sendFeedbackNotification, isEmailAddress } from "@/lib/email";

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
  // 合作邀約必須留「可回信的 email」，否則收到也無從聯絡
  if (category === "partnership" && !isEmailAddress(contact)) {
    return NextResponse.json({ error: "合作邀約請留下有效的 Email" }, { status: 400 });
  }
  if (message.length > MAX_MESSAGE || contact.length > MAX_CONTACT) {
    return NextResponse.json({ error: "內容過長" }, { status: 400 });
  }

  const db = await getDb();
  await insertFeedback(db, message, contact || null, category);
  // 寄信「不可」await：Render 免費方案封鎖 SMTP 會讓連線無限卡住，
  // 曾把這支 API 拖到逾時（使用者看到送出失敗，但資料其實已存）。
  // 回報已入庫＝成功，通知是盡力而為。
  void sendFeedbackNotification(category, message, contact || null);
  return NextResponse.json({ ok: true });
}
