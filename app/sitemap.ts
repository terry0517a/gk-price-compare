import type { MetadataRoute } from "next";
import { landingSeries, seriesPath } from "@/lib/landing";
import { SITE_URL } from "./site";

export const dynamic = "force-dynamic";

// 只列開放給搜尋引擎的頁面（見 app/robots.ts）
const STATIC_PATHS = ["/", "/decor", "/finder", "/about", "/privacy"];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const series = await landingSeries();
  return [...STATIC_PATHS, ...series.map(seriesPath)].map((path) => ({ url: `${SITE_URL}${path}` }));
}
