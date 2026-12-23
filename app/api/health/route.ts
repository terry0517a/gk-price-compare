import { NextResponse } from "next/server";
import { databaseUrl, getDb, isWriteBlocked } from "@/lib/db/client";
import { isEmailConfigured, pickProvider, notifyTo, senderEmail } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function GET() {
  const urlSet = databaseUrl() !== null;
  // 設定診斷（只回報「有沒有設」，不回報值）
  const email = {
    configured: isEmailConfigured(),
    provider: pickProvider(), // brevo > resend > gmail
    // 只回報有沒有設定：拿掉站台密碼後這支是公開的，不能把信箱地址露出去
    fromSet: Boolean(senderEmail()),
    toSet: Boolean(notifyTo()),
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
      databaseUrlSet: urlSet,
      // 資料庫唯讀＝抓取存不進去
      databaseReadOnly: isWriteBlocked(db),
      listingCount: Number(result.rows[0].count),
      pendingReview: Number(pending.rows[0].count),
      email,
      adminAuthSet,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        databaseUrlSet: urlSet,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      },
      { status: 500 },
    );
  }
}
