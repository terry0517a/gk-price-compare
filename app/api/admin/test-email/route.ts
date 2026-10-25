import { NextResponse } from "next/server";
import { buildFeedbackEmail, isEmailConfigured } from "@/lib/email";

export const dynamic = "force-dynamic";

// 寄信診斷：同步執行並回報「真正的」結果（正式流程是 fire-and-forget，
// 錯誤只會進伺服器日誌，我們看不到）。受 /api/admin 的管理密碼保護。
export async function POST() {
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

  const { subject, text } = buildFeedbackEmail(
    "issue",
    "【診斷】這是一封寄信功能測試信。",
    "診斷端點",
  );
  const from = process.env.RESEND_FROM?.trim() || "GK Price Radar <onboarding@resend.dev>";

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: ["gkcollectorwork@gmail.com"],
        subject: `${subject}（診斷）`,
        text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const bodyText = await res.text();
    return NextResponse.json({
      ok: res.ok,
      status: res.status,
      from,
      response: bodyText.slice(0, 500),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) },
      { status: 500 },
    );
  }
}
