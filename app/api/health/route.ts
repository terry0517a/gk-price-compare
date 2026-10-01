import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";

export const dynamic = "force-dynamic";

export async function GET() {
  const urlSet = Boolean(process.env.TURSO_DATABASE_URL?.trim());
  const tokenSet = Boolean(process.env.TURSO_AUTH_TOKEN?.trim());

  try {
    const db = await getDb();
    const result = await db.execute("SELECT COUNT(*) AS count FROM listings");
    return NextResponse.json({
      ok: true,
      tursoUrlSet: urlSet,
      tursoTokenSet: tokenSet,
      listingCount: Number(result.rows[0].count),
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
