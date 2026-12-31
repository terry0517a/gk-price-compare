import { NextResponse } from "next/server";

// 公開 API 共用的輸入檢查。原則：外面送進來的東西一律先檢查再往資料庫送，
// 格式不對就回 4xx，不能讓它變成伺服器錯誤（500）

/** PostgreSQL integer 的上限：超過的數字拿去查詢會直接報錯 */
export const MAX_DB_INT = 2147483647;

/** 商品 id：只接受資料庫整數範圍內的正整數（數字，或純數字字串） */
export function parseId(value: unknown): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^[1-9]\d{0,9}$/.test(value)
        ? Number(value)
        : NaN;
  return Number.isInteger(n) && n > 0 && n <= MAX_DB_INT ? n : null;
}

/** 去掉 NUL 等控制字元（保留換行與 Tab）：PostgreSQL 的文字不接受 NUL，原樣送進去整個查詢會失敗 */
export function cleanText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

/**
 * 訪客的 IP，只用來做限流。Vercel 會用真實來源覆寫這兩個標頭（訪客自己帶的會被蓋掉），
 * 本機沒有這些標頭時回 "unknown"
 */
export function clientIp(headers: Headers): string {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

export type JsonObject = Record<string, unknown>;

function reject(status: number, error: string): { ok: false; response: NextResponse } {
  return { ok: false, response: NextResponse.json({ error }, { status }) };
}

/**
 * 讀取請求內容，必須是 JSON 物件。
 * - Content-Type 一定要是 application/json：別的網站可以不經使用者同意送出 text/plain 或表單格式的請求，
 *   但送不出 application/json（瀏覽器會先詢問本站是否允許，而本站不允許）
 * - 有大小上限，而且邊讀邊算：不能相信請求自己宣稱的長度
 */
export async function readJsonObject(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; body: JsonObject } | { ok: false; response: NextResponse }> {
  const mediaType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") return reject(415, "格式錯誤");

  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return reject(413, "內容過長");

  let text = "";
  if (request.body) {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => {});
        return reject(413, "內容過長");
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return reject(400, "格式錯誤");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return reject(400, "格式錯誤");
  }
  return { ok: true, body: parsed as JsonObject };
}
