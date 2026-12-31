import SiteHeader from "../site-header";
import SiteFooter from "../site-footer";
import { CONTACT_EMAIL, pageTitle } from "../site";

export const metadata = { title: pageTitle("隱私權政策") };

const SECTIONS: { title: string; body: string }[] = [
  {
    title: "回報表單",
    body: "你填的內容與（選填的）聯絡方式會存進資料庫並寄到站長信箱，只用來回覆你與改善網站。",
  },
  {
    title: "瀏覽統計",
    body: "只記「哪件商品在哪一天被看了幾次」，不記是誰看的。",
  },
  {
    title: "防止灌水",
    body: "送出回報或瀏覽商品時，伺服器會把來源 IP 做成無法還原的雜湊值，暫存最多 2 天用來限制濫用，之後刪除；不保存原始 IP。",
  },
  {
    title: "存在你瀏覽器裡的資料",
    body: "收藏清單只存在你自己的瀏覽器（localStorage），不需要帳號，伺服器也不會保存。打開收藏頁時，瀏覽器會把清單裡的商品編號送來查詢最新的價格與庫存。",
  },
  {
    title: "Cookie 與追蹤",
    body: "本站只用一個 Cookie：你按下「我已滿 18 歲」之後，用它記住這個聲明，伺服器才會把性感系與 18+ 專區的內容送給你。它的內容只有「已聲明」，不含任何個人資料。除此之外沒有廣告追蹤，也沒有第三方分析工具。",
  },
  {
    title: "商品圖片",
    body: "圖片直接從各店家的伺服器載入，所以店家的伺服器會看到你的 IP 位址（和你直接逛店家網站一樣）。",
  },
  {
    title: "外部連結",
    body: "點「前往購買」會離開本站，之後適用店家自己的政策。",
  },
];

export default function PrivacyPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-2xl px-4 pb-12 sm:px-6">
        <header className="pb-6 pt-10">
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">隱私權政策</h1>
          <p className="mt-2 text-xs text-slate-500">最後更新日期：2026-12-31</p>
        </header>

        <div className="space-y-6 text-sm leading-relaxed">
          {SECTIONS.map((s) => (
            <section key={s.title} className="glass rounded-xl p-5">
              <h2 className="font-semibold text-slate-100">{s.title}</h2>
              <p className="mt-2 text-slate-400">{s.body}</p>
            </section>
          ))}
          <section className="glass rounded-xl p-5">
            <h2 className="font-semibold text-slate-100">聯絡與刪除</h2>
            <p className="mt-2 text-slate-400">
              想查詢或刪除自己留下的回報，請寫信到{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-sky-400 hover:text-sky-300">
                {CONTACT_EMAIL}
              </a>
              。
            </p>
          </section>
        </div>

        <SiteFooter />
      </main>
    </>
  );
}
