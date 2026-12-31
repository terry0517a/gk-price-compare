import { unstable_cache } from "next/cache";
import { getDb } from "./db/client";
import { getLandingSeries } from "./db/jobs";
import { LANDING_SERIES } from "./job-finish";

// robots.txt 與網站地圖共用的「開放給搜尋引擎的作品頁」清單。
// 一週才重算一次、而且不跟著每晚的資料更新失效：這份清單（件數最多的那些作品）幾乎不會變，
// 搜尋引擎卻每天都會來讀 robots.txt，不能每讀一次就把資料庫叫醒
const WEEK_SECONDS = 7 * 24 * 60 * 60;

const cachedLandingSeries = unstable_cache(
  async () => getLandingSeries(await getDb(), LANDING_SERIES),
  ["landing-series"],
  { revalidate: WEEK_SECONDS },
);

/** 讀不到（例如資料庫暫時連不上）就當作沒有：robots.txt 與網站地圖不能因此整個壞掉 */
export async function landingSeries(): Promise<string[]> {
  try {
    return await cachedLandingSeries();
  } catch (error) {
    console.warn("讀不到作品清單", error instanceof Error ? error.message : error);
    return [];
  }
}

export function seriesPath(name: string): string {
  return `/?series=${encodeURIComponent(name)}`;
}
