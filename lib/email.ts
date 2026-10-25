import nodemailer from "nodemailer";
import type { FeedbackCategory } from "./db/client";

// 回報 email 通知：用站長自己的 Gmail 免費寄給自己。
// 未設定 GMAIL_USER / GMAIL_APP_PASSWORD 時靜默略過（回報仍存資料庫，後台看得到）。
const NOTIFY_TO = "gkcollectorwork@gmail.com";

export async function sendFeedbackNotification(
  category: FeedbackCategory,
  message: string,
  contact: string | null,
): Promise<void> {
  const user = process.env.GMAIL_USER?.trim();
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, ""); // 應用程式密碼常被貼成含空白

  if (!user || !pass) return;

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user, pass },
  });

  const isPartnership = category === "partnership";
  const subject = isPartnership
    ? `🤝【合作邀約】GK Price Radar 收到新合作提案`
    : `🛠【問題回報】GK Price Radar 收到新回報`;

  const lines = isPartnership
    ? [
        "有新的合作邀約！",
        "",
        `聯絡方式：${contact ?? "（未留）"}`,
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
  lines.push("", "—", "後台信箱：https://gk-price-compare.onrender.com/admin/feedback");

  try {
    await transporter.sendMail({
      from: `"GK Price Radar" <${user}>`,
      to: NOTIFY_TO,
      subject,
      text: lines.join("\n"),
    });
  } catch (err) {
    // 寄信失敗不影響回報本身（已存資料庫）
    console.error("feedback email failed:", err instanceof Error ? err.message : err);
  }
}
