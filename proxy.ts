import { NextRequest, NextResponse } from "next/server";
import { basicAuthMatches } from "./lib/admin-auth";
import { clientIp } from "./lib/http";

// 需要後台密碼的路徑：後台頁面與後台 API。
// /api/scrape 已移除（爬蟲只在 GitHub Actions 跑），路徑保留在這裡是為了讓它繼續回 404 而不是落到站台密碼那一層
export function isAdminPath(pathname: string): boolean {
  return (
    pathname.startsWith("/admin") ||
    pathname.startsWith("/api/admin") ||
    pathname.startsWith("/api/scrape")
  );
}

// 給機器呼叫的端點：各自有自己的驗證（見各 route），不套站台密碼，否則排程永遠進不來
function isMachinePath(pathname: string): boolean {
  return pathname === "/api/revalidate" || pathname.startsWith("/api/cron/");
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * 是不是「別的網站」發出的寫入請求。
 * Basic 驗證的帳密，瀏覽器會替任何網站發出的請求自動附上；不擋的話，站長只要開著後台又逛到惡意網頁，
 * 對方就能用站長的身分下架商品、改分級。公開的寫入端點（回報、瀏覽計數）同樣不該被別的網站代送。
 */
export function isCrossSiteWrite(request: NextRequest): boolean {
  if (SAFE_METHODS.has(request.method)) return false;
  // 新的瀏覽器都會帶 Sec-Fetch-Site，網頁程式改不了它
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) return fetchSite !== "same-origin" && fetchSite !== "none";
  // 舊瀏覽器：寫入請求一定會帶 Origin
  const origin = request.headers.get("origin");
  if (origin) {
    const host = request.headers.get("host") ?? request.nextUrl.host;
    try {
      return new URL(origin).host !== host;
    } catch {
      return true;
    }
  }
  // 兩個都沒有＝不是瀏覽器（curl、排程腳本）。它們不會自動帶帳密，沒有被冒用的問題
  return false;
}

// ── 密碼猜測限流 ──────────────────────────────────────────
// 記在這台伺服器的記憶體裡，不進資料庫（被攻擊時不該反過來把資料庫叫醒）。
// 平台同時開多台時各算各的，所以這只是讓猜密碼變慢；真正的防線是夠長的隨機密碼
export const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_TRACKED_MAX = 5000;
const loginFailures = new Map<string, { count: number; resetAt: number }>();

export function resetLoginThrottle(): void {
  loginFailures.clear();
}

function lockedForSeconds(key: string, now: number): number {
  const entry = loginFailures.get(key);
  if (!entry) return 0;
  if (entry.resetAt <= now) {
    loginFailures.delete(key);
    return 0;
  }
  return entry.count >= LOGIN_MAX_FAILURES ? Math.ceil((entry.resetAt - now) / 1000) : 0;
}

function recordFailure(key: string, now: number): void {
  const entry = loginFailures.get(key);
  if (entry && entry.resetAt > now) {
    entry.count += 1;
    return;
  }
  if (loginFailures.size >= LOGIN_TRACKED_MAX) {
    for (const [k, v] of loginFailures) if (v.resetAt <= now) loginFailures.delete(k);
    // 清完還是滿的（大量來源同時在猜）：丟掉最舊的一筆，不讓記憶體無限長大
    if (loginFailures.size >= LOGIN_TRACKED_MAX) {
      const oldest = loginFailures.keys().next().value;
      if (oldest !== undefined) loginFailures.delete(oldest);
    }
  }
  loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
}

function challenge(realm: string): NextResponse {
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": `Basic realm="${realm}"` },
  });
}

// 驗證帳密；通過回 null，否則回應該送出的錯誤（401 或 429）
function authenticate(
  request: NextRequest,
  realm: string,
  user: string,
  password: string,
): NextResponse | null {
  const now = Date.now();
  const key = `${realm}|${clientIp(request.headers)}`;
  const retryAfter = lockedForSeconds(key, now);
  if (retryAfter > 0) {
    return new NextResponse("Too many attempts", {
      status: 429,
      headers: { "Retry-After": String(retryAfter) },
    });
  }
  const authHeader = request.headers.get("authorization");
  if (basicAuthMatches(authHeader, user, password)) {
    loginFailures.delete(key);
    return null;
  }
  // 沒帶帳密只是瀏覽器還沒跳出輸入框，不算猜錯
  if (authHeader) recordFailure(key, now);
  return challenge(realm);
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isCrossSiteWrite(request)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  // 管理後台（/admin、/api/admin）走獨立的第二層密碼：
  // - 未設定 ADMIN_USER/ADMIN_PASSWORD 時一律回 404（對外不暴露後台存在）
  // - 密碼與站台密碼分開，之後把站台密碼分享給朋友也不會洩漏後台
  if (isAdminPath(pathname)) {
    const adminUser = process.env.ADMIN_USER;
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminUser || !adminPassword) {
      return new NextResponse("Not Found", { status: 404 });
    }
    return authenticate(request, "GK Admin", adminUser, adminPassword) ?? NextResponse.next();
  }

  if (isMachinePath(pathname)) {
    return NextResponse.next();
  }

  const authUser = process.env.AUTH_USER;
  const authPassword = process.env.AUTH_PASSWORD;

  if (!authUser || !authPassword) {
    return NextResponse.next();
  }

  return authenticate(request, "GK Price Compare", authUser, authPassword) ?? NextResponse.next();
}

export const config = {
  matcher: "/((?!_next/static|_next/image|favicon.ico).*)",
};
