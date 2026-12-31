import type { FeedbackCategory } from "./db/client";

// 回報 email 通知。
//
// 重要背景：Render 免費方案自 2025-09 起封鎖所有對外 SMTP 連線（25/465/587），
// 且是「靜默丟包」——SMTP 寄信會永遠卡住。因此線上必須走 HTTPS 的寄信 API
// （RESEND_API_KEY）；SMTP（GMAIL_*）只在本機或付費主機可用，保留作備援。
//
// 兩個鐵則：
//   1. 寄信永遠不可擋住 API 回應（使用者必須立刻看到「已送出」）
//   2. 未設定任何管道時靜默略過——回報已存資料庫，後台看得到
// 收件地址：預設站長信箱，可用 NOTIFY_EMAIL 覆蓋。
// 注意：Resend 免費方案用公用寄件人（onboarding@resend.dev）時，
// 只能寄達「註冊 Resend 帳號的那個信箱」——收不到信時先確認這點。
const SEND_TIMEOUT_MS = 8000;

// 合作邀約必須留 email：站長在信箱直接按「回覆」就能聯絡對方（Reply-To）
export function isEmailAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

export function replyToFor(contact: string | null): string | null {
  if (!contact) return null;
  const trimmed = contact.trim();
  return isEmailAddress(trimmed) ? trimmed : null;
}

export function notifyTo(): string {
  return process.env.NOTIFY_EMAIL?.trim() || "tslw.team@gmail.com";
}

export type EmailProvider = "brevo" | "resend" | "gmail" | "none";

// 優先序：Brevo（可用自己的信箱當寄件人、收件人不限）→ Resend（公用寄件人，
// 免費版只能寄給帳號本人）→ Gmail SMTP（Render 免費方案會被封鎖）
export function pickProvider(): EmailProvider {
  if (process.env.BREVO_API_KEY?.trim()) return "brevo";
  if (process.env.RESEND_API_KEY?.trim()) return "resend";
  if (process.env.GMAIL_USER?.trim() && process.env.GMAIL_APP_PASSWORD?.trim()) return "gmail";
  return "none";
}

export function isEmailConfigured(): boolean {
  return pickProvider() !== "none";
}

// 寄件人：Brevo 需要你在後台驗證過的信箱（免費驗證一個）
export function senderEmail(): string {
  return process.env.SENDER_EMAIL?.trim() || notifyTo();
}

export function buildFeedbackEmail(
  category: FeedbackCategory,
  message: string,
  contact: string | null,
): { subject: string; text: string } {
  const isPartnership = category === "partnership";
  const subject = isPartnership
    ? "🤝【合作邀約】GK Price Radar 收到新合作提案"
    : "🛠【問題回報】GK Price Radar 收到新回報";

  const lines = isPartnership
    ? [
        "有新的合作邀約！",
        "",
        `聯絡方式：${contact ?? "（未留）"}`,
        "（可直接回覆這封信聯絡對方）",
        "",
        "─── 合作內容 ───",
        message,
      ]
    : [
        "有新的問題回報：",
        "",
        message,
        "",
        contact ? `聯絡方式：${contact}` : "（未留聯絡方式）",
      ];
  // 網站網址由環境變數提供（Vercel 自動設定 VERCEL_PROJECT_PRODUCTION_URL；可用 SITE_URL 覆寫）
  const site =
    process.env.SITE_URL?.trim().replace(/\/$/, "") ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "");
  if (site) lines.push("", "—", `後台信箱：${site}/admin/feedback`);

  return { subject, text: lines.join("\n") };
}

// Brevo：HTTPS API，寄件人用你自己驗證過的信箱，收件人不限（最符合需求）
async function sendViaBrevo(
  apiKey: string,
  subject: string,
  text: string,
  replyTo: string | null,
): Promise<void> {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sender: { name: "GK Price Radar", email: senderEmail() },
      to: [{ email: notifyTo() }],
      ...(replyTo ? { replyTo: { email: replyTo } } : {}),
      subject,
      textContent: text,
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Brevo ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

// Resend：HTTPS API，不受 SMTP 封鎖影響（公用寄件人有收件人限制）
async function sendViaResend(
  apiKey: string,
  subject: string,
  text: string,
  replyTo: string | null,
): Promise<void> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM?.trim() || "GK Price Radar <onboarding@resend.dev>",
      to: [notifyTo()],
      ...(replyTo ? { reply_to: replyTo } : {}),
      subject,
      text,
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

// Gmail SMTP：本機與付費主機可用（Render 免費方案會卡住，故加硬性逾時）
async function sendViaGmail(
  user: string,
  pass: string,
  subject: string,
  text: string,
  replyTo: string | null,
): Promise<void> {
  const nodemailer = (await import("nodemailer")).default;
  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user, pass },
    connectionTimeout: SEND_TIMEOUT_MS,
    greetingTimeout: SEND_TIMEOUT_MS,
    socketTimeout: SEND_TIMEOUT_MS,
  });
  await transporter.sendMail({
    from: `"GK Price Radar" <${user}>`,
    to: notifyTo(),
    ...(replyTo ? { replyTo } : {}),
    subject,
    text,
  });
}

/**
 * 寄一封信給站長。成功回 true；沒設定寄信管道、逾時或被拒都回 false（不丟例外）。
 * 無論哪個管道，最多 SEND_TIMEOUT_MS 後放棄，絕不無限等待
 */
export async function sendEmail(
  subject: string,
  text: string,
  replyTo: string | null = null,
): Promise<boolean> {
  const provider = pickProvider();
  if (provider === "none") return false;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("email send timeout")), SEND_TIMEOUT_MS);
  });

  try {
    const send =
      provider === "brevo"
        ? sendViaBrevo(process.env.BREVO_API_KEY!.trim(), subject, text, replyTo)
        : provider === "resend"
          ? sendViaResend(process.env.RESEND_API_KEY!.trim(), subject, text, replyTo)
          : sendViaGmail(
              process.env.GMAIL_USER!.trim(),
              // 應用程式密碼常被貼成含空白
              process.env.GMAIL_APP_PASSWORD!.replace(/\s+/g, ""),
              subject,
              text,
              replyTo,
            );
    await Promise.race([send, timeout]);
    return true;
  } catch (err) {
    console.error("email failed:", err instanceof Error ? err.message : err);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// 回報通知。寄信與否都不影響回報已入庫
export async function sendFeedbackNotification(
  category: FeedbackCategory,
  message: string,
  contact: string | null,
): Promise<void> {
  const { subject, text } = buildFeedbackEmail(category, message, contact);
  // 對方留的是 email 時設為回覆地址，站長按「回覆」就直接聯絡到對方
  await sendEmail(subject, text, replyToFor(contact));
}
