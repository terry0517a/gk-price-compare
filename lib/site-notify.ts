import { hasSiteSecret, siteSecret } from "./site-secret";

// 排程更新完資料庫後：
// 1. 通知網站「快取可以丟了」（對應 app/api/revalidate/route.ts）
// 2. 把入口頁（首頁、各分頁、熱門作品頁）逐一開一次，讓新的快取在資料庫還醒著的這時候就建好。
//    不這樣做的話，快取會由當天第一位訪客（或搜尋引擎）來建，每一頁都要把休眠中的資料庫叫醒一次
// 只在排程腳本裡用，網站本身不會呼叫

export const DEFAULT_SITE_URL = "https://gk-price-compare.vercel.app";
const TIMEOUT_MS = 30_000;
// 失效通知送出後等一下再開頁面：讓「快取作廢」先傳到各地的伺服器
const SETTLE_MS = 3000;

export interface NotifyResult {
  /** skipped＝本機測試庫，不通知；ok＝成功；failed＝網站沒收到通知 */
  status: "skipped" | "ok" | "failed";
  detail: string;
}

type Fetcher = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>;

/** 要預先開一次的入口頁 */
export function landingPaths(series: string[]): string[] {
  return [
    "/",
    "/decor",
    "/spicy",
    "/adult",
    "/finder",
    ...series.map((name) => `/?series=${encodeURIComponent(name)}`),
  ];
}

export async function notifySite(
  series: string[],
  options: { fetcher?: Fetcher; settleMs?: number; siteUrl?: string } = {},
): Promise<NotifyResult> {
  // 沒有連線網址＝跑的是本機內嵌資料庫，跟線上網站無關
  if (!hasSiteSecret()) return { status: "skipped", detail: "本機資料庫，不通知網站" };
  const siteUrl = (options.siteUrl ?? process.env.SITE_URL ?? DEFAULT_SITE_URL).replace(/\/+$/, "");
  const fetcher: Fetcher = options.fetcher ?? ((url, init) => fetch(url, init));

  try {
    const res = await fetcher(`${siteUrl}/api/revalidate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${siteSecret("revalidate")}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { status: "failed", detail: `網站回應 HTTP ${res.status}` };
  } catch (error) {
    return { status: "failed", detail: error instanceof Error ? error.message : String(error) };
  }

  await new Promise((resolve) => setTimeout(resolve, options.settleMs ?? SETTLE_MS));
  let warmed = 0;
  let failed = 0;
  for (const path of landingPaths(series)) {
    try {
      const res = await fetcher(`${siteUrl}${path}`, {
        method: "GET",
        headers: { "User-Agent": "gk-price-compare-warm/1.0" },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // 網站還有全站密碼：頁面開不了，也還沒有訪客與搜尋引擎，不需要預先建快取
      if (res.status === 401) {
        return { status: "ok", detail: "已通知網站更新（網站有全站密碼，略過預先建立快取）" };
      }
      if (res.ok) warmed += 1;
      else failed += 1;
    } catch {
      failed += 1;
    }
  }
  return {
    status: "ok",
    detail: `已通知網站更新，並預先建立 ${warmed} 個入口頁的快取${failed ? `（${failed} 個失敗）` : ""}`,
  };
}
