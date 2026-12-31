import { unstable_cache } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { safeEqual } from "@/lib/admin-auth";
import { getDb } from "@/lib/db/client";
import { getHealthSnapshot, getSiteState, listJobRuns, setSiteState } from "@/lib/db/jobs";
import { purgeExpiredCounters } from "@/lib/db/limits";
import { sendEmail } from "@/lib/email";
import { NOTIFY_STATE_KEY } from "@/lib/job-finish";
import {
  decideMail,
  evaluateHealth,
  nextWatchdogState,
  parseNotifyState,
  parseWatchdogState,
} from "@/lib/watchdog";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const STATE_KEY = "watchdog";

async function runCheck(): Promise<string> {
  const now = new Date();
  const db = await getDb();
  const [snapshot, jobs, rawState, rawNotify] = await Promise.all([
    getHealthSnapshot(db, now),
    listJobRuns(db),
    getSiteState(db, STATE_KEY),
    getSiteState(db, NOTIFY_STATE_KEY),
  ]);
  const problems = evaluateHealth(snapshot, jobs, now, parseNotifyState(rawNotify));
  const state = parseWatchdogState(rawState);
  const mail = decideMail(problems, snapshot, state, now);
  if (mail) {
    // 寄成功才記下來：寄失敗的話，下次同樣的問題還會再試著寄
    if (await sendEmail(mail.subject, mail.text)) {
      await setSiteState(db, STATE_KEY, JSON.stringify(nextWatchdogState(state, mail, problems, now)), now);
    } else {
      console.error("看門狗：有信要寄但寄不出去", mail.subject);
    }
  }
  if (problems.length > 0) console.warn("看門狗發現問題：", problems.map((p) => p.text).join(" / "));

  // 順便清掉過期的限流與瀏覽去重紀錄（只留兩天）
  await purgeExpiredCounters(db, now).catch(() => {});
  return now.toISOString();
}

// 整個檢查包在快取裡，6 小時內只會真的執行一次（這份快取是所有伺服器共用的）。
// 這支沒有另外設通行碼時誰都打得到；每次檢查都會把資料庫叫醒，
// 沒有這一層的話，有人每幾分鐘打一次就能把資料庫的免費時數耗光
const checkAtMostEvery6Hours = unstable_cache(runCheck, ["watchdog-check"], { revalidate: 6 * 60 * 60 });

// 每天由 Vercel 的排程呼叫一次（vercel.json 的 crons）。
// 刻意不放在 GitHub Actions：要監看的正是「GitHub 那邊的排程有沒有在跑」，監看的人不能跟被監看的人綁在一起。
// 驗證：有設 CRON_SECRET 就必須帶對（Vercel 會自動帶）；沒設也能用——這支不接受任何參數、
// 不回傳任何內部資訊，執行次數有上面的限制，信也有「同樣的問題一天最多一封」的限制
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (secret && !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return new NextResponse("Not Found", { status: 404 });
  }
  await checkAtMostEvery6Hours();
  return NextResponse.json({ ok: true });
}
