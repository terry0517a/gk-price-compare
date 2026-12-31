import Link from "next/link";
import SiteHeader from "../site-header";
import SiteFooter from "../site-footer";
import { CONTACT_EMAIL, pageTitle } from "../site";

export const metadata = { title: pageTitle("關於本站與免責聲明") };

export default function AboutPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-2xl px-4 pb-12 sm:px-6">
        <header className="pb-6 pt-10">
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">
            關於本站與免責聲明
          </h1>
        </header>

        <div className="space-y-6 text-sm leading-relaxed text-slate-300">
          <section className="glass rounded-xl p-5">
            <h2 className="font-semibold text-slate-100">本站性質</h2>
            <p className="mt-2 text-slate-400">
              GK 比價是個人性質的 GK 雕像比價工具，目的是彙整各代理商公開頁面上的價格與庫存資訊，方便收藏者比較參考。本站
              <strong className="text-slate-200">非銷售方</strong>，不販售任何商品、不經手任何交易；所有購買行為均在各代理商官網完成。
            </p>
          </section>

          <section className="glass rounded-xl p-5">
            <h2 className="font-semibold text-slate-100">資料來源與著作權</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-slate-400">
              <li>價格、庫存等資訊取自各代理商公開網頁，每筆資料均標示來源並連結回原店。</li>
              <li>本站顯示各代理商公開頁面上的品名、價格、庫存狀態、商品介紹與商品圖片，並連回原始商品頁。圖片是直接連到店家伺服器載入。</li>
              <li>商品圖片、名稱與介紹文字之著作權及商標權均歸原權利人（代理商／工作室／IP 版權方）所有，本站不主張任何權利。</li>
              <li>資料由程式自動蒐集，更新有時間差，實際價格、庫存與版本以各代理商官網為準；因參考本站資訊所生之任何損失，本站不負擔保責任。</li>
            </ul>
          </section>

          <section className="glass rounded-xl p-5">
            <h2 className="font-semibold text-slate-100">權利人通知（下架窗口）</h2>
            <p className="mt-2 text-slate-400">
              若您是代理商、工作室或版權方，認為本站顯示的內容侵害您的權利，或不希望您的商品資訊出現在本站，請來信{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-sky-400 hover:text-sky-300">
                {CONTACT_EMAIL}
              </a>
              ，我們將於確認後<strong className="text-slate-200">立即移除</strong>相關內容。
            </p>
          </section>

          <section className="rounded-xl border border-emerald-400/40 bg-emerald-400/5 p-5">
            <h2 className="font-semibold text-emerald-300">代理商／工作室合作</h2>
            <p className="mt-2 text-slate-400">
              歡迎代理商、工作室洽談商品資訊收錄、資料校正或其他合作。請填寫{" "}
              <Link href="/feedback?type=partnership" prefetch={false} className="text-emerald-400 hover:text-emerald-300">
                合作邀約表單
              </Link>
              （留下 Email，我們會直接回信），或來信{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-emerald-400 hover:text-emerald-300">
                {CONTACT_EMAIL}
              </a>
              。
            </p>
          </section>

          <section className="glass rounded-xl p-5">
            <h2 className="font-semibold text-slate-100">內容分級</h2>
            <p className="mt-2 text-slate-400">
              本站把商品分成一般、性感系與成人（18+）三級，後兩類要先確認才會顯示。分級完全由程式自動判斷（依品名關鍵字與看圖模型），沒有逐件人工檢查，可能誤判；發現分錯請用{" "}
              <Link href="/feedback" prefetch={false} className="text-sky-400 hover:text-sky-300">
                回報表單
              </Link>
              告訴我們。
            </p>
          </section>
        </div>

        <SiteFooter />
      </main>
    </>
  );
}
