import { getDb, getAllListings, listBackfillProgress } from "@/lib/db/client";
import { distributorLabel, DISTRIBUTOR_INFO } from "@/lib/distributors";
import Link from "next/link";
import SiteHeader from "../../site-header";
import SiteFooter from "../../site-footer";
import AutoRefresh from "./auto-refresh";
import AdminNav from "../admin-nav";

export const dynamic = "force-dynamic";

export const metadata = { title: "資料回填進度｜GK Price Radar" };

export default async function ProgressPage() {
  const db = await getDb();
  const all = await getAllListings(db);
  const progress = await listBackfillProgress(db);

  const ingestedBy = new Map<string, number>();
  const pendingBy = new Map<string, number>();
  for (const l of all) {
    ingestedBy.set(l.distributor, (ingestedBy.get(l.distributor) ?? 0) + 1);
    if (l.reviewStatus === "pending") {
      pendingBy.set(l.distributor, (pendingBy.get(l.distributor) ?? 0) + 1);
    }
  }

  const rows = Object.keys(DISTRIBUTOR_INFO).map((id) => {
    const siteTotal = progress.find((p) => p.distributor === id)?.siteTotal ?? null;
    const ingested = ingestedBy.get(id) ?? 0;
    const pct = siteTotal && siteTotal > 0 ? Math.min(100, (ingested / siteTotal) * 100) : null;
    return { id, siteTotal, ingested, pct, pending: pendingBy.get(id) ?? 0 };
  });

  // 入庫總數與「首頁看得到的數量」常被誤會，這裡明確拆解
  const totalIngested = all.length;
  const totalSite = rows.reduce((sum, r) => sum + (r.siteTotal ?? 0), 0);
  const totalPending = all.filter((l) => l.reviewStatus === "pending").length;
  const liveOnHome = all.filter(
    (l) => l.reviewStatus === "approved" && l.contentRating === "general",
  ).length;
  const inZones = all.filter(
    (l) => l.reviewStatus === "approved" && l.contentRating !== "general",
  ).length;
  const lastUpdate = progress.length
    ? progress.map((p) => p.updatedAt).sort().at(-1)
    : null;

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 pb-12 sm:px-6">
        <AutoRefresh />
        <header className="pb-6 pt-10">
          <p className="overline-label">
            <Link href="/admin" className="hover:text-sky-300">Admin</Link> / Progress
          </p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">
            全目錄回填進度
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            每晚 01:30（台北）自動抓一批（約 400 件），一家完成換下一家。本頁每 60 秒自動更新。
          </p>
          <AdminNav current="/admin/progress" />
        </header>

        {/* 總覽：入庫 = 首頁可見 + 分級專區 + 待審 */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="stat-card">
            <p className="stat-value text-xl font-semibold text-slate-50">
              {totalIngested.toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-500">已入庫（資料庫總數）</p>
          </div>
          <div className="stat-card">
            <p className="stat-value text-xl font-semibold text-emerald-400">
              {liveOnHome.toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-500">首頁可見（已審核一般）</p>
          </div>
          <div className="stat-card">
            <p className="stat-value text-xl font-semibold text-amber-400">{totalPending}</p>
            <p className="text-[11px] text-slate-500">待人工審核（隱藏中）</p>
          </div>
          <div className="stat-card">
            <p className="stat-value text-xl font-semibold text-slate-300">{inZones}</p>
            <p className="text-[11px] text-slate-500">性感系／18+ 專區</p>
          </div>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          入庫 {totalIngested.toLocaleString()} ＝ 首頁 {liveOnHome.toLocaleString()} ＋ 待審{" "}
          {totalPending} ＋ 專區 {inZones}
          {totalSite > 0 && `　|　四站全站共 ${totalSite.toLocaleString()} 件`}
        </p>

        {/* 各家進度條 */}
        <div className="mt-6 space-y-4">
          {rows.map((r) => (
            <div key={r.id} className="glass rounded-xl p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-medium text-slate-200">{distributorLabel(r.id)}</p>
                <p className="text-xs text-slate-400">
                  {r.ingested.toLocaleString()}
                  {r.siteTotal !== null && (
                    <span className="text-slate-500"> / {r.siteTotal.toLocaleString()} 件</span>
                  )}
                  {r.pct !== null && (
                    <span className="ml-2 font-semibold text-sky-400">{r.pct.toFixed(1)}%</span>
                  )}
                  {r.pending > 0 && (
                    <span className="ml-2 text-amber-400/80">（{r.pending} 件待審）</span>
                  )}
                </p>
              </div>
              <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-slate-400/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-500 to-sky-400 transition-all duration-700"
                  style={{ width: `${r.pct ?? 0}%` }}
                />
              </div>
              {r.siteTotal === null && (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  全站總數將於下次回填批次時統計
                </p>
              )}
            </div>
          ))}
        </div>

        {lastUpdate && (
          <p className="mt-4 text-[11px] text-slate-500">
            全站總數最後統計：{new Date(lastUpdate).toLocaleString("zh-TW")}
          </p>
        )}

        <SiteFooter />
      </main>
    </>
  );
}
