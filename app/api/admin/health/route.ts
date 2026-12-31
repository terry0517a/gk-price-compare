import { NextRequest, NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { databaseUrl, getDb, isWriteBlocked } from "@/lib/db/client";
import { isEmailConfigured, pickProvider, notifyTo, senderEmail } from "@/lib/email";

export const dynamic = "force-dynamic";

// 站長用的診斷：資料庫連不連得上、能不能寫、寄信有沒有設定
export async function GET(request: NextRequest) {
  if (!isAdminRequest(request.headers)) {
    return new NextResponse("Not Found", { status: 404 });
  }
  const urlSet = databaseUrl() !== null;
  // 只回報「有沒有設」，不回報值
  const email = {
    configured: isEmailConfigured(),
    provider: pickProvider(), // brevo > resend > gmail
    fromSet: Boolean(senderEmail()),
    toSet: Boolean(notifyTo()),
  };

  try {
    const db = await getDb();
    const [total, pending, size] = await db.batch([
      "SELECT COUNT(*) AS count FROM listings",
      "SELECT COUNT(*) AS count FROM listings WHERE review_status = 'pending'",
      "SELECT pg_database_size(current_database()) AS bytes",
    ]);
    return NextResponse.json({
      ok: true,
      databaseUrlSet: urlSet,
      // 資料庫唯讀＝抓取存不進去
      databaseReadOnly: isWriteBlocked(db),
      databaseMb: Math.round(Number(size.rows[0].bytes) / 1024 / 1024),
      listingCount: Number(total.rows[0].count),
      pendingReview: Number(pending.rows[0].count),
      email,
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
