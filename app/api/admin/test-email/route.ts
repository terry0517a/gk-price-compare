import { NextRequest, NextResponse } from "next/server";
import { buildFeedbackEmail, isEmailConfigured } from "@/lib/email";

export const dynamic = "force-dynamic";

const RESEND_API = "https://api.resend.com/emails";

// 寄信診斷：同步寄出並「回查投遞狀態」。
// 正式流程是 fire-and-forget，錯誤只會進伺服器日誌，所以需要這支來看真相。
// GET  /api/admin/test-email?id=<emailId>  → 查某封信的投遞結果
// POST /api/admin/test-email               → 寄一封測試信並回查狀態
export async function GET(request: NextRequest) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json({ ok: false, error: "未設定 RESEND_API_KEY" }, { status: 400 });
  }
  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ ok: false, error: "請提供 ?id=" }, { status: 400 });
  }
  const res = await fetch(`${RESEND_API}/${id}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10_000),
  });
  return NextResponse.json({ status: res.status, body: (await res.text()).slice(0, 800) });
}

export async function POST(request: NextRequest) {
  if (!isEmailConfigured()) {
    return NextResponse.json({ ok: false, error: "尚未設定任何寄信管道" }, { status: 400 });
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { ok: false, error: "僅設定了 Gmail SMTP；Render 免費方案封鎖 SMTP，線上無法寄送" },
      { status: 400 },
    );
  }

  // 可用 ?to= 指定收件者（驗證「只能寄給自己」的限制時很有用）
  const to = request.nextUrl.searchParams.get("to") || "gkcollectorwork@gmail.com";
  const { subject, text } = buildFeedbackEmail(
    "issue",
    "【診斷】這是一封寄信功能測試信。",
    "診斷端點",
  );
  const from = process.env.RESEND_FROM?.trim() || "GK Price Radar <onboarding@resend.dev>";

  try {
    const res = await fetch(RESEND_API, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject: `${subject}（診斷）`, text }),
      signal: AbortSignal.timeout(10_000),
    });
    const bodyText = await res.text();
    if (!res.ok) {
      return NextResponse.json({ ok: false, status: res.status, from, to, response: bodyText.slice(0, 500) });
    }

    // 寄出後回查投遞狀態（Resend 要幾秒才會更新 last_event）
    const id = (JSON.parse(bodyText) as { id?: string }).id;
    await new Promise((r) => setTimeout(r, 4000));
    let delivery = "(查詢失敗)";
    if (id) {
      const check = await fetch(`${RESEND_API}/${id}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10_000),
      });
      delivery = (await check.text()).slice(0, 600);
    }
    return NextResponse.json({ ok: true, id, from, to, delivery });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) },
      { status: 500 },
    );
  }
}
