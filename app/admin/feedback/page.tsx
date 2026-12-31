import Link from "next/link";
import { getDb, listFeedback } from "@/lib/db/client";
import SiteHeader from "../../site-header";
import SiteFooter from "../../site-footer";
import AdminNav from "../admin-nav";

export const dynamic = "force-dynamic";

export const metadata = { title: "回報信箱｜管理後台" };

export default async function AdminFeedbackPage() {
  const db = await getDb();
  const entries = await listFeedback(db);

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 pb-12 sm:px-6">
        <header className="pb-6 pt-10">
          <p className="overline-label">
            <Link href="/admin" prefetch={false} className="hover:text-sky-300">Admin</Link> / Feedback
          </p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">回報信箱</h1>
          <p className="mt-2 text-sm text-slate-400">共 {entries.length} 則（新到舊）。</p>
          <AdminNav current="/admin/feedback" />
        </header>

        {entries.length === 0 ? (
          <div className="glass rounded-xl p-10 text-center text-slate-400">
            <p className="text-sm">目前沒有回報。</p>
          </div>
        ) : (
          <>
            {/* 合作邀約：醒目格式（綠框、聯絡方式置頂） */}
            {entries.some((e) => e.category === "partnership") && (
              <section className="mb-6">
                <h2 className="mb-2 text-sm font-semibold text-emerald-400">
                  🤝 合作邀約（{entries.filter((e) => e.category === "partnership").length}）
                </h2>
                <ul className="space-y-3">
                  {entries
                    .filter((e) => e.category === "partnership")
                    .map((entry) => (
                      <li
                        key={entry.id}
                        className="rounded-xl border border-emerald-400/40 bg-emerald-400/5 p-4"
                      >
                        <p className="text-sm font-semibold text-emerald-300">
                          聯絡方式：{entry.contact ?? "（未留）"}
                        </p>
                        <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-200">
                          {entry.message}
                        </p>
                        <p className="mt-2 text-[11px] text-slate-500">
                          {new Date(entry.createdAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}
                        </p>
                      </li>
                    ))}
                </ul>
              </section>
            )}

            {/* 問題回報：一般格式 */}
            <h2 className="mb-2 text-sm font-semibold text-slate-300">
              🛠 問題回報（{entries.filter((e) => e.category === "issue").length}）
            </h2>
            <ul className="space-y-3">
              {entries
                .filter((e) => e.category === "issue")
                .map((entry) => (
                  <li key={entry.id} className="glass rounded-xl p-4">
                    <p className="whitespace-pre-line text-sm leading-relaxed text-slate-200">
                      {entry.message}
                    </p>
                    <p className="mt-2 text-[11px] text-slate-500">
                      {new Date(entry.createdAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}
                      {entry.contact && (
                        <span className="ml-2 text-sky-400">聯絡方式：{entry.contact}</span>
                      )}
                    </p>
                  </li>
                ))}
            </ul>
          </>
        )}

        <SiteFooter />
      </main>
    </>
  );
}
