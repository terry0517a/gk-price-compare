import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { isEmailConfigured } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function GET() {
  const urlSet = Boolean(process.env.TURSO_DATABASE_URL?.trim());
  const tokenSet = Boolean(process.env.TURSO_AUTH_TOKEN?.trim());
  // 設定診斷（只回報「有沒有設」，不回報值）
  const email = {
    configured: isEmailConfigured(),
    resend: Boolean(process.env.RESEND_API_KEY?.trim()), // 線上唯一可用管道
    gmailSmtp: Boolean(process.env.GMAIL_USER?.trim()), // Render 免費方案會被封鎖
  };
  const adminAuthSet = Boolean(
    process.env.ADMIN_USER?.trim() && process.env.ADMIN_PASSWORD?.trim(),
  );

  try {
    const db = await getDb();
    const result = await db.execute("SELECT COUNT(*) AS count FROM listings");
    const pending = await db.execute(
      "SELECT COUNT(*) AS count FROM listings WHERE review_status = 'pending'",
    );
    return NextResponse.json({
      ok: true,
      tursoUrlSet: urlSet,
      tursoTokenSet: tokenSet,
      listingCount: Number(result.rows[0].count),
      pendingReview: Number(pending.rows[0].count),
      email,
      adminAuthSet,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        tursoUrlSet: urlSet,
        tursoTokenSet: tokenSet,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      },
      { status: 500 },
    );
  }
}
