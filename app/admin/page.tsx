import Link from "next/link";
import { getDb, getListingCounts, getViewStats, listFeedback } from "@/lib/db/client";
import { displayName } from "@/lib/display-name";
import SiteHeader from "../site-header";
import SiteFooter from "../site-footer";
import AdminNav from "./admin-nav";

export const dynamic = "force-dynamic";

export const metadata = { title: "管理後台｜GK 比價" };

export default async function AdminPage() {
  const db = await getDb();
  // 只取分組計數，不載入整張表（4 萬件整表載入會超過執行時限）
  const counts = [...(await getListingCounts(db)).values()];
  const feedback = await listFeedback(db);
  const views = await getViewStats(db);
  const pending = counts.reduce((sum, c) => sum + c.pending, 0);
  const total = counts.reduce((sum, c) => sum + c.total, 0);

  const cards = [
    {
      href: "/admin/review",
      title: "商品審核",
      desc: "商品由程式自動審核分級；需要時可在這裡手動調整與精選",
      stat: `${pending.toLocaleString()} 件待審`,
      hot: pending > 0,
    },
    {
      href: "/admin/feedback",
      title: "回報信箱",
      desc: "使用者透過回報表單送來的問題與建議",
      stat: `${feedback.length} 則`,
      hot: false,
    },
    {
      href: "/admin/progress",
      title: "回填進度",
      desc: "各代理商全目錄下載的即時進度",
      stat: `${total.toLocaleString()} 件已入庫`,
      hot: false,
    },
  ];

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 pb-12 sm:px-6">
        <header className="pb-6 pt-10">
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">管理後台</h1>
          <AdminNav current="/admin" />
        </header>

        <div className="grid gap-3 sm:grid-cols-3">
          {cards.map((c) => (
            <Link key={c.href} href={c.href} prefetch={false} className="glass glass-hover rounded-xl p-5">
              <p className="font-semibold text-slate-100">{c.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">{c.desc}</p>
              <p className={`mt-3 text-sm font-semibold ${c.hot ? "text-amber-400" : "text-sky-400"}`}>
                {c.stat}
              </p>
            </Link>
          ))}
        </div>

        {/* 訪客統計：商品頁被點開的次數（不含首頁與列表；不記訪客身分） */}
        <section className="glass mt-6 rounded-xl p-5">
          <h2 className="font-semibold text-slate-100">商品瀏覽數</h2>
          <div className="mt-3 grid grid-cols-3 gap-3 text-center">
            {(
              [
                ["今天", views.today],
                ["近 7 天", views.last7],
                ["近 30 天", views.last30],
              ] as const
            ).map(([label, n]) => (
              <div key={label} className="rounded-lg border border-slate-600/40 p-3">
                <p className="text-xl font-bold text-slate-100">{n.toLocaleString()}</p>
                <p className="text-xs text-slate-500">{label}</p>
              </div>
            ))}
          </div>
          {views.top.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">還沒有瀏覽紀錄。</p>
          ) : (
            <>
              <h3 className="mt-5 text-sm font-semibold text-slate-300">近 7 天最多人看</h3>
              <ol className="mt-2 space-y-1 text-sm">
                {views.top.map((t) => (
                  <li key={t.id} className="flex justify-between gap-3">
                    <Link href={`/item/${t.id}`} prefetch={false} className="truncate text-sky-400 hover:text-sky-300">
                      {displayName(t.name)}
                    </Link>
                    <span className="shrink-0 text-slate-400">{t.views} 次</span>
                  </li>
                ))}
              </ol>
              <h3 className="mt-5 text-sm font-semibold text-slate-300">每日</h3>
              <ul className="mt-2 space-y-0.5 text-xs text-slate-400">
                {views.daily.map((d) => (
                  <li key={d.day} className="flex justify-between">
                    <span>{d.day}</span>
                    <span>{d.views.toLocaleString()} 次</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <SiteFooter />
      </main>
    </>
  );
}
