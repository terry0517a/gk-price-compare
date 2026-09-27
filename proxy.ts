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
