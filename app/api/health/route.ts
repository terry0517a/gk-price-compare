import { NextResponse } from "next/server";

// 公開的「網站還活著嗎」。刻意不查資料庫、不透露任何內部狀態：
// - 這支沒有密碼保護，誰都打得到；資料庫筆數、錯誤訊息、有沒有設後台密碼，都不該給外人看
// - 有人拿它當監控每幾分鐘打一次的話，查資料庫會讓免費資料庫整天醒著，把額度用完
// 詳細的診斷在 /api/admin/health（要後台密碼）
export const dynamic = "force-static";

export function GET() {
  return NextResponse.json({ ok: true });
}
