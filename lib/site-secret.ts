import { createHmac } from "node:crypto";
import { databaseUrl } from "./db/client";

// 全站共用的機密，用來做「訪客來源的雜湊」與「排程通知網站的通行碼」。
// 不另外設環境變數：直接從資料庫帳密衍生。網站（Vercel）與排程（GitHub Actions）本來就都有資料庫連線網址，
// 兩邊會算出同一個值，站長不必多設定任何東西。雜湊是單向的，從結果推不回資料庫密碼。
const LOCAL_ONLY = "local-dev-only";

function baseFromUrl(url: string): string {
  try {
    // 只取帳號、密碼、資料庫名稱：同一個資料庫的「直連」與「連線池」網址主機名稱不同，但這三項相同
    const parsed = new URL(url);
    return `${parsed.username}:${parsed.password}:${parsed.pathname}`;
  } catch {
    return url;
  }
}

function baseSecret(): string {
  const explicit = process.env.SITE_SECRET?.trim();
  if (explicit) return explicit;
  const url = databaseUrl();
  if (!url) return LOCAL_ONLY;
  return baseFromUrl(url);
}

const derive = (base: string, purpose: string) => createHmac("sha256", base).update(`gk:${purpose}`).digest("hex");

/** 依用途衍生的機密（不同用途互不相通） */
export function siteSecret(purpose: string): string {
  return derive(baseSecret(), purpose);
}

/**
 * 用「指定的」資料庫連線網址算出機密。還原備份時用：備份是用當時那個資料庫的帳密加密的，
 * 要倒進去的新資料庫帳密不同，所以解密用的網址要另外給
 */
export function siteSecretFor(url: string, purpose: string): string {
  return derive(baseFromUrl(url.replace(/\s+/g, "")), purpose);
}

/**
 * 有沒有「真的」機密可用。本機沒接資料庫時用的是寫死在程式裡的固定值（公開儲存庫，誰都看得到），
 * 只能拿來做本機的雜湊，不能拿來當通行碼
 */
export function hasSiteSecret(): boolean {
  return baseSecret() !== LOCAL_ONLY;
}
