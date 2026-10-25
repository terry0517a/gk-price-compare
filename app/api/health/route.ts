import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { isEmailConfigured, pickProvider, notifyTo, senderEmail } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function GET() {
  const urlSet = Boolean(process.env.TURSO_DATABASE_URL?.trim());
  const tokenSet = Boolean(process.env.TURSO_AUTH_TOKEN?.trim());
  // 設定診斷（只回報「有沒有設」，不回報值）
  const email = {
    configured: isEmailConfigured(),
    provider: pickProvider(), // brevo > resend > gmail
    from: senderEmail(),
    to: notifyTo(),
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
