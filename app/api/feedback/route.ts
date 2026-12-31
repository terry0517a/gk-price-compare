import { after, NextRequest, NextResponse } from "next/server";
import { getDb, taipeiDay, type FeedbackCategory } from "@/lib/db/client";
import { submitFeedback, visitorKey } from "@/lib/db/limits";
import { sendFeedbackNotification, isEmailAddress } from "@/lib/email";
import { cleanText, clientIp, readJsonObject } from "@/lib/http";
import { createThrottle } from "@/lib/memory-throttle";

export const dynamic = "force-dynamic";

const MAX_MESSAGE = 2000;
const MAX_CONTACT = 200;
// 內容上限 2000 字（中文一個字 3 個位元組）加上其他欄位，16 KB 綽綽有餘
const MAX_BODY_BYTES = 16 * 1024;

// 第一道：記憶體裡的粗略限流，灌水的請求在這裡就擋掉，不必動到資料庫
const throttle = createThrottle(10, 10 * 60 * 1000);

export async function POST(request: NextRequest) {
  const parsed = await readJsonObject(request, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const message = typeof body.message === "string" ? cleanText(body.message).trim() : "";
  const contact = typeof body.contact === "string" ? cleanText(body.contact).trim() : "";
  const category: FeedbackCategory =
    body.category === "partnership" ? "partnership" : "issue";

  // 蜜罐欄位：真人看不到也不會填，自動灌水程式會填。假裝成功，不存也不寄
  if (typeof body.website === "string" && body.website.trim() !== "") {
    return NextResponse.json({ ok: true });
  }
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

  const tooMany = NextResponse.json({ error: "目前回報較多，請幾分鐘後再試" }, { status: 429 });
  const now = new Date();
  const ip = clientIp(request.headers);
  if (!throttle.allow(ip, now.getTime())) return tooMany;

  const db = await getDb();
  // 第二道：資料庫裡的精確限流（每位訪客、全站各有上限）與同內容去重
  const result = await submitFeedback(
    db,
    { message, contact: contact || null, category, visitor: visitorKey(ip, taipeiDay(now)) },
    now,
  );
  if (result === "throttled") return tooMany;
  // 同一段內容一天內已收過：當作成功，但不重複存、不重複寄信
  if (result === "duplicate") return NextResponse.json({ ok: true });
  // 回報已入庫＝成功，寄信通知在回應送出後才做，不讓使用者等。
  // 用 after 而不是丟著不管：伺服器在回應送出後可能立刻被平台凍結，丟著不管的寄信常常寄不出去
  after(() => sendFeedbackNotification(category, message, contact || null));
  return NextResponse.json({ ok: true });
}
