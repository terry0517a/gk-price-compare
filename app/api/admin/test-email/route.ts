import { NextRequest, NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import {
  buildFeedbackEmail,
  isEmailConfigured,
  notifyTo,
  pickProvider,
  senderEmail,
} from "@/lib/email";

export const dynamic = "force-dynamic";

const RESEND_API = "https://api.resend.com/emails";

// 寄信診斷：同步寄出並「回查投遞狀態」。
// 正式流程是 fire-and-forget，錯誤只會進伺服器日誌，所以需要這支來看真相。
// GET  /api/admin/test-email?id=<emailId>  → 查某封信的投遞結果
// POST /api/admin/test-email               → 寄一封測試信並回查狀態
export async function GET(request: NextRequest) {
  if (!isAdminRequest(request.headers)) {
    return new NextResponse("Not Found", { status: 404 });
  }
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json({ ok: false, error: "未設定 RESEND_API_KEY" }, { status: 400 });
  }
  const id = request.nextUrl.searchParams.get("id") ?? "";
  // 只接受信件編號的格式：這個值會接在寄信服務的網址後面，不檢查的話可以拿來查別的東西
  if (!/^[0-9a-f-]{8,64}$/i.test(id)) {
    return NextResponse.json({ ok: false, error: "請提供有效的 ?id=" }, { status: 400 });
  }
  const res = await fetch(`${RESEND_API}/${id}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10_000),
  });
  return NextResponse.json({ status: res.status, body: (await res.text()).slice(0, 800) });
}

export async function POST(request: NextRequest) {
  if (!isAdminRequest(request.headers)) {
    return new NextResponse("Not Found", { status: 404 });
  }
  if (!isEmailConfigured()) {
    return NextResponse.json({ ok: false, error: "尚未設定任何寄信管道" }, { status: 400 });
  }

  const provider = pickProvider();
  // 收件人固定是站長信箱：不能讓這支變成「用本站名義寄信給任何人」的工具
  const to = notifyTo();
  const { subject, text } = buildFeedbackEmail(
    "issue",
    "【診斷】這是一封寄信功能測試信。",
    "診斷端點",
  );

  try {
    if (provider === "brevo") {
      const from = senderEmail();
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": process.env.BREVO_API_KEY!.trim(),
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          sender: { name: "GK Price Radar", email: from },
          to: [{ email: to }],
          subject: `${subject}（診斷）`,
          textContent: text,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      return NextResponse.json({
        ok: res.ok,
        provider,
        from,
        to,
        status: res.status,
        response: (await res.text()).slice(0, 500),
      });
    }

    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        { ok: false, provider, error: "僅設定了 Gmail SMTP，這支診斷只支援 Brevo 與 Resend" },
        { status: 400 },
      );
    }
    const from = process.env.RESEND_FROM?.trim() || "GK Price Radar <onboarding@resend.dev>";
    const res = await fetch(RESEND_API, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject: `${subject}（診斷）`, text }),
      signal: AbortSignal.timeout(10_000),
    });
    const bodyText = await res.text();
    return NextResponse.json({
      ok: res.ok,
      provider,
      from,
      to,
      status: res.status,
      response: bodyText.slice(0, 500),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) },
      { status: 500 },
    );
  }
}
