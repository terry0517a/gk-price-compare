import { cookies } from "next/headers";
import { AGE_COOKIE, AGE_COOKIE_VALUE } from "./age";

/** 這位訪客聲明過年滿 18 歲了沒。只能在伺服器端的頁面裡呼叫（要讀這次請求的 cookie） */
export async function ageConfirmed(): Promise<boolean> {
  return (await cookies()).get(AGE_COOKIE)?.value === AGE_COOKIE_VALUE;
}
