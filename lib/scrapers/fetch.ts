// 對店家網站的抓取函式：每日抓取、目錄補抓、輪替重抓共用同一份，重試與禮貌規則才會一致。

// 誠實表明身分，店家看紀錄時知道是誰、可以在 robots.txt 指名封鎖。
// 2026-12-30 九家各測過 robots.txt 與商品頁，全部回 200 且解析正常
export const BOT_NAME = "GKPriceCompareBot";
export const USER_AGENT = `Mozilla/5.0 (compatible; ${BOT_NAME}/1.0; +https://gk-price-compare.vercel.app/about)`;

export interface FetchedPage {
  html: string;
  // 轉址之後實際停在哪一頁：下架的商品常被轉回首頁（狀態碼仍是 200）
  finalUrl: string;
}

export class HttpError extends Error {
  constructor(
    url: string,
    readonly status: number,
    // 店家用 Retry-After 要求等多久；沒寫就是 null
    readonly retryAfterMs: number | null = null,
  ) {
    super(`Failed to fetch ${url}: ${status}`);
    this.name = "HttpError";
  }
}

// 5xx、逾時與連線錯誤重試兩次（間隔 2s、5s）：GK國度的 sitemap 索引偶發 504，
// 一次失敗就放棄會讓那家整天沒資料。429 是「太快了」，要等久一點
const RETRY_DELAYS_MS = [2000, 5000];
const THROTTLED_DELAYS_MS = [10_000, 30_000];
// 店家要求等超過這個時間就不等了：這一輪不再打擾它（見 session.ts）
export const MAX_RETRY_AFTER_MS = 120_000;
// 逾時上限：對方不回應時不能無限等（GK國度曾卡住 10 分鐘以上）。SCC 的 sitemap 約 11MB，給足 60 秒
export const DEFAULT_TIMEOUT_MS = 60_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null;
  if (/^\s*\d+\s*$/.test(value)) return Number(value) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

export interface FetchOptions {
  timeoutMs?: number;
  // 超過這個時間點就不再重試（每家的時間預算用完了）
  deadline?: number;
  sleep?: (ms: number) => Promise<void>;
}

export async function fetchPage(url: string, options: FetchOptions = {}): Promise<FetchedPage> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, deadline = Infinity, sleep = wait } = options;
  for (let attempt = 0; ; attempt++) {
    let error: unknown;
    let delay = RETRY_DELAYS_MS[attempt];
    try {
      const remaining = Math.max(1000, deadline - Date.now());
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(Math.min(timeoutMs, remaining)),
      });
      if (res.ok) return { html: await res.text(), finalUrl: res.url || url };
      error = new HttpError(url, res.status, parseRetryAfter(res.headers.get("retry-after")));
    } catch (err) {
      error = err;
    }
    if (error instanceof HttpError) {
      // 4xx 是「沒有這一頁」或「不給你看」，重試只是多打擾兩次；408／429 例外
      if (error.status < 500 && error.status !== 408 && error.status !== 429) throw error;
      if (error.status === 429) delay = THROTTLED_DELAYS_MS[attempt];
      if (error.retryAfterMs !== null && (error.status === 429 || error.status === 503)) {
        if (error.retryAfterMs > MAX_RETRY_AFTER_MS) throw error;
        delay = Math.max(delay ?? 0, error.retryAfterMs);
      }
    }
    if (attempt >= RETRY_DELAYS_MS.length || Date.now() + delay >= deadline) throw error;
    await sleep(delay);
  }
}
