import { createHash, timingSafeEqual } from "node:crypto";

// 帳密比對。proxy.ts（第一道）與後台的頁面、API（第二道）共用同一套：
// 只靠 proxy 一道的話，哪天路徑比對有漏洞（Next.js 過去出過這類問題），後台就整個敞開

// 固定時間比對：先雜湊成等長再比，避免從回應時間推測密碼長度或內容
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** 請求帶的 Basic 帳密是否與設定相符 */
export function basicAuthMatches(authHeader: string | null, user: string, password: string): boolean {
  if (!authHeader?.startsWith("Basic ")) return false;
  const decoded = Buffer.from(authHeader.slice("Basic ".length), "base64").toString("utf-8");
  const separatorIndex = decoded.indexOf(":");
  if (separatorIndex === -1) return false;
  // 兩個都要比完（不短路），回應時間才不會洩漏是帳號錯還是密碼錯
  const userOk = safeEqual(decoded.slice(0, separatorIndex), user);
  const passwordOk = safeEqual(decoded.slice(separatorIndex + 1), password);
  return userOk && passwordOk;
}

/** 這個請求有沒有帶正確的後台帳密。沒設定後台帳密時一律是 false（後台等於不存在） */
export function isAdminRequest(headers: Headers): boolean {
  const user = process.env.ADMIN_USER;
  const password = process.env.ADMIN_PASSWORD;
  if (!user || !password) return false;
  return basicAuthMatches(headers.get("authorization"), user, password);
}
