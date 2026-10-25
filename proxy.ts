import { NextRequest, NextResponse } from "next/server";

function isAuthorized(request: NextRequest, user: string, password: string): boolean {
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Basic ")) {
    return false;
  }

  const encoded = authHeader.slice("Basic ".length);
  const decoded = Buffer.from(encoded, "base64").toString("utf-8");
  const separatorIndex = decoded.indexOf(":");
  if (separatorIndex === -1) {
    return false;
  }

  const requestUser = decoded.slice(0, separatorIndex);
  const requestPassword = decoded.slice(separatorIndex + 1);
  return requestUser === user && requestPassword === password;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 管理後台（/admin、/api/admin）走獨立的第二層密碼：
  // - 未設定 ADMIN_USER/ADMIN_PASSWORD 時一律回 404（對外不暴露後台存在）
  // - 密碼與站台密碼分開，之後把站台密碼分享給朋友也不會洩漏後台
  if (pathname.startsWith("/admin") || pathname.startsWith("/api/admin")) {
    const adminUser = process.env.ADMIN_USER;
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminUser || !adminPassword) {
      return new NextResponse("Not Found", { status: 404 });
    }
    if (isAuthorized(request, adminUser, adminPassword)) {
      return NextResponse.next();
    }
    return new NextResponse("Authentication required", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="GK Admin"' },
    });
  }

  const authUser = process.env.AUTH_USER;
  const authPassword = process.env.AUTH_PASSWORD;

  if (!authUser || !authPassword) {
    return NextResponse.next();
  }

  if (isAuthorized(request, authUser, authPassword)) {
    return NextResponse.next();
  }

  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="GK Price Compare"' },
  });
}

export const config = {
  matcher: "/((?!_next/static|_next/image|favicon.ico).*)",
};
