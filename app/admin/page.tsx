import Link from "next/link";
import { getDb, getListingCounts, listFeedback } from "@/lib/db/client";
import SiteHeader from "../site-header";
import SiteFooter from "../site-footer";
import AdminNav from "./admin-nav";

export const dynamic = "force-dynamic";

export const metadata = { title: "管理後台｜GK Price Radar" };

export default async function AdminPage() {
  const db = await getDb();
  // 只取分組計數，不載入整張表（4 萬件整表載入會超過執行時限）
  const counts = [...(await getListingCounts(db)).values()];
  const feedback = await listFeedback(db);
  const pending = counts.reduce((sum, c) => sum + c.pending, 0);
  const total = counts.reduce((sum, c) => sum + c.total, 0);

  const cards = [
    {
      href: "/admin/review",
      title: "商品審核",
      desc: "看圖放行新商品、調整分級與精選",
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
          <p className="overline-label">Admin</p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">管理後台</h1>
          <AdminNav current="/admin" />
        </header>

        <div className="grid gap-3 sm:grid-cols-3">
          {cards.map((c) => (
            <Link key={c.href} href={c.href} className="glass glass-hover rounded-xl p-5">
              <p className="font-semibold text-slate-100">{c.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">{c.desc}</p>
              <p className={`mt-3 text-sm font-semibold ${c.hot ? "text-amber-400" : "text-sky-400"}`}>
                {c.stat}
              </p>
            </Link>
          ))}
        </div>

        <SiteFooter />
      </main>
    </>
  );
}
